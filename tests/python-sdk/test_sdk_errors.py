"""Strict public-error boundary of the SDK (M2.5-07).

Every SDK failure class returns the Core ``Result`` shape, never raises, and the
error object validates against the frozen public contract
``docs/contracts/anae-0.2.0.schema.json#/$defs/Error``:

* required ``code`` + ``message``, no additional properties;
* ``code`` in ``anae_core.ERROR_CODES`` (and in the schema enum);
* optional ``path`` is a JSON Pointer (``^/``), never a human label.

Covered classes: empty/invalid project text, stale revision, ``LOCKED_SCOPE``,
malformed commands/operations, missing native DLL (``INTERNAL`` with an
actionable message), missing project file, unknown module, unsupported document
operation, invalid graph and render cancellation.
"""

from __future__ import annotations

import copy
import unittest

import support

from anae_core import ERROR_CODES
from anae_sdk import unwrap

EXPECTED_CODES = {
    "INVALID_SCHEMA", "INVALID_GRAPH", "UNKNOWN_MODULE", "NOT_FOUND",
    "REVISION_CONFLICT", "LOCKED_SCOPE", "UNSUPPORTED_CAPABILITY",
    "CANCELLED", "INTERNAL",
}


class ErrorSchemaTests(unittest.TestCase):
    def test_contract_error_definition_matches_the_core_code_set(self):
        definition = support.error_definition()
        enum = definition["properties"]["code"]["enum"]
        self.assertEqual(set(enum), set(ERROR_CODES))
        self.assertEqual(set(enum), EXPECTED_CODES)
        self.assertFalse(definition["additionalProperties"])
        self.assertEqual(set(definition["required"]), {"code", "message"})
        self.assertEqual(definition["properties"]["path"]["pattern"], "^(/|$)")

    def test_validator_accepts_and_rejects_the_public_shape(self):
        if support.ERROR_VALIDATOR is None:  # pragma: no cover
            self.skipTest("jsonschema is required for this acceptance check")
        good = {"ok": False, "error": {"code": "INVALID_GRAPH", "message": "bad"}}
        self.assertTrue(support.ERROR_VALIDATOR.is_valid(good["error"]))
        self.assertFalse(support.ERROR_VALIDATOR.is_valid(
            {"code": "INVALID_GRAPH", "message": "bad", "extra": True}))
        self.assertFalse(support.ERROR_VALIDATOR.is_valid(
            {"code": "NOT_A_CODE", "message": "bad"}))
        self.assertFalse(support.ERROR_VALIDATOR.is_valid(
            {"code": "INVALID_GRAPH", "message": "bad", "path": "definitions[0]"}))


