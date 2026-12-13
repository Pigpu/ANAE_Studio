"""Negative tests for the three-entry acceptance checks (M2.5-10k-03 K01-K21).

Every mutation of a valid record must be detected by a named check, and the
summary/exit-code helpers must fail for a broken project set. A legal session
revision reset and legal empty asset/definition sets must pass.
"""

from __future__ import annotations

import copy
import hashlib
import json
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import three_entry_checks as checks  # noqa: E402

ZERO = "0" * 64
ONE = "1" * 64
TWO = "2" * 64


def _graph(graph_id: str, revision: int, *, call: bool = False) -> dict:
    nodes = [{"id": "osc", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
              "layerId": "main", "parameters": {"frequency": 331}}]
    if call:
        nodes = [{"id": "call-1", "moduleId": "anae.subgraph.acceptance",
                  "moduleVersion": "0.1.0", "layerId": "main", "parameters": {}}]
    return {"schemaVersion": "0.2.0", "graphId": graph_id, "revision": revision,
            "seed": 42, "layers": [{"id": "main", "name": "Main", "locked": False}],
            "nodes": nodes, "connections": [], "timeline": [],
            "output": {"nodeId": nodes[0]["id"], "portId": "audioOut"}}


def _entry(graph: dict, revision: dict, *, sha: str = ZERO, assets=None,
           definitions=None) -> dict:
    return {
        "graph": copy.deepcopy(graph),
        "definitions": copy.deepcopy(definitions or []),
        "definitionLayouts": {},
        "metadata": {"layout": {}, "nodeNames": {}, "sampleBindings": {}},
        "assets": copy.deepcopy(assets or []),
        "wavSha256": sha,
        "frames": 12000,
        "channels": 1,
        "sessionRevision": copy.deepcopy(revision),
    }


def valid_record(*, name: str = "valid", edit_kind: str = "graph-command",
                 graph_revision: int = 2, assets=None, definitions=None,
                 digest: str = ZERO) -> dict:
    """A complete record that passes every required check."""

    assets = assets or []
    definitions = definitions or []
    opened_revision = {"graphRevision": graph_revision - 1, "definitionRevision": 0}
    edited_revision = {"graphRevision": graph_revision,
                       "definitionRevision": 1 if edit_kind == "document-edit" else 0}
    reopened_revision = {"graphId": "check-demo", "graphRevision": graph_revision,
                         "definitionRevision": 0}
    if edit_kind == "document-edit":
        opened_graph = _graph("check-demo", graph_revision - 1)
        opened_definitions = []
        edited_graph = _graph("check-demo", graph_revision, call=True)
        edited_definitions = definitions or [{
            "schemaVersion": "0.2.0", "id": "anae.subgraph.acceptance",
            "version": "0.1.0", "description": "Acceptance wrap",
            "inputs": [], "outputs": [{"id": "audioOut", "kind": "audio"}],
            "parameters": [], "nodes": [], "connections": [],
        }]
    else:
        opened_graph = _graph("check-demo", graph_revision - 1)
        opened_definitions = definitions
        edited_graph = _graph("check-demo", graph_revision)
        edited_definitions = definitions
    opened = _entry(opened_graph, opened_revision, assets=assets,
                    definitions=opened_definitions)
    edited = _entry(edited_graph, edited_revision, sha=digest, assets=assets,
                    definitions=edited_definitions)
    reopened = _entry(edited_graph, reopened_revision, sha=digest, assets=assets,
                      definitions=edited_definitions)
    http_entry = _entry(edited_graph, {}, sha=digest, assets=assets,
                        definitions=edited_definitions)
    http_entry.pop("sessionRevision")
    http_entry["revision"] = dict(reopened_revision)
    sdk_entry = _entry(edited_graph, {}, sha=digest, assets=assets,
                       definitions=edited_definitions)
    sdk_entry.pop("sessionRevision")
    sdk_entry["revision"] = dict(reopened_revision)
    saved_project = {
        "format": "anae-project",
        "fileVersion": 4,
        "graph": copy.deepcopy(edited_graph),
        "subgraphDefinitions": copy.deepcopy(edited_definitions),
        "layout": {},
        "nodeNames": {},
        "sampleBindings": {},
        "assets": copy.deepcopy(assets),
    }
    return {
        "name": name,
        "editKind": edit_kind,
        "expectedDefinitionEdits": 1 if edit_kind == "document-edit" else 0,
        "options": {"durationSeconds": 0.25, "sampleRate": 48000, "channels": 1,
                    "blockFrames": 128, "seed": 42},
        "edit": ({"nodeId": "osc", "value": 331} if edit_kind == "graph-command"
                 else {"wrap": True}),
        "studioOpened": opened,
        "studioEdited": edited,
        "studioBeforeSave": copy.deepcopy(edited),
        "studioReopened": reopened,
        "http": http_entry,
        "sdk": sdk_entry,
        "saved": {
            "sha256": ONE,
            "pageSha256": ONE,
            "bytes": 2048,
            "project": saved_project,
            "revision": {"graphId": "check-demo", "graphRevision": graph_revision},
            "assets": copy.deepcopy(assets),
        },
        "download": {"sha256": digest, "bytes": 24044, "path": "synthetic.wav"},
    }


