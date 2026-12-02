from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import wave

from laser_search import GAIN, audio_metrics, search, Tuning, valid
from score import RATE


class LaserSearchTests(unittest.TestCase):
    def test_seed_replays_candidates_and_preserves_a_monotone_best(self):
        def run():
            attempts = []

            def evaluate(_, tuning):
                self.assertTrue(valid(tuning))
                self.assertEqual(tuning.render_parameters()["gain"], GAIN)
                score = -(abs(tuning.start_hz - 2000) / 2400 + abs(tuning.end_ratio - 0.4))
                return {"status": "scored", "score": score}

            def record(trial):
                attempts.append({name: value for name, value in trial.items() if name != "elapsed_seconds"})

            result = search(Tuning(), 42, 24, evaluate, record)
            self.assertEqual(result["score_calls"], 24)
            scores = [row["best_score"] for row in attempts]
            self.assertEqual(scores, sorted(scores))
            self.assertGreater(scores[-1], scores[0])
            self.assertEqual(len({tuple(row["parameters"].values()) for row in attempts
                                  if row["status"] == "scored"}), 24)
            return attempts

        self.assertEqual(run(), run())

    def test_duplicate_proposals_do_not_spend_score_budget(self):
        initial = Tuning()
        records = []
        with patch("laser_search.propose", return_value=initial):
            result = search(initial, 42, 2, lambda *_: {"status": "scored", "score": 0.2}, records.append)
        self.assertEqual(result["score_calls"], 1)
        self.assertEqual(result["attempts"], result["attempt_limit"])
        self.assertTrue(all(row["status"] == "duplicate" for row in records[1:]))
        self.assertEqual(result["best"]["attempt"], 1)

    def test_invalid_audio_saves_budget_and_failed_model_call_spends_it(self):
        def evaluate(attempt, _):
            if attempt == 2:
                return {"status": "audio_rejected", "reason": "silent"}
            if attempt == 3:
                return {"status": "scoring_failed", "reason": "model error"}
            return {"status": "scored", "score": 0.2}

        records = []
        result = search(Tuning(), 42, 3, evaluate, records.append)
        self.assertEqual(result["attempts"], 4)
        self.assertEqual([row["score_calls"] for row in records], [1, 1, 2, 3])
        self.assertEqual(result["best"]["attempt"], 1)
        with self.assertRaises(ValueError):
            search(Tuning(end_ratio=1), 42, 3, evaluate, records.append)

    def test_audio_metrics_reject_silence(self):
        with TemporaryDirectory() as directory:
            wav_path = Path(directory) / "silent.wav"
            with wave.open(str(wav_path), "wb") as wav:
                wav.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
                wav.writeframes(b"\0" * 2 * (RATE // 5))
            with self.assertRaisesRegex(ValueError, "silent"):
                audio_metrics(wav_path, 0.2)


if __name__ == "__main__":
    unittest.main()