class PublicFailureTests(unittest.TestCase):
    def setUp(self):
        self.sdk = support.new_sdk()
        self.addCleanup(self.sdk.close)
        self.session = unwrap(self.sdk.create_project("sdk-errors", seed=42))
        unwrap(self.session.apply_operations(support.plain_operations(),
                                             command_id="errors-build"))

    def _assert(self, result, codes):
        error = support.assert_public_error(self, result, codes)
        self.assertIn(error["code"], EXPECTED_CODES)
        return error

    def test_invalid_project_text(self):
        error = self._assert(self.sdk.open_project_text("{not json"), "INVALID_SCHEMA")
        self.assertTrue(error["message"])
        self._assert(self.sdk.open_project_text(""), "INVALID_SCHEMA")
        self._assert(self.sdk.open_project_text(
            '{"format":"anae-project","fileVersion":4,"graph":{}}'), "INVALID_SCHEMA")

    def test_stale_revision(self):
        stale = self.session.revision()["graphRevision"] + 5
        result = self.session.apply_operations(
            [{"type": "parameter.set", "nodeId": "amp", "parameterId": "gain",
              "value": 0.1}], command_id="errors-stale", expected_revision=stale)
        self._assert(result, "REVISION_CONFLICT")
        self.assertEqual(self.session.revision()["graphRevision"], 1)

    def test_locked_scope(self):
        granted = support.new_sdk(allow_node_lock=True)
        self.addCleanup(granted.close)
        session = unwrap(granted.create_project("errors-locked"))
        unwrap(session.apply_operations(support.plain_operations(),
                                        command_id="errors-lock-build"))
        unwrap(session.apply_operations(
            [{"type": "node.lock.set", "nodeId": "amp", "locked": True}],
            command_id="errors-lock"))
        self._assert(session.apply_operations(
            [{"type": "parameter.set", "nodeId": "amp", "parameterId": "gain",
              "value": 0.1}], command_id="errors-locked-edit"), "LOCKED_SCOPE")

    def test_malformed_command_and_operations(self):
        self._assert(self.session.apply("not a command"), "INVALID_SCHEMA")
        self._assert(self.session.apply({}), "INVALID_SCHEMA")
        self._assert(self.session.apply({
            "schemaVersion": "0.2.0", "type": "graph.apply",
            "graphId": "sdk-errors", "commandId": "errors-malformed",
            "expectedRevision": 1, "operations": "not-a-list",
        }), "INVALID_SCHEMA")
        self._assert(self.session.apply_operations([], command_id="errors-empty"),
                     "INVALID_SCHEMA")
        self._assert(self.session.commit_operations("not-a-list",
                                                    edit_id="errors-ops"), "INVALID_SCHEMA")

    def test_missing_native_library(self):
        missing = support.temp_dir(self) / "missing-engine.dll"
        sdk = support.new_sdk(library_path=str(missing))
        self.addCleanup(sdk.close)
        session = unwrap(sdk.create_project("errors-missing-dll"))
        unwrap(session.apply_operations(support.plain_operations(),
                                        command_id="errors-dll-build"))
        error = self._assert(sdk.library(), "INTERNAL")
        self.assertIn("build", error["message"].lower())
        self._assert(session.render(duration_seconds=0.05), "INTERNAL")
        # The failure object is still the strict Result shape, not an exception.
        self.assertEqual(session.revision()["graphRevision"], 1)

    def test_missing_project_file(self):
        error = self._assert(
            self.sdk.open_project(support.temp_dir(self) / "does-not-exist.soundgraph.json"),
            "NOT_FOUND")
        self.assertIn("does-not-exist", error["message"])

    def test_unknown_module(self):
        self._assert(self.session.apply_operations([
            {"type": "node.add", "node": {
                "id": "bad", "moduleId": "anae.not-a-module",
                "moduleVersion": "0.1.0", "layerId": "main", "parameters": {}}},
        ], command_id="errors-unknown-module"), "UNKNOWN_MODULE")
        # A subgraph id that is not in the catalog is also UNKNOWN_MODULE.
        self._assert(self.session.apply_operations([
            {"type": "node.add", "node": {
                "id": "bad-call", "moduleId": "anae.subgraph.not-registered",
                "moduleVersion": "0.1.0", "layerId": "main", "parameters": {}}},
        ], command_id="errors-unknown-subgraph"), "UNKNOWN_MODULE")

    def test_unsupported_document_operation(self):
        self._assert(self.session.commit_operations(
            [{"type": "totally.unsupported"}], edit_id="errors-unsupported"),
            "UNSUPPORTED_CAPABILITY")

    def test_invalid_graph(self):
        revision = self.session.revision()["graphRevision"]
        command = support.parameter_command(0.5, "errors-retry", revision,
                                            graph_id="sdk-errors")
        unwrap(self.session.apply(command))
        changed = copy.deepcopy(command)
        changed["operations"][0]["value"] = 0.9
        self._assert(self.session.apply(changed), "INVALID_GRAPH")
        self._assert(self.session.apply_operations([
            {"type": "connection.add", "connection": {
                "id": "bad-connection",
                "from": {"nodeId": "missing", "portId": "audioOut"},
                "to": {"nodeId": "amp", "portId": "audioIn"}}},
        ], command_id="errors-invalid-graph"), "INVALID_GRAPH")

    @unittest.skipUnless(support.HAS_LIBRARY,
                         f"native library not built at {support.LIBRARY}")
    def test_cancelled_render(self):
        self._assert(self.session.render(duration_seconds=0.5,
                                         cancel=lambda: True), "CANCELLED")


