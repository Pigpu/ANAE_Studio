from argparse import ArgumentParser
from collections import Counter
import csv
from dataclasses import asdict
from hashlib import sha256
from itertools import count
import json
from math import exp, log
from pathlib import Path
from random import Random
import re
import shutil
from statistics import mean
from time import perf_counter
import wave

import numpy as np

from laser_search import (GAIN, MAX_SCORES, PADDING, RANGES, Tuning, add_run_arguments, browser_renderer,
                          evaluate_candidate, search, valid)
from score import MODEL_ID, MODEL_REVISION, MODEL_SHA256, RATE, TOLERANCE, ClapScorer, cosine_matrix, read_wav


METHODS = ("random", "llm", "llm_clap")
LISTENING_RMS = 0.055


def load_plan(path: Path) -> dict:
    plan = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(plan, dict) or set(plan) != {"llm", "seeds", "cases"} or not isinstance(plan["llm"], dict):
        raise ValueError("Expected LLM provenance, seeds and cases.")
    seeds, cases = plan["seeds"], plan["cases"]
    if not isinstance(seeds, list) or len(seeds) != 3 or any(type(seed) is not int for seed in seeds) or len(set(seeds)) != 3:
        raise ValueError("Expected three distinct integer seeds.")
    if not isinstance(cases, list) or len(cases) != 3:
        raise ValueError("Expected three held-out cases.")
    ids, prompts = set(), set()
    fields = set(asdict(Tuning()))
    for case in cases:
        if not isinstance(case, dict) or set(case) != {"id", "prompt", "label_zh", "llm_parameters"}:
            raise ValueError("Unexpected held-out case fields.")
        identifier, prompt, label = (case[field] for field in ("id", "prompt", "label_zh"))
        if (not all(isinstance(text, str) and text.strip() for text in (identifier, prompt, label))
                or not re.fullmatch(r"[a-z][a-z0-9-]*", identifier) or identifier in ids or prompt in prompts):
            raise ValueError("Expected unique case IDs and descriptions.")
        raw = case["llm_parameters"]
        if (not isinstance(raw, dict) or set(raw) != fields or type(raw["start_hz"]) is not int
                or not all(type(value) in (int, float) for value in raw.values()) or not valid(Tuning(**raw))):
            raise ValueError(f"Invalid LLM parameters for {identifier}.")
        ids.add(identifier)
        prompts.add(prompt)
    return plan


def random_tuning(seed: int) -> Tuning:
    rng = Random(seed)
    (low_hz, high_hz), *linear = RANGES
    return Tuning(round(exp(rng.uniform(log(low_hz), log(high_hz)))),
                  *(round(rng.uniform(lo, hi), 3) for lo, hi in linear))


def write_json(path: Path, value) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8", newline="\n")


def listening_wav(source: Path, destination: Path) -> None:
    samples = read_wav(source)
    rms = float(np.sqrt(np.mean(samples**2)))
    if not np.isfinite(rms) or rms <= 0:
        raise ValueError(f"Invalid RMS for {source.name}.")
    scaled = samples * (LISTENING_RMS / rms)
    if np.max(np.abs(scaled)) > 0.2:
        raise ValueError(f"Listening gain exceeds the fixed peak ceiling for {source.name}.")
    with wave.open(str(destination), "wb") as wav:
        wav.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        wav.writeframes(np.rint(scaled * 32767).astype("<i2").tobytes())


def make_listening_pack(output: Path, pairs: list[dict]) -> None:
    listen = output / "listen"
    (listen / "samples").mkdir(parents=True)
    shutil.copyfile(Path(__file__).with_name("listening.html"), listen / "index.html")
    playlist, mapping = [], {}
    rng = Random(615)
    shuffled = pairs.copy()
    rng.shuffle(shuffled)
    for index, pair in enumerate(shuffled, 1):
        alternatives = list(pair["arms"])
        rng.shuffle(alternatives)
        clips = []
        for row in alternatives:
            anonymous = f"{rng.getrandbits(64):016x}"
            file = f"samples/{anonymous}.wav"
            listening_wav(output / row["wav"], listen / file)
            clips.append({"id": anonymous, "file": file})
            mapping[anonymous] = {"group": index, "case_id": pair["case_id"], "seed": pair["seed"],
                                  "method": row["method"], "original_wav": row["wav"], "score": row["score"]}
        playlist.append({"id": index, "description": pair["label_zh"], "clips": clips})
    write_json(listen / "playlist.json", {"study": "m1-05", "groups": playlist})
    write_json(output / "analysis" / "listening-key.json", mapping)


