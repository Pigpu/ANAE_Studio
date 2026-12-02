from argparse import ArgumentParser
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from hashlib import sha256
import json
from math import exp, isfinite, log
from pathlib import Path
from random import Random
import shutil
import subprocess
from time import perf_counter
from typing import Callable
import wave

import numpy as np

from score import MODEL_ID, MODEL_REVISION, MODEL_SHA256, PROMPTS, RATE, TOLERANCE, ClapScorer, cosine_matrix, read_wav


GAIN = 0.2
PADDING = "repeatpad"
MAX_SCORES = 24
PROPOSAL_RADIUS = 0.25
RANGES = ((600, 3000), (0.08, 0.6), (0.12, 0.4), (0.1, 0.6))


@dataclass(frozen=True)
class Tuning:
    start_hz: int = 1200
    end_ratio: float = 0.125
    duration_seconds: float = 0.2
    decay_start_ratio: float = 0.3

    def render_parameters(self) -> dict[str, float]:
        return {
            "startHz": self.start_hz, "endHz": self.start_hz * self.end_ratio,
            "durationSeconds": self.duration_seconds, "decayStartRatio": self.decay_start_ratio, "gain": GAIN,
        }


def valid(tuning: Tuning) -> bool:
    fields = asdict(tuning).values()
    return all(isfinite(value) and lo <= value <= hi for value, (lo, hi) in zip(fields, RANGES, strict=True))


def propose(best: Tuning, rng: Random) -> Tuning:
    values = list(asdict(best).values())
    bounds = list(RANGES)
    values[0] = log(values[0])
    bounds[0] = (log(bounds[0][0]), log(bounds[0][1]))
    candidate = []
    for value, (lo, hi) in zip(values, bounds, strict=True):
        normalized = (value - lo) / (hi - lo)
        normalized = min(1, max(0, normalized + rng.uniform(-PROPOSAL_RADIUS, PROPOSAL_RADIUS)))
        candidate.append(lo + normalized * (hi - lo))
    return Tuning(round(exp(candidate[0])), round(candidate[1], 3), round(candidate[2], 3), round(candidate[3], 3))


def search(
    initial: Tuning, seed: int, budget: int,
    evaluate: Callable[[int, Tuning], dict],
    record: Callable[[dict], None],
) -> dict:
    if not 1 <= budget <= MAX_SCORES or not valid(initial):
        raise ValueError("Expected valid initial parameters and a score budget between 1 and 24.")

    rng = Random(seed)
    seen = set()
    best = None
    best_tuning = initial
    score_calls = 0
    attempt_limit = 4 * budget
    for attempt in range(1, attempt_limit + 1):
        tuning = initial if attempt == 1 else propose(best_tuning, rng)
        started = perf_counter()
        if not valid(tuning):
            result = {"status": "invalid_parameters", "reason": "Outside the search ranges."}
        elif tuning in seen:
            result = {"status": "duplicate", "reason": "This configuration was already attempted."}
        else:
            seen.add(tuning)
            result = evaluate(attempt, tuning)
        if result["status"] in ("scored", "scoring_failed"):
            score_calls += 1
        trial = {
            **result, "attempt": attempt, "parameters": asdict(tuning), "render_parameters": tuning.render_parameters(),
            "score_calls": score_calls, "elapsed_seconds": round(perf_counter() - started, 4),
        }
        accepted = result["status"] == "scored" and (best is None or result["score"] > best["score"])
        if accepted:
            best = trial
            best_tuning = tuning
        trial["accepted"] = accepted
        trial["best_score"] = best["score"] if best is not None else None
        record(trial)
        if attempt == 1 and best is None:
            raise RuntimeError(f"Initial candidate failed ({result['status']}): {result.get('reason')}")
        if score_calls >= budget:
            break
    return {"best": best, "score_calls": score_calls, "attempts": attempt, "attempt_limit": attempt_limit}


def audio_metrics(path: Path, duration: float) -> dict:
    samples = read_wav(path)
    if samples.size != round(duration * RATE) or not np.isfinite(samples).all():
        raise ValueError("Unexpected audio length or non-finite samples.")
    peak = float(np.max(np.abs(samples)))
    rms = float(np.sqrt(np.mean(samples**2)))
    if peak >= 0.999 or rms < 0.0001:
        raise ValueError("Rendered audio is clipped or silent.")
    return {"duration_seconds": samples.size / RATE, "peak": peak, "rms": rms}


def read_reply(process: subprocess.Popen) -> dict:
    line = process.stdout.readline()
    if not line:
        raise RuntimeError("The browser renderer exited before returning a response.")
    return json.loads(line)


