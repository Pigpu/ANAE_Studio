from argparse import ArgumentParser
from hashlib import file_digest, sha256
from importlib.metadata import version
import json
from pathlib import Path
from platform import python_version
from time import perf_counter
import wave

import numpy as np


MODEL_ID = "laion/clap-htsat-unfused"
MODEL_REVISION = "8fa0f1c6d0433df6e97c127f64b2a1d6c0dcda8a"
MODEL_SHA256 = "1cd3c601bc4afe0fa87be3de4c13dd2cfadd249fac1e29acf74a9b296c3219bb"
RATE = 48_000
MAX_FRAMES = 10 * RATE
SEED = 42
TARGET_RMS = 0.08
PADDINGS = ("repeatpad", "pad")
DURATIONS = {"long": 1.0, "short": 0.2}
PROMPTS = {
    "sweep": "An electronic tone that sweeps from a high pitch to a low pitch.",
    "tone": "A steady pure sine tone at a constant pitch.",
    "noise": "A burst of white noise with a hiss and no clear pitch.",
}
TOLERANCE = 1e-5


def read_wav(path: Path) -> np.ndarray:
    with wave.open(str(path), "rb") as wav:
        frames = wav.getnframes()
        if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (1, 2, RATE):
            raise ValueError(f"{path}: expected mono, PCM16, 48 kHz WAV")
        if not 1 <= frames <= MAX_FRAMES:
            raise ValueError(f"{path}: expected a nonempty clip no longer than 10 seconds")
        raw = wav.readframes(frames)
    if len(raw) != frames * 2:
        raise ValueError(f"{path}: truncated PCM data")
    return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0


def make_fixtures(output: Path) -> dict[str, list[Path]]:
    output.mkdir(parents=True, exist_ok=True)
    groups = {}
    for group, duration in DURATIONS.items():
        time = np.arange(round(duration * RATE)) / RATE
        sweep_limit = duration * 0.9
        sweep_time = np.minimum(time, sweep_limit)
        sweep_cycles = 1200 * sweep_time - 525 * sweep_time**2 / sweep_limit + 150 * (time - sweep_time)
        signals = {
            "sweep": np.sin(2 * np.pi * sweep_cycles),
            "tone": np.sin(2 * np.pi * 440 * time),
            "noise": np.random.default_rng(SEED).uniform(-1, 1, time.size),
        }
        fade = np.minimum(1, np.minimum(time, time[-1] - time) / 0.008)
        paths = []
        for label, signal in signals.items():
            signal *= fade
            signal *= TARGET_RMS / np.sqrt(np.mean(signal**2))
            samples = np.rint(signal * 32767).astype("<i2")
            path = output / f"{group}-{label}.wav"
            with wave.open(str(path), "wb") as wav:
                wav.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
                wav.writeframes(samples.tobytes())
            paths.append(path)
        groups[group] = paths
    return groups


def cosine_matrix(audio: np.ndarray, text: np.ndarray) -> np.ndarray:
    audio = np.asarray(audio, dtype=np.float64)
    text = np.asarray(text, dtype=np.float64)
    audio_norm = np.linalg.norm(audio, axis=1, keepdims=True)
    text_norm = np.linalg.norm(text, axis=1, keepdims=True)
    if not np.isfinite(audio_norm).all() or not np.isfinite(text_norm).all():
        raise ValueError("CLAP returned non-finite embeddings")
    if np.any(audio_norm == 0) or np.any(text_norm == 0):
        raise ValueError("CLAP returned a zero embedding")
    scores = (audio / audio_norm) @ (text / text_norm).T
    return np.clip(scores, -1, 1)


class ClapScorer:
    def __init__(self, model_dir: Path):
        import torch
        from transformers import ClapFeatureExtractor, ClapModel, RobertaTokenizerFast

        with (model_dir / "pytorch_model.bin").open("rb") as checkpoint:
            if file_digest(checkpoint, "sha256").hexdigest() != MODEL_SHA256:
                raise ValueError("CLAP checkpoint SHA-256 does not match the pinned model")
        torch.set_num_threads(4)
        self.torch = torch
        self.model = ClapModel.from_pretrained(
            model_dir, local_files_only=True, use_safetensors=False, weights_only=True
        ).eval()
        self.features = ClapFeatureExtractor.from_pretrained(model_dir, local_files_only=True)
        self.tokenizer = RobertaTokenizerFast.from_pretrained(model_dir, local_files_only=True)

    def embed_audio(self, paths: list[Path], padding: str) -> np.ndarray:
        audio = [read_wav(path) for path in paths]
        inputs = self.features(audio, sampling_rate=RATE, padding=padding, truncation="rand_trunc", return_tensors="pt")
        with self.torch.inference_mode():
            return self.model.get_audio_features(**inputs).numpy()

    def embed_text(self, texts: list[str]) -> np.ndarray:
        inputs = self.tokenizer(texts, padding=True, truncation=True, return_tensors="pt")
        with self.torch.inference_mode():
            return self.model.get_text_features(**inputs).numpy()