def asset(asset_id: str, name: str, payload: bytes) -> dict:
    return {
        "assetId": asset_id,
        "name": name,
        "mimeType": "audio/wav",
        "bytesLength": len(payload),
        "contentSha256": hashlib.sha256(payload).hexdigest(),
    }


class ThreeEntryCheckTests(unittest.TestCase):
    def assert_detected(self, record: dict, expected_check: str) -> None:
        report = checks.evaluate_project(record)
        self.assertFalse(report.ok, f"{expected_check} was not detected")
        self.assertIn(expected_check, [failure.name for failure in report.failures()])
        summary = checks.summarise([report], expected_projects=[record["name"]])
        self.assertFalse(summary["ok"])
        self.assertEqual(checks.exit_code(summary), 1)

    def test_the_valid_record_passes(self):
        record = valid_record()
        report = checks.evaluate_project(record)
        self.assertTrue(report.ok, [failure.detail for failure in report.failures()])
        summary = checks.summarise([report], expected_projects=["valid"])
        self.assertTrue(summary["ok"])
        self.assertEqual(checks.exit_code(summary), 0)

    def test_k01_studio_definition_revision_missing(self):
        record = valid_record()
        del record["studioEdited"]["sessionRevision"]["definitionRevision"]
        self.assert_detected(record, "evidence")

    def test_k02_studio_definition_revision_taken_from_graph_revision(self):
        record = valid_record(graph_revision=9)
        record["studioEdited"]["sessionRevision"]["definitionRevision"] = 9
        self.assert_detected(record, "definitionRevisionSession")

    def test_k03_graph_and_definition_revisions_may_be_equal(self):
        record = valid_record(edit_kind="document-edit", graph_revision=1)
        report = checks.evaluate_project(record)
        self.assertTrue(report.ok, [failure.detail for failure in report.failures()])

    def test_k04_definition_changed_without_revision_change(self):
        record = valid_record(edit_kind="document-edit")
        record["studioEdited"]["sessionRevision"]["definitionRevision"] = 0
        self.assert_detected(record, "definitionRevisionSession")

    def test_k05_http_revision_missing(self):
        record = valid_record()
        del record["http"]["revision"]
        self.assert_detected(record, "evidence")

    def test_k06_sdk_graph_missing(self):
        record = valid_record()
        del record["sdk"]["graph"]
        self.assert_detected(record, "evidence")

    def test_k07_sdk_assets_missing(self):
        record = valid_record()
        del record["sdk"]["assets"]
        self.assert_detected(record, "evidence")

    def test_k08_sdk_definitions_missing(self):
        record = valid_record()
        del record["sdk"]["definitions"]
        self.assert_detected(record, "evidence")

    def test_k09_sdk_metadata_missing(self):
        record = valid_record()
        del record["sdk"]["metadata"]
        self.assert_detected(record, "evidence")

    def test_k10_studio_reopened_missing(self):
        record = valid_record()
        del record["studioReopened"]
        self.assert_detected(record, "evidence")

    def test_k11_saved_evidence_missing(self):
        record = valid_record()
        del record["saved"]
        self.assert_detected(record, "evidence")

    def test_k12_legal_empty_asset_set_passes(self):
        record = valid_record()
        record["saved"]["assets"] = []
        report = checks.evaluate_project(record)
        self.assertTrue(report.ok, [failure.detail for failure in report.failures()])

    def test_k13_legal_empty_definition_set_passes(self):
        record = valid_record()
        report = checks.evaluate_project(record)
        self.assertTrue(report.ok, [failure.detail for failure in report.failures()])

    def test_k14_required_field_null(self):
        record = valid_record()
        record["http"]["graph"] = None
        self.assert_detected(record, "evidence")

    def test_k15_required_field_wrong_type(self):
        record = valid_record()
        record["sdk"]["assets"] = {}
        self.assert_detected(record, "evidence")

    def test_k16_asset_digest_missing_or_invalid(self):
        payload = b"payload"
        record = valid_record(assets=[asset("a" * 64, "tone.wav", payload)])
        record["http"]["assets"][0]["contentSha256"] = "not-a-digest"
        self.assert_detected(record, "evidence")

    def test_k17_asset_content_replaced_with_the_same_id(self):
        first = asset("a" * 64, "tone.wav", b"first payload")
        second = asset("a" * 64, "tone.wav", b"second payload")
        record = valid_record(assets=[first])
        record["http"]["assets"] = [second]
        self.assert_detected(record, "assets")

    def test_k18_project_count_too_small(self):
        record = valid_record()
        report = checks.evaluate_project(record)
        summary = checks.summarise([report], expected_projects=["valid", "missing-project"])
        self.assertFalse(summary["ok"])
        self.assertTrue(any("missing projects" in problem for problem in summary["problems"]))
        self.assertEqual(checks.exit_code(summary), 1)

    def test_k19_duplicate_project_names(self):
        first = checks.evaluate_project(valid_record(name="same"))
        second = checks.evaluate_project(valid_record(name="same"))
        summary = checks.summarise([first, second], expected_projects=["same"])
        self.assertFalse(summary["ok"])
        self.assertTrue(any("duplicate project names" in problem
                            for problem in summary["problems"]))

    def test_k20_empty_results(self):
        summary = checks.summarise([], expected_projects=["valid"])
        self.assertFalse(summary["ok"])
        self.assertEqual(checks.exit_code(summary), 1)
        self.assertIn("no project reports were produced", summary["problems"])

    def test_k21_cli_exit_code_follows_the_summary(self):
        good = checks.evaluate_project(valid_record(name="good"))
        broken = valid_record(name="broken")
        broken["http"]["graph"] = None
        bad = checks.evaluate_project(broken)
        self.assertEqual(checks.exit_code(checks.summarise([good], ["good"])), 0)
        self.assertEqual(checks.exit_code(checks.summarise([good, bad], ["good", "broken"])), 1)

    def test_a_document_edit_project_requires_the_definition_change(self):
        record = valid_record(edit_kind="document-edit")
        record["studioEdited"]["definitions"] = copy.deepcopy(
            record["studioOpened"]["definitions"])
        report = checks.evaluate_project(record)
        self.assertFalse(report.ok)
        self.assertIn("editApplied", [failure.name for failure in report.failures()])

    def test_a_missing_download_is_detected(self):
        record = valid_record()
        del record["download"]
        self.assert_detected(record, "evidence")