class StrictSchemaBoundaryTests(unittest.TestCase):
    """Every public failure class, re-validated in one place.

    ``support.assert_public_error`` is the single helper every failure assertion
    in the suite uses: it requires ``{"ok": False, "error": ...}`` with a
    contract ``code``, a non-empty ``message`` and validates the object against
    ``docs/contracts/anae-0.2.0.schema.json#/$defs/Error`` (which forbids
    additional properties and non-JSON-Pointer paths). This test re-proves the
    whole frozen class list cannot regress silently.
    """

    def test_every_public_failure_class_validates_against_the_strict_schema(self):
        if support.ERROR_VALIDATOR is None:  # pragma: no cover
            self.skipTest("jsonschema is required for this acceptance check")
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = unwrap(sdk.create_project("strict-schema", seed=42))
        unwrap(session.apply_operations(support.plain_operations(),
                                        command_id="strict-build"))
        granted = support.new_sdk(allow_node_lock=True)
        self.addCleanup(granted.close)
        locked = unwrap(granted.create_project("strict-locked"))
        unwrap(locked.apply_operations(support.plain_operations(),
                                       command_id="strict-lock-build"))
        unwrap(locked.apply_operations(
            [{"type": "node.lock.set", "nodeId": "amp", "locked": True}],
            command_id="strict-lock"))
        revision = session.revision()["graphRevision"]
        missing_library_sdk = support.new_sdk(
            library_path=str(support.temp_dir(self) / "missing.dll"))
        self.addCleanup(missing_library_sdk.close)
        missing_library_session = unwrap(
            missing_library_sdk.create_project("strict-no-dll"))
        unwrap(missing_library_session.apply_operations(
            support.plain_operations(), command_id="strict-no-dll-build"))
        command = support.parameter_command(0.5, "strict-retry", revision,
                                            graph_id="strict-schema")
        unwrap(session.apply(command))
        changed = copy.deepcopy(command)
        changed["operations"][0]["value"] = 0.9
        failures = {
            "INVALID_SCHEMA": sdk.open_project_text("{not json"),
            "NOT_FOUND": sdk.open_project(
                support.temp_dir(self) / "missing.soundgraph.json"),
            "UNKNOWN_MODULE": session.apply_operations([
                {"type": "node.add", "node": {
                    "id": "bad", "moduleId": "anae.not-a-module",
                    "moduleVersion": "0.1.0", "layerId": "main",
                    "parameters": {}}},
            ], command_id="strict-unknown-module"),
            "REVISION_CONFLICT": session.apply_operations(
                [{"type": "parameter.set", "nodeId": "amp",
                  "parameterId": "gain", "value": 0.2}],
                command_id="strict-stale", expected_revision=revision + 9),
            "LOCKED_SCOPE": locked.apply_operations(
                [{"type": "parameter.set", "nodeId": "amp",
                  "parameterId": "gain", "value": 0.1}],
                command_id="strict-locked"),
            "INVALID_GRAPH": session.apply(changed),
            "UNSUPPORTED_CAPABILITY": session.commit_operations(
                [{"type": "totally.unsupported"}], edit_id="strict-unsupported"),
            "INTERNAL": missing_library_session.render(duration_seconds=0.05),
        }
        self.assertGreaterEqual(set(failures), {
            "INVALID_SCHEMA", "NOT_FOUND", "UNKNOWN_MODULE", "REVISION_CONFLICT",
            "LOCKED_SCOPE", "INVALID_GRAPH", "UNSUPPORTED_CAPABILITY", "INTERNAL",
        })
        for expected_code, result in failures.items():
            with self.subTest(code=expected_code):
                error = support.assert_public_error(self, result, expected_code)
                self.assertEqual(list(support.ERROR_VALIDATOR.iter_errors(error)), [])
        if support.HAS_LIBRARY:
            cancelled = session.render(duration_seconds=0.5,
                                       cancel=lambda: True)
            support.assert_public_error(self, cancelled, "CANCELLED")
        del missing_library_sdk, missing_library_session


class NoRaiseBoundaryTests(unittest.TestCase):
    def test_public_methods_never_raise_on_bad_input(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = unwrap(sdk.create_project("no-raise"))
        probes = [
            lambda: session.apply(None),
            lambda: session.apply_operations(None),
            lambda: session.commit(None),
            lambda: session.commit_operations("not-a-list"),
            lambda: session.apply_operations([{"type": "node.add"}],
                                             command_id="no-raise-bad-node"),
            lambda: sdk.open_project_text(None),
            lambda: sdk.create_session("not-a-document"),
            lambda: sdk.session("no-such-session"),
            lambda: sdk.close_session("no-such-session"),
            lambda: session.list_node_ports(""),
            lambda: session.sample_audio("no-such-asset"),
            lambda: session.analyze_pcm(b"junk"),
            lambda: session.import_sample(1234),
        ]
        for probe in probes:
            result = probe()
            support.assert_public_error(self, result)
        support.assert_public_error(self, session.undo(), "NOT_FOUND")


if __name__ == "__main__":
    unittest.main()