def summarize_matrix(scores: np.ndarray, repeat: np.ndarray, reordered: np.ndarray, order: list[int]) -> dict:
    repeat_error = float(np.max(np.abs(scores - repeat)))
    reorder_error = float(np.max(np.abs(scores[:, order] - reordered)))
    if repeat_error > TOLERANCE or reorder_error > TOLERANCE:
        raise RuntimeError(f"CLAP acceptance failed: repeat error {repeat_error:g}, reorder error {reorder_error:g}")
    sweep_margin = scores[0, 0] - max(scores[1:, 0])
    return {
        "cosine": scores.tolist(),
        "top_audio_by_text": [list(PROMPTS)[index] for index in scores.argmax(axis=0)],
        "sweep_margin": float(sweep_margin),
        "repeat_max_abs_error": repeat_error,
        "reorder_max_abs_error": reorder_error,
    }


def run_baseline(scorer: ClapScorer, output: Path, fixtures: dict[str, list[Path]]) -> dict:
    texts = list(PROMPTS.values())
    order = [2, 0, 1]
    text = scorer.embed_text(texts)
    text_repeat = scorer.embed_text(texts)
    text_reordered = scorer.embed_text([texts[index] for index in order])
    groups = {}
    for group, paths in fixtures.items():
        matrices = {}
        for padding in PADDINGS:
            started = perf_counter()
            audio = scorer.embed_audio(paths, padding)
            seconds = perf_counter() - started
            audio_repeat = scorer.embed_audio(paths, padding)
            matrices[padding] = summarize_matrix(
                cosine_matrix(audio, text),
                cosine_matrix(audio_repeat, text_repeat),
                cosine_matrix(audio, text_reordered),
                order,
            )
            matrices[padding]["audio_batch_seconds"] = round(seconds, 3)
        groups[group] = {
            "duration_s": DURATIONS[group],
            "wavs": {path.relative_to(output).as_posix(): sha256(path.read_bytes()).hexdigest() for path in paths},
            "padding_runs": matrices,
        }
    return {
        "sample_rate_hz": RATE, "noise_seed": SEED, "target_rms": TARGET_RMS,
        "tolerance": TOLERANCE, "audio_order": list(PROMPTS), "prompts": PROMPTS,
        "reordered_text_indices": order, "groups": groups,
        "short_sweep_first_with_both_paddings": all(
            run["sweep_margin"] > 0 for run in groups["short"]["padding_runs"].values()
        ),
    }


def main() -> None:
    parser = ArgumentParser(description="Run the pinned LAION CLAP model on local WAV files.")
    parser.add_argument("--model-dir", type=Path, default=Path(".venv/clap-model"))
    commands = parser.add_subparsers(dest="command", required=True)
    baseline = commands.add_parser("baseline", help="Generate and score the fixed M1-02 controls.")
    baseline.add_argument("--output", type=Path, default=Path(__file__).parent / "runs" / "baseline")
    baseline.add_argument("--prepare-only", action="store_true")
    score = commands.add_parser("score", help="Score your own mono 48 kHz PCM16 WAV files.")
    score.add_argument("--wav", type=Path, action="append", required=True)
    score.add_argument("--text", action="append", required=True)
    score.add_argument("--padding", choices=PADDINGS, default="repeatpad")
    args = parser.parse_args()

    if args.command == "baseline":
        fixtures = make_fixtures(args.output / "wav")
        if args.prepare_only:
            print(f"Generated six WAVs in {args.output / 'wav'}")
            return
    elif any(not text.strip() for text in args.text):
        parser.error("--text must be nonempty")

    started = perf_counter()
    scorer = ClapScorer(args.model_dir)
    model_load_seconds = perf_counter() - started
    report = {
        "model": MODEL_ID, "model_revision": MODEL_REVISION, "model_sha256": MODEL_SHA256,
        "device": "cpu", "threads": scorer.torch.get_num_threads(), "python": python_version(),
        "versions": {name: version(name) for name in ("torch", "transformers", "numpy", "huggingface-hub", "tokenizers")},
        "hash_and_load_seconds": round(model_load_seconds, 3),
    }
    if args.command == "baseline":
        report.update(run_baseline(scorer, args.output, fixtures))
        path = args.output / "scores.json"
        path.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf-8")
        print(f"Saved actual CLAP scores to {path}")
    else:
        audio = scorer.embed_audio(args.wav, args.padding)
        text = scorer.embed_text(args.text)
        report.update(
            wavs=[path.as_posix() for path in args.wav],
            wav_sha256=[sha256(path.read_bytes()).hexdigest() for path in args.wav],
            texts=args.text, padding=args.padding, cosine=cosine_matrix(audio, text).tolist(),
        )
        print(json.dumps(report, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