class VerificationCliTests(unittest.TestCase):
    """K21: the command-line verifier must return a non-zero exit code on failure."""

    VERIFIER = ROOT / "scripts" / "verify-three-entry-ui.py"

    def _run(self, directory: pathlib.Path) -> int:
        import subprocess
        import sys
        completed = subprocess.run(
            [sys.executable, "-B", str(self.VERIFIER), "--records-only", str(directory)],
            capture_output=True, text=True, cwd=str(ROOT), timeout=120)
        return completed.returncode

    def test_cli_exit_code_matches_the_verdict(self):
        import json
        import tempfile
        record = valid_record(name="cli-project")
        with tempfile.TemporaryDirectory(prefix="anae-cli-check-") as directory:
            path = pathlib.Path(directory) / "cli-project.record.json"
            path.write_text(json.dumps(record), encoding="utf-8")
            self.assertEqual(self._run(pathlib.Path(directory)), 0)
            broken = copy.deepcopy(record)
            del broken["sdk"]["graph"]
            path.write_text(json.dumps(broken), encoding="utf-8")
            self.assertNotEqual(self._run(pathlib.Path(directory)), 0)
            path.unlink()
            self.assertNotEqual(self._run(pathlib.Path(directory)), 0)


class RealStudioRecordTests(unittest.TestCase):
    """At least one real Studio record must pass the hardened checks."""

    RECORDS = ROOT / "work" / "m2-5-closeout" / "10k" / "three-entry"

    def test_real_records_pass(self):
        paths = sorted(self.RECORDS.glob("*.record.json"))
        if not paths:
            self.skipTest("no real Studio three-entry evidence in this checkout")
        reports = []
        for path in paths:
            record = json.loads(path.read_text(encoding="utf-8"))
            report = checks.evaluate_project(record)
            self.assertTrue(report.ok,
                            f"{path.name}: {[failure.detail for failure in report.failures()]}")
            reports.append(report)
        summary = checks.summarise(reports, expected_projects=[report.name for report in reports])
        self.assertTrue(summary["ok"], summary["problems"])


if __name__ == "__main__":
    unittest.main()
