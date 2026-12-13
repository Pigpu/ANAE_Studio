"""Audio metric and render-validation tests (M2.5-10k-02, K22-K30)."""

from __future__ import annotations

import json
import pathlib
import struct
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import wav_metrics  # noqa: E402


def pcm16_wav(samples, *, channels=1, sample_rate=48000, extra_chunks=b"") -> bytes:
    data = struct.pack(f"<{len(samples)}h", *samples)
    fmt = struct.pack("<HHIIHH", 1, channels, sample_rate, sample_rate * channels * 2,
                      channels * 2, 16)
    body = b"fmt " + struct.pack("<I", len(fmt)) + fmt
    body += extra_chunks
    body += b"data" + struct.pack("<I", len(data)) + data
    return b"RIFF" + struct.pack("<I", 4 + len(body)) + b"WAVE" + body


def list_chunk(payload: bytes) -> bytes:
    return b"LIST" + struct.pack("<I", len(payload)) + payload


class WavParserTests(unittest.TestCase):
    def test_parses_a_canonical_header(self):
        parsed = wav_metrics.parse_wav(pcm16_wav([0, 100, -100]))
        self.assertEqual(parsed["frames"], 3)
        self.assertEqual(parsed["channels"], 1)
        self.assertEqual(parsed["sampleRate"], 48000)
        self.assertEqual(parsed["samples"], [0, 100, -100])

    def test_k29_parses_a_file_with_an_extra_chunk(self):
        parsed = wav_metrics.parse_wav(pcm16_wav([1, 2, 3, 4], extra_chunks=list_chunk(b"INFO")))
        self.assertEqual(parsed["frames"], 4)
        self.assertIn("LIST", parsed["chunks"])
        self.assertEqual(parsed["samples"], [1, 2, 3, 4])

    def test_rejects_a_missing_data_chunk(self):
        with self.assertRaises(wav_metrics.WavParseError):
            wav_metrics.parse_wav(b"RIFF" + struct.pack("<I", 4) + b"WAVE")


class Int16MetricTests(unittest.TestCase):
    def test_k26_positive_and_negative_full_scale_boundaries(self):
        parsed = wav_metrics.parse_wav(pcm16_wav([32767, -32768, 32766, -32767, 0]))
        metrics = wav_metrics.int16_metrics(parsed)
        self.assertEqual(metrics["positiveFullScaleSamples"], 1)
        self.assertEqual(metrics["negativeFullScaleSamples"], 1)
        # The old acceptance metric counts abs(sample) >= 32767.
        self.assertEqual(metrics["fullScaleSamplesOldMetric"], 3)
        self.assertEqual(metrics["samplePeak"], 32768)
        # 32767 and -32768 are adjacent full-scale samples, then 32766 breaks it.
        self.assertEqual(metrics["longestFullScaleRun"], 2)

    def test_k27_multi_channel_full_scale_runs(self):
        # Channel 0: run of 2 full-scale; channel 1: run of 1; interleaved overall run 1.
        samples = [32767, 0, 32767, 0, -32768, 0, 0, 0]
        parsed = wav_metrics.parse_wav(pcm16_wav(samples, channels=2))
        metrics = wav_metrics.int16_metrics(parsed)
        self.assertEqual(metrics["channels"], 2)
        self.assertEqual(metrics["longestFullScaleRunPerChannel"], [3, 0])
        self.assertEqual(metrics["positiveFullScaleSamples"], 2)
        self.assertEqual(metrics["negativeFullScaleSamples"], 1)

    def test_dc_rms_and_silence_are_per_channel(self):
        # Channel 0 carries the positive samples, channel 1 the negative ones.
        samples = [100, -100, 100, -100, 0, 0]
        parsed = wav_metrics.parse_wav(pcm16_wav(samples, channels=2))
        metrics = wav_metrics.int16_metrics(parsed)
        self.assertGreater(metrics["dcOffset"][0], 0.0)
        self.assertLess(metrics["dcOffset"][1], 0.0)
        self.assertGreater(metrics["channelRms"][0], 0.0)
        self.assertGreater(metrics["silentRatio"], 0.0)