def measure(args, plan: dict) -> dict:
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    candidates, analysis, originals = (output / name for name in ("candidates", "analysis", "original"))
    for folder in (candidates, analysis, originals):
        folder.mkdir()
    start = perf_counter()
    scorer = ClapScorer(args.model_dir)
    ids = count(1)
    pairs, verifications, statuses = [], [], Counter()
    with browser_renderer(args, candidates) as (render, browser_version), (
        analysis / "search.jsonl"
    ).open("w", encoding="utf-8", newline="\n") as log:
        for case in plan["cases"]:
            text = scorer.embed_text([case["prompt"]])

            def score(path: Path) -> float:
                return float(cosine_matrix(scorer.embed_audio([path], PADDING), text)[0, 0])

            def evaluate(tuning: Tuning) -> dict:
                return evaluate_candidate(next(ids), tuning, render, score)

            for seed in plan["seeds"]:
                pair_id = f"{case['id']}-{seed}"
                random_start = random_tuning(seed)
                initial = Tuning(**case["llm_parameters"])
                timer = perf_counter()
                random_result = evaluate(random_start)
                if random_result["status"] != "scored":
                    raise RuntimeError(f"Random start for {pair_id} failed: {random_result}")
                random_seconds = perf_counter() - timer
                trials = []

                def record(trial):
                    trials.append(trial)
                    statuses[trial["status"]] += 1
                    log.write(json.dumps({"pair_id": pair_id, **trial}, allow_nan=False) + "\n")
                    log.flush()

                timer = perf_counter()
                searched = search(initial, seed, MAX_SCORES, lambda _, tuning: evaluate(tuning), record)
                search_seconds = perf_counter() - timer
                llm, best = trials[0], searched["best"]
                picks = (
                    ("random", random_start, random_result, 1, random_seconds, random_result["score_seconds"]),
                    ("llm", initial, llm, 1, llm["elapsed_seconds"], llm["score_seconds"]),
                    ("llm_clap", Tuning(**best["parameters"]), best, searched["score_calls"], search_seconds,
                     sum(trial.get("score_seconds", 0) for trial in trials)),
                )
                arms = []
                for method, tuning, result, calls, seconds, scoring_seconds in picks:
                    wav = originals / f"{pair_id}-{method}.wav"
                    shutil.copyfile(candidates / result["file"], wav)
                    arms.append({
                        "method": method, "parameters": asdict(tuning), "render_parameters": tuning.render_parameters(),
                        "wav": wav.relative_to(output).as_posix(), "sha256": sha256(wav.read_bytes()).hexdigest(),
                        "metrics": result["metrics"], "score": result["score"], "score_calls": calls,
                        "render_and_score_seconds": round(seconds, 4), "scoring_seconds": round(scoring_seconds, 4),
                        "search_attempt": result.get("attempt"),
                    })
                if seed == plan["seeds"][0]:
                    rebuilt = render(next(ids), Tuning(**best["parameters"]))
                    delta = abs(score(rebuilt) - best["score"])
                    digest = sha256(rebuilt.read_bytes()).hexdigest()
                    if digest != arms[-1]["sha256"] or delta > TOLERANCE:
                        raise RuntimeError(f"Verification of {pair_id} failed.")
                    verifications.append({"pair_id": pair_id, "sha256": digest, "score_difference": delta})
                pairs.append({"id": pair_id, "case_id": case["id"], "seed": seed, "prompt": case["prompt"],
                              "label_zh": case["label_zh"], "arms": arms, "llm_shared_candidate": llm["file"]})
                print(f"{pair_id}: " + " / ".join(f"{row['score']:.4f}" for row in arms), flush=True)

    manifest = {
        "model": MODEL_ID, "model_revision": MODEL_REVISION, "model_sha256": MODEL_SHA256,
        "torch": scorer.torch.__version__, "browser_version": browser_version,
        "padding": PADDING, "sample_rate_hz": RATE, "gain": GAIN, "listening_rms": LISTENING_RMS,
        "plan_sha256": sha256(args.plan.read_bytes()).hexdigest(), "pairs": pairs,
    }
    write_json(analysis / "manifest.json", manifest)
    columns = ("pair_id", "case_id", "seed", "method", "score", "score_calls", "render_and_score_seconds",
               "scoring_seconds", "duration_seconds", "peak", "rms", "wav", "sha256")
    with (analysis / "metrics.csv").open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, columns, lineterminator="\n")
        writer.writeheader()
        for pair in pairs:
            for row in pair["arms"]:
                joined = {**pair, **row, **row["metrics"], "pair_id": pair["id"]}
                writer.writerow({key: joined[key] for key in columns})
    make_listening_pack(output, pairs)
    by_method = {method: [pair["arms"][i] for pair in pairs] for i, method in enumerate(METHODS)}
    summary = {
        "pairs": len(pairs), "held_out_prompts": len(plan["cases"]), "seeds": plan["seeds"],
        "mean_score_by_method": {method: mean(row["score"] for row in rows) for method, rows in by_method.items()},
        "paired_llm_vs_random": dict(Counter("higher" if b["score"] > a["score"] else
                                             "lower" if b["score"] < a["score"] else "equal"
                                             for a, b in zip(by_method["random"], by_method["llm"], strict=True))),
        "search_improved_pairs": sum(c["score"] > b["score"] for b, c in
                                     zip(by_method["llm"], by_method["llm_clap"], strict=True)),
        "search_trial_statuses": dict(statuses),
        "physical_score_calls_excluding_verification": len(pairs) + sum(row["score_calls"] for row in by_method["llm_clap"]),
        "verification_score_calls": len(verifications), "verification": verifications,
        "seconds": round(perf_counter() - start, 3), "human_listening": "pending",
    }
    write_json(analysis / "summary.json", summary)
    return summary


def main() -> None:
    parser = ArgumentParser(description="Compare random, captured LLM and CLAP-refined laser initializations.")
    add_run_arguments(parser)
    parser.add_argument("--plan", type=Path, default=Path(__file__).with_name("m1-05-input.json"))
    args = parser.parse_args()
    plan = load_plan(args.plan)
    print(json.dumps(measure(args, plan), indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