@contextmanager
def browser_renderer(args, output: Path):
    node = Path(__file__).with_name("render-laser.mjs")
    with subprocess.Popen(
        ["node", str(node), args.lab_url, args.playwright_module, args.chrome, str(output)],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8",
    ) as browser:
        try:
            browser_version = read_reply(browser)["browserVersion"]

            def render(candidate_id: int, tuning: Tuning) -> Path:
                browser.stdin.write(json.dumps({"id": candidate_id, "parameters": tuning.render_parameters()}) + "\n")
                browser.stdin.flush()
                reply = read_reply(browser)
                if not reply["ok"]:
                    raise ValueError(reply["error"])
                return output / f"candidate-{candidate_id}.wav"

            yield render, browser_version
        finally:
            browser.stdin.close()
            try:
                browser.wait(timeout=10)
            except subprocess.TimeoutExpired:
                browser.kill()


def evaluate_candidate(candidate_id: int, tuning: Tuning, render: Callable, score: Callable) -> dict:
    try:
        path = render(candidate_id, tuning)
    except ValueError as error:
        return {"status": "render_rejected", "reason": str(error)}
    try:
        metrics = audio_metrics(path, tuning.duration_seconds)
    except (ValueError, OSError, wave.Error) as error:
        return {"status": "audio_rejected", "file": path.name, "reason": str(error)}
    started = perf_counter()
    try:
        value = score(path)
        return {"status": "scored", "file": path.name, "metrics": metrics, "score": value,
                "score_seconds": round(perf_counter() - started, 4)}
    except (ValueError, RuntimeError) as error:
        return {"status": "scoring_failed", "file": path.name, "metrics": metrics, "reason": str(error)}


def run(args) -> dict:
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    started = perf_counter()
    scorer = ClapScorer(args.model_dir)
    text = scorer.embed_text([args.prompt])

    def score(path: Path) -> float:
        return float(cosine_matrix(scorer.embed_audio([path], PADDING), text)[0, 0])

    with browser_renderer(args, output) as (render, browser_version), (
        output / "iterations.jsonl"
    ).open("w", encoding="utf-8", newline="\n") as log_file:
        def record(trial: dict) -> None:
            log_file.write(json.dumps(trial, allow_nan=False) + "\n")
            log_file.flush()

        summary = search(Tuning(), args.seed, args.budget,
                         lambda attempt, tuning: evaluate_candidate(attempt, tuning, render, score), record)
        best = summary["best"]
        initial = json.loads((output / "iterations.jsonl").read_text(encoding="utf-8").splitlines()[0])
        shutil.copyfile(output / initial["file"], output / "initial.wav")
        shutil.copyfile(output / best["file"], output / "best.wav")
        rebuilt = render(summary["attempt_limit"] + 1, Tuning(**best["parameters"]))
        rebuilt_score = score(rebuilt)
        rebuild_matches = rebuilt.read_bytes() == (output / "best.wav").read_bytes()
        verification = {
            "file": rebuilt.name, "matches_best_wav": rebuild_matches, "score": rebuilt_score,
            "score_difference": abs(rebuilt_score - best["score"]),
            "sha256": sha256(rebuilt.read_bytes()).hexdigest(),
            "additional_score_calls": 1,
        }
        if not rebuild_matches or verification["score_difference"] > TOLERANCE:
            raise RuntimeError(f"Best candidate could not be reproduced: {verification}")

    report = {
        **summary, "initial": initial, "verification": verification, "model": MODEL_ID, "model_revision": MODEL_REVISION,
        "browser_version": browser_version, "model_sha256": MODEL_SHA256, "torch": scorer.torch.__version__,
        "padding": PADDING, "seed": args.seed, "prompt": args.prompt,
        "budget": args.budget, "proposal_radius": PROPOSAL_RADIUS, "elapsed_seconds": round(perf_counter() - started, 3),
    }
    (output / "summary.json").write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    return report


def add_run_arguments(parser: ArgumentParser) -> None:
    parser.add_argument("--output", required=True, type=Path, help="New directory for WAVs and logs.")
    parser.add_argument("--playwright-module", default="playwright-core", help="Module name or absolute path.")
    parser.add_argument("--chrome", required=True, help="Path to the Chrome or Chromium executable.")
    parser.add_argument("--lab-url", default="http://127.0.0.1:5174/")
    parser.add_argument("--model-dir", type=Path, default=Path(".venv/clap-model"))


def main() -> None:
    parser = ArgumentParser(description="Search laser parameters using Web Audio and a local CLAP model.")
    add_run_arguments(parser)
    parser.add_argument("--prompt", default=PROMPTS["sweep"])
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--budget", type=int, choices=range(1, MAX_SCORES + 1), default=MAX_SCORES)
    args = parser.parse_args()
    if not args.prompt.strip():
        parser.error("--prompt must be nonempty")
    report = run(args)
    print(f"Used {report['score_calls']} candidate score calls. Initial {report['initial']['score']:.6f}, "
          f"best {report['best']['score']:.6f} on attempt {report['best']['attempt']}. Saved to {args.output}.")


if __name__ == "__main__":
    main()

