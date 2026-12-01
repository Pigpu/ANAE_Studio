from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
import wave

import numpy as np

from score import DURATIONS, RATE, TARGET_RMS, cosine_matrix, make_fixtures, read_wav, summarize_matrix


class ClapBaselineTests(unittest.TestCase):
    def test_fixtures_are_repeatable_and_match_level_and_duration(self):
        with TemporaryDirectory() as directory:
            output = Path(directory)
            first = make_fixtures(output / "first")
            second = make_fixtures(output / "second")
            for group, paths in first.items():
                for path, repeated in zip(paths, second[group], strict=True):
                    self.assertEqual(path.read_bytes(), repeated.read_bytes())
                    samples = read_wav(path)
                    self.assertEqual(len(samples), round(DURATIONS[group] * RATE))
                    self.assertAlmostEqual(np.sqrt(np.mean(samples**2)), TARGET_RMS, places=4)
                    self.assertLess(np.max(np.abs(samples)), 1.0)

    def test_rejects_incompatible_wav(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "stereo.wav"
            with wave.open(str(path), "wb") as wav:
                wav.setparams((2, 2, RATE, 0, "NONE", "not compressed"))
                wav.writeframes(b"\0" * 4)
            with self.assertRaisesRegex(ValueError, "expected mono"):
                read_wav(path)

    def test_cosine_scores_and_column_order(self):
        audio = np.array([[5, 0, 0], [0, 3, 0], [0, 0, 4]])
        text = np.eye(3)
        order = [2, 0, 1]
        scores = cosine_matrix(audio, text)
        np.testing.assert_array_equal(scores, np.eye(3))
        reordered = cosine_matrix(audio, text[order])
        summary = summarize_matrix(scores, scores.copy(), reordered, order)
        self.assertEqual(summary["top_audio_by_text"], ["sweep", "tone", "noise"])
        self.assertEqual(summary["sweep_margin"], 1.0)
        with self.assertRaisesRegex(RuntimeError, "reorder error"):
            summarize_matrix(scores, scores, scores, order)
        with self.assertRaisesRegex(ValueError, "zero embedding"):
            cosine_matrix(audio, np.zeros((1, 3)))
