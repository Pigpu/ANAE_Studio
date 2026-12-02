import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np

from compare_initialization import LISTENING_RMS, listening_wav, load_plan, random_tuning
from laser_search import valid
from reveal_listening import reveal
from score import make_fixtures, read_wav


class InitializationComparisonTests(unittest.TestCase):
    def test_frozen_plan_and_seeded_baseline(self):
        plan = load_plan(Path(__file__).with_name("m1-05-input.json"))
        first = [random_tuning(seed) for seed in plan["seeds"]]
        self.assertEqual(first, [random_tuning(seed) for seed in plan["seeds"]])
        self.assertEqual(len(set(first)), 3)
        self.assertTrue(all(valid(item) for item in first))

    def test_rejects_unknown_fields_and_invalid_generated_parameters(self):
        plan = load_plan(Path(__file__).with_name("m1-05-input.json"))
        with TemporaryDirectory() as directory:
            path = Path(directory) / "plan.json"
            for override in ({"command": "unexpected"}, {"start_hz": True}, {"end_ratio": 0.9}, {"duration_seconds": float("nan")}):
                modified = json.loads(json.dumps(plan))
                modified["cases"][0]["llm_parameters"].update(override)
                path.write_text(json.dumps(modified), encoding="utf-8")
                with self.assertRaisesRegex(ValueError, "Invalid LLM parameters"):
                    load_plan(path)

    def test_listening_level_is_fixed_without_changing_sample_count(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            original = make_fixtures(root / "inputs")["short"][0]
            destination = root / "listening.wav"
            listening_wav(original, destination)
            samples = read_wav(destination)
            self.assertEqual(samples.size, read_wav(original).size)
            self.assertAlmostEqual(np.sqrt(np.mean(samples**2)), LISTENING_RMS, places=4)
            self.assertLess(np.max(np.abs(samples)), 0.2)

    def test_reveal_links_valid_votes_and_keeps_ties(self):
        key = {"aaa": {"group": 1, "method": "llm"}, "bbb": {"group": 2, "method": "random"}}
        ballot = {"study": "m1-05", "choices": [
            {"group": 1, "choice": "aaa", "notes": "sample annotation"},
            {"group": 2, "choice": "tie", "notes": ""},
        ]}
        self.assertEqual(reveal(ballot, key)["counts"], {"llm": 1, "tie": 1})
        ballot["choices"][0]["choice"] = "bbb"
        with self.assertRaisesRegex(ValueError, "does not match"):
            reveal(ballot, key)
