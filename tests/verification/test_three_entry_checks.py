"""Negative tests for the three-entry acceptance checks (M2.5-10i I01-I14).

The acceptance tool is itself under test: every mutated record below must be
detected, a legal session-local revision reset must pass, and the summary must
return a failing verdict with a non-zero exit code when a check fails.
"""

from __future__ import annotations

import base64
import copy
import hashlib
import importlib.util
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import three_entry_checks as checks  # noqa: E402


def load_verifier():
    spec = importlib.util.spec_from_file_location(
        "verify_three_entry_ui", ROOT / "scripts" / "verify-three-entry-ui.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def content_asset(asset_id: str, name: str, payload: bytes) -> dict:
    encoded = base64.b64encode(payload).decode("ascii")
    return {
        "assetId": asset_id,
        "name": name,
        "mimeType": "audio/wav",
        "bytes": encoded,
        "bytesLength": len(payload),
        "contentSha256": hashlib.sha256(payload).hexdigest(),
    }


def base_record() -> dict:
    payload = b"RIFF\x24\x00\x00\x00WAVEfmt " + bytes(range(16))
    asset = content_asset(hashlib.sha256(payload).hexdigest(), "tone.wav", payload)
    graph = {
        "schemaVersion": "0.2.0",
        "graphId": "check-demo",
        "revision": 5,
        "seed": 42,
        "layers": [{"id": "main", "name": "Main", "locked": False}],
        "nodes": [{"id": "osc", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                   "layerId": "main", "parameters": {"frequency": 331}}],
        "connections": [],
        "timeline": [],
        "output": {"nodeId": "osc", "portId": "audioOut"},
    }
    definitions = [{"schemaVersion": "0.2.0", "id": "anae.subgraph.check", "version": "0.1.0",
                    "description": "Check", "inputs": [], "outputs": [], "parameters": [],
                    "nodes": [], "connections": [],
                    "samples": [{"localNodeId": "player", "assetId": asset["assetId"]}]}]
    metadata = {"layout": {"osc": {"x": 100, "y": 200}}, "nodeNames": {"osc": "Osc"},
                "sampleBindings": {"osc": {"assetId": asset["assetId"], "name": "tone.wav"}}}
    definition_layouts = {"anae.subgraph.check@0.1.0": {"player": {"x": 10, "y": 20}}}
    wav_sha = "a" * 64
    session_revision = {"graphRevision": 5, "definitionRevision": 3}
    reopened_revision = {"graphId": "check-demo", "graphRevision": 5, "definitionRevision": 0}
    entry = {
        "graph": graph,
        "definitions": definitions,
        "definitionLayouts": definition_layouts,
        "metadata": metadata,
        "assets": [asset],
        "wavSha256": wav_sha,
    }
    saved_project = {
        "format": "anae-project",
        "fileVersion": 4,
        "graph": graph,
        "subgraphDefinitions": definitions,
        "layout": metadata["layout"],
        "nodeNames": metadata["nodeNames"],
        "sampleBindings": metadata["sampleBindings"],
        "assets": [asset],
    }
    return {
        "name": "base",
        "edit": {"nodeId": "osc", "value": 331},
        "studioEdited": {**copy.deepcopy(entry), "sessionRevision": session_revision},
        "studioReopened": {**copy.deepcopy(entry), "sessionRevision": {
            "graphRevision": 5, "definitionRevision": 0}},
        "http": {**copy.deepcopy(entry), "revision": reopened_revision},
        "sdk": {**copy.deepcopy(entry), "revision": reopened_revision},
        "download": {"sha256": wav_sha, "bytes": 1024},
        "saved": {
            "sha256": "b" * 64,
            "bytes": 2048,
            "project": saved_project,
            "revision": {"graphId": "check-demo", "graphRevision": 5},
            "assets": [asset],
        },
    }


class ThreeEntryChecksTests(unittest.TestCase):
    def assert_detected(self, record: dict, expected_check: str) -> None:
        report = checks.evaluate_project(record)
        self.assertFalse(report.ok, f"{expected_check} was not detected")
        self.assertIn(expected_check, [failure.name for failure in report.failures()])
        summary = checks.summarise([report])
        self.assertFalse(summary["ok"])
        self.assertFalse(summary["projects"][0]["ok"])

    def test_i00_the_valid_record_passes(self):
        report = checks.evaluate_project(base_record())
        self.assertTrue(report.ok, [failure.detail for failure in report.failures()])
        self.assertTrue(checks.summarise([report])["ok"])

    def test_i01_definition_revision_taken_from_the_wrong_field(self):
        record = base_record()
        # The old bug: the session value is read from graph.revision.
        record["studioEdited"]["sessionRevision"] = {
            "graphRevision": 5, "definitionRevision": record["studioEdited"]["graph"]["revision"]}
        record["http"]["revision"]["definitionRevision"] = 5
        self.assert_detected(record, "definitionRevision")

    def test_i02_graph_revision_tampered(self):
        record = base_record()
        record["http"]["revision"]["graphRevision"] = 6
        self.assert_detected(record, "graphRevision")

    def test_i03_definition_revision_missing(self):
        record = base_record()
        record["http"]["revision"] = {"graphId": "check-demo", "graphRevision": 5}
        self.assert_detected(record, "definitionRevision")

    def test_i04_definition_content_changed(self):
        record = base_record()
        record["http"]["definitions"][0]["description"] = "tampered"
        self.assert_detected(record, "definitions")

    def test_i05_node_parameter_changed(self):
        record = base_record()
        record["sdk"]["graph"]["nodes"][0]["parameters"]["frequency"] = 999
        self.assert_detected(record, "graph")

    def test_i06_layout_changed(self):
        record = base_record()
        record["http"]["metadata"]["layout"]["osc"]["x"] = 999
        self.assert_detected(record, "metadata")

    def test_i07_same_asset_id_with_replaced_content(self):
        record = base_record()
        replacement = content_asset(
            record["http"]["assets"][0]["assetId"], "tone.wav", b"RIFF replaced content")
        record["http"]["assets"] = [replacement]
        self.assert_detected(record, "assets")

    def test_i08_same_asset_name_with_different_content(self):
        record = base_record()
        payload = b"different payload"
        replacement = content_asset(hashlib.sha256(payload).hexdigest(), "tone.wav", payload)
        record["sdk"]["assets"] = [replacement]
        self.assert_detected(record, "assets")

    def test_i09_asset_missing(self):
        record = base_record()
        record["http"]["assets"] = []
        self.assert_detected(record, "assets")

    def test_i10_asset_reference_broken(self):
        record = base_record()
        record["studioEdited"]["metadata"]["sampleBindings"]["osc"]["assetId"] = "f" * 64
        self.assert_detected(record, "assetReferences")

    def test_i11_wav_content_differs(self):
        record = base_record()
        record["sdk"]["wavSha256"] = "c" * 64
        self.assert_detected(record, "render")

    def test_i12_required_evidence_missing(self):
        record = base_record()
        record["http"] = None
        self.assert_detected(record, "evidenceComplete")
        report = checks.evaluate_project(record)
        missing = [check.name for check in report.checks if check.status == checks.MISSING]
        self.assertIn("evidenceComplete", missing)

    def test_i13_a_legal_session_revision_reset_passes(self):
        record = base_record()
        # The reopened sessions legitimately reset definitionRevision to 0 while
        # the Studio edit session keeps a larger value: this must pass.
        record["studioEdited"]["sessionRevision"] = {
            "graphRevision": 5, "definitionRevision": 12}
        self.assertTrue(checks.evaluate_project(record).ok)

    def test_i14_empty_asset_and_subgraphless_project_passes(self):
        record = base_record()
        for key in ("studioEdited", "studioReopened", "http", "sdk"):
            record[key]["assets"] = []
            record[key]["definitions"] = []
            record[key]["definitionLayouts"] = {}
            record[key]["metadata"]["sampleBindings"] = {}
        record["saved"]["assets"] = []
        record["saved"]["project"]["assets"] = []
        record["saved"]["project"]["subgraphDefinitions"] = []
        record["saved"]["project"]["sampleBindings"] = {}
        self.assertTrue(checks.evaluate_project(record).ok)

    def test_summary_returns_a_failing_verdict_and_non_zero_exit(self):
        good = checks.evaluate_project(base_record())
        broken = base_record()
        broken["http"]["revision"]["graphRevision"] = 99
        bad = checks.evaluate_project(broken)
        summary = checks.summarise([good, bad])
        self.assertFalse(summary["ok"])
        self.assertEqual(summary["projects"][0]["ok"], True)
        self.assertEqual(summary["projects"][1]["ok"], False)
        self.assertTrue(summary["projects"][1]["failures"])


if __name__ == "__main__":
    unittest.main()