class FloatMetricTests(unittest.TestCase):
    def test_k28_non_finite_and_above_full_scale(self):
        metrics = wav_metrics.float_metrics([0.5, 1.0, 1.2, float("nan"), float("inf")], 1)
        self.assertEqual(metrics["nonFiniteSamples"], 2)
        self.assertEqual(metrics["samplesAboveFullScale"], 1)
        self.assertEqual(metrics["samplesAtFullScale"], 1)
        self.assertEqual(metrics["samplePeak"], 1.2)

    def test_multi_channel_float_runs(self):
        samples = [1.1, 0.0, 1.1, 0.0, 1.1, 0.0]
        metrics = wav_metrics.float_metrics(samples, 2)
        self.assertEqual(metrics["longestFullScaleRunPerChannel"], [3, 0])


class RenderValidationTests(unittest.TestCase):
    def base_record(self, **overrides):
        record = {
            "name": "synthetic",
            "options": {"durationSeconds": 0.25, "sampleRate": 48000, "channels": 1,
                        "blockFrames": 128, "seed": 42},
            "download": {"sha256": "a" * 64, "bytes": 100},
            "studioEdited": {"wavSha256": "a" * 64},
        }
        record.update(overrides)
        return record

    def download(self, **overrides):
        value = {"frames": 12000, "channels": 1, "sha256": "a" * 64}
        value.update(overrides)
        return value

    def render(self, **overrides):
        value = {"frames": 12000, "channels": 1, "wavSha256": "a" * 64}
        value.update(overrides)
        return value

    def test_a_matching_render_passes(self):
        result = wav_metrics.validate_render(self.base_record(), self.download(),
                                             self.render(), 12000)
        self.assertTrue(result["ok"], result["problems"])

    def test_k22_duration_mismatch_is_detected(self):
        record = self.base_record()
        record["options"] = {**record["options"], "durationSeconds": 0.5}
        result = wav_metrics.validate_render(record, self.download(), self.render(), 12000)
        self.assertFalse(result["ok"])
        self.assertTrue(any("frames" in problem for problem in result["problems"]))

    def test_k23_frame_count_mismatch_is_detected(self):
        result = wav_metrics.validate_render(self.base_record(), self.download(frames=24000),
                                             self.render(), 24000)
        self.assertFalse(result["ok"])
        self.assertTrue(any("download frames" in problem for problem in result["problems"]))

    def test_k24_channel_mismatch_is_detected(self):
        result = wav_metrics.validate_render(self.base_record(),
                                             self.download(channels=2), self.render(), 12000)
        self.assertFalse(result["ok"])
        self.assertTrue(any("channels" in problem for problem in result["problems"]))

    def test_k25_hash_mismatch_is_detected(self):
        result = wav_metrics.validate_render(self.base_record(), self.download(),
                                             self.render(wavSha256="b" * 64), 12000)
        self.assertFalse(result["ok"])
        self.assertTrue(any("sha256" in problem for problem in result["problems"]))

    def test_float_and_wav_windows_must_agree(self):
        result = wav_metrics.validate_render(self.base_record(), self.download(),
                                             self.render(), 24000)
        self.assertFalse(result["ok"])
        self.assertTrue(any("float samples" in problem for problem in result["problems"]))


class RealStudioEvidenceTests(unittest.TestCase):
    """K30: at least one real Studio download must match an independent render."""

    QUALITY = ROOT / "work" / "m2-5-closeout" / "10k" / "audio" / "quality.json"

    def test_k30_real_downloads_match_the_independent_render(self):
        if not self.QUALITY.is_file():
            self.skipTest("no real Studio audio evidence in this checkout")
        data = json.loads(self.QUALITY.read_text(encoding="utf-8"))
        self.assertTrue(data["ok"], data.get("problems"))
        self.assertGreaterEqual(len(data["projects"]), 8)
        for project in data["projects"]:
            self.assertTrue(project["validation"]["ok"], project["project"])
            self.assertEqual(project["int16"]["frames"],
                             project["validation"]["expectedFrames"])
            self.assertEqual(project["int16"]["channels"],
                             project["validation"]["expectedChannels"])
            self.assertTrue(project["render"]["deterministic"])


if __name__ == "__main__":
    unittest.main()
