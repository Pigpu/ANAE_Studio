"""Validate the M2-R-02b behaviour-record proposal.

A second, independent reader of the same data: the JSON Schema check in Python
runs against the exported records, the measured evidence is compared with
`work/m2-r-catalog/results/results.json`, and every measurement must match the
backend, run mode, sample rate and channel count the result file was produced
with. The TypeScript tests check the same facts from the prototype side.

    python -m unittest discover -s work/m2-r-catalog/tests -p "test_*.py"
"""

from __future__ import annotations

import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[3]
CATALOG = ROOT / "work" / "m2-r-catalog"
SCHEMA_PATH = CATALOG / "proposal" / "behavior-record.schema.json"
RECORDS_PATH = CATALOG / "proposal" / "example-records.json"
RESULTS_PATH = CATALOG / "results" / "results.json"


def read_json(path: Path):
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def read_field(value, path: str):
    current = value
    for part in path.replace("[", ".").replace("]", "").split("."):
        if isinstance(current, list):
            try:
                current = current[int(part)]
            except (ValueError, IndexError):
                return None
        elif isinstance(current, dict) and part in current:
            current = current[part]
        else:
            return None
    return current


class BehaviorRecordTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.schema = read_json(SCHEMA_PATH)
        cls.records = read_json(RECORDS_PATH)["records"]
        cls.results = read_json(RESULTS_PATH)
        cls.cases = {case["id"]: case for case in cls.results["cases"]}

    def test_records_validate_against_the_draft_schema(self):
        validator = Draft202012Validator(self.schema)
        for record in self.records:
            errors = sorted(validator.iter_errors(record), key=lambda error: list(error.path))
            self.assertEqual([], [f"{record.get('moduleId')}: {error.message}" for error in errors])

    def test_each_record_names_one_exact_module(self):
        keys = {(record["moduleId"], record["moduleVersion"]) for record in self.records}
        self.assertEqual({("anae.white-noise", "0.1.0"), ("anae.noise-burst", "0.1.0")}, keys)
        self.assertEqual(len(keys), len(self.records), "records must not repeat a module")

    def test_output_bound_distribution_and_envelope_are_separate(self):
        for record in self.records:
            low, high = record["output"]["range"]
            self.assertLessEqual(low, high)
            self.assertEqual("uniform", record["output"]["distribution"])
            if "rms" in record["output"]:
                self.assertGreaterEqual(record["output"]["rms"], 0)
                self.assertLessEqual(record["output"]["rms"], max(-low, high))
        by_id = {record["moduleId"]: record for record in self.records}
        self.assertEqual("none", by_id["anae.white-noise"]["output"]["envelope"])
        self.assertEqual("quadratic-decay", by_id["anae.noise-burst"]["output"]["envelope"])
        # The module bound is separate from the measured peak: the burst envelope
        # starts at 0.7, while the render fade lowers every measured peak.
        white_peak = next(item for item in by_id["anae.white-noise"]["evidence"]
                          if item.get("id") == "webaudio-offline-white-peak")
        self.assertEqual(0.25, white_peak["value"])

    def test_continuity_and_stop_condition_are_explicit(self):
        by_id = {record["moduleId"]: record for record in self.records}
        white = by_id["anae.white-noise"]["timing"]
        self.assertEqual("continuous", white["continuity"])
        self.assertEqual({"at": "render-end"}, white["stop"])

        burst = by_id["anae.noise-burst"]["timing"]
        self.assertEqual("one-shot", burst["continuity"])
        stop = burst["stop"]
        self.assertEqual("parameter", stop["at"])
        self.assertEqual("duration", stop["parameterId"])
        self.assertTrue(stop["required"])
        self.assertEqual("none", stop["fallback"])
        self.assertEqual(0.018, stop["suggestedDefault"])
        self.assertEqual(0.005, stop["minimum"])
        self.assertEqual(0.08, stop["maximum"])

    def test_seed_inputs_name_the_noise_colour(self):
        for record in self.records:
            self.assertEqual(["graph.seed", "node.id", "noise.color"], record["determinism"]["seedInputs"])
            self.assertIn("white", record["determinism"]["note"])

    def test_measured_evidence_is_scoped_to_the_result_run(self):
        checked = 0
        for record in self.records:
            ids = set()
            for evidence in record["evidence"]:
                if evidence["kind"] != "measured":
                    continue
                self.assertNotIn(evidence["id"], ids, f"{record['moduleId']}: duplicate evidence id")
                ids.add(evidence["id"])
                self.assertEqual(self.results["backendId"], evidence["backendId"])
                self.assertEqual(self.results["mode"], evidence["mode"])
                self.assertEqual(self.results["rate"], evidence["sampleRateHz"])
                self.assertEqual(self.results["channels"], evidence["channels"])
                checked += 1
        self.assertGreaterEqual(checked, 5, "the records should cite the measurements")

    def test_measured_evidence_matches_the_result_file(self):
        for record in self.records:
            for evidence in record["evidence"]:
                if evidence["kind"] != "measured":
                    continue
                case = self.cases.get(evidence["caseId"])
                self.assertIsNotNone(case, f"{record['moduleId']}: missing case {evidence['caseId']}")
                self.assertTrue(case.get("passed"), f"{evidence['caseId']} did not pass")
                actual = read_field(case, evidence["field"])
                self.assertIsInstance(actual, (int, float),
                                      f"{evidence['caseId']}.{evidence['field']} is not a number")
                self.assertLessEqual(
                    abs(actual - evidence["value"]), evidence["tolerance"],
                    f"{record['moduleId']} {evidence['caseId']}.{evidence['field']}: "
                    f"recorded {evidence['value']}, measured {actual}",
                )

    def test_source_evidence_paths_exist(self):
        for record in self.records:
            self.assertTrue(any(item["kind"] == "source" for item in record["evidence"]))
            for evidence in record["evidence"]:
                if evidence["kind"] != "source":
                    continue
                path = ROOT / evidence["path"]
                self.assertTrue(path.is_file(), f"{record['moduleId']}: missing {evidence['path']}")


if __name__ == "__main__":
    unittest.main()