"""Contract error mapping and status-code tests (M2.5-08).

Every failure object is validated against
``docs/contracts/anae-0.2.0.schema.json#/$defs/Error`` with jsonschema, and its
HTTP status is checked against the frozen mapping in ``docs/contracts/anae-http-api.md``.

Acceptance: ``python -B -m unittest discover -s tests/anae-api -v`` from the
migration worktree root (see ``support.py``).
"""

from __future__ import annotations

import json
import unittest

import support


class ErrorMappingTests(support.ApiTestCase):
    """409/422/404 mapping and the strict public error object."""

    def setUp(self) -> None:
        self.project = self.build_plain_project("errors-project")
        self.session_id = self.project["sessionId"]

    def _state(self) -> dict:
        """Revision/graph/mutation-events and the current audio digest.

        Execution events published by the probe renders are not part of the
        mutation stream, so only revision-level events are compared.
        """

        rendered = self.render(self.session_id, durationSeconds=0.05)
        events = self.events(self.session_id)
        graph = self.graph(self.session_id)
        return {
            "revision": graph["revision"],
            "graph": graph["graph"],
            "mutations": support.mutation_events(events),
            "wavSha256": support.sha256_bytes(rendered.body),
        }

    def test_stale_expected_revision_is_409_revision_conflict(self):
        before = self._state()
        response = self.command(
            self.session_id,
            [{"type": "parameter.set", "nodeId": "amp",
              "parameterId": "gain", "value": 0.6}],
            command_id="stale-command", expected_revision=1)
        error = support.assert_error(self, response, "REVISION_CONFLICT",
                                     context="stale expectedRevision")
        self.assertIn("revision", error["message"].lower())

        after = self._state()
        self.assertEqual(after["revision"], before["revision"],
                         "a rejected write must not advance the revision")
        self.assertEqual(after["graph"], before["graph"])
        self.assertEqual(after["mutations"], before["mutations"])
        self.assertEqual(after["wavSha256"], before["wavSha256"])

    def test_malformed_operation_envelope_is_422_invalid_schema(self):
        cases = {
            "operations is not a list": {"operations": "not-a-list"},
            "empty operations": {"operations": []},
            "missing operations": {},
            "numeric commandId": {
                "operations": [{"type": "parameter.set", "nodeId": "amp",
                                "parameterId": "gain", "value": 0.3}],
                "commandId": 123},
            "string expectedRevision": {
                "operations": [{"type": "parameter.set", "nodeId": "amp",
                                "parameterId": "gain", "value": 0.3}],
                "commandId": "string-expected", "expectedRevision": "2"},
            "negative expectedRevision": {
                "operations": [{"type": "parameter.set", "nodeId": "amp",
                                "parameterId": "gain", "value": 0.3}],
                "commandId": "negative-expected", "expectedRevision": -1},
        }
        before = self._state()
        for label, body in cases.items():
            with self.subTest(label=label):
                response = self.client.post(f"/projects/{self.session_id}/commands",
                                            body)
                support.assert_error(self, response, "INVALID_SCHEMA",
                                     context=label)
        after = self._state()
        self.assertEqual(after["revision"], before["revision"])
        self.assertEqual(after["graph"], before["graph"])
        self.assertEqual(after["mutations"], before["mutations"])

    def test_malformed_operation_objects_are_422_contract_errors(self):
        cases = {
            "node.add without node": (
                [{"type": "node.add"}],
                ("INVALID_GRAPH", "INVALID_SCHEMA", "UNSUPPORTED_CAPABILITY")),
            "unknown operation type": (
                [{"type": "totally.unsupported"}],
                ("UNSUPPORTED_CAPABILITY", "INVALID_GRAPH", "INVALID_SCHEMA")),
            "parameter.set without fields": (
                [{"type": "parameter.set"}],
                ("INVALID_GRAPH", "INVALID_SCHEMA")),
        }
        for label, (operations, codes) in cases.items():
            with self.subTest(label=label):
                response = self.command(self.session_id, operations,
                                        command_id=f"malformed-{label}")
                error = support.assert_error(self, response, codes, context=label)
                self.assertTrue(error["message"].strip())

    def test_unknown_session_endpoints_are_404_not_found(self):
        for method, path in (
                ("GET", "/projects/no-such-session/graph"),
                ("GET", "/projects/no-such-session/events?after=0"),
                ("POST", "/projects/no-such-session/commands"),
                ("POST", "/projects/no-such-session/render"),
                ("POST", "/projects/no-such-session/undo"),
        ):
            with self.subTest(method=method, path=path):
                body = {"operations": [{"type": "node.add"}]} \
                    if path.endswith("commands") else None
                if body is None:
                    response = self.client.request(method, path)
                else:
                    response = self.client.request(method, path, body)
                support.assert_error(self, response, "NOT_FOUND", context=path)

    def test_unknown_module_operation_is_422(self):
        response = self.command(self.session_id, [{
            "type": "node.add",
            "node": {"id": "ghost", "moduleId": "anae.not-real",
                     "moduleVersion": "9.9.9", "layerId": "main",
                     "parameters": {}},
        }], command_id="unknown-module")
        error = support.assert_error(self, response,
                                     ("UNKNOWN_MODULE", "INVALID_GRAPH"),
                                     context="unknown module")
        self.assertIn("anae.not-real", error["message"])
        self.assertEqual(self.graph(self.session_id)["revision"],
                         self.project["revision"],
                         "a rejected module write must not advance the revision")

    def test_missing_project_file_is_404_not_found(self):
        response = self.client.post("/projects/open",
                                    {"path": "missing-file.soundgraph.json"})
        error = support.assert_error(self, response, "NOT_FOUND",
                                     context="missing project file")
        self.assertIn("missing-file.soundgraph.json", error["message"])
        self.assertFalse((self.sessions_dir / "missing-file.soundgraph.json").exists())

    def test_save_outside_sessions_root_is_rejected(self):
        outside = self.server.temp_dir / "outside"
        outside.mkdir(exist_ok=True)

        relative_escape = self.client.post(
            f"/projects/{self.session_id}/save",
            {"path": "../escaped.soundgraph.json"})
        support.assert_error(self, relative_escape, "INVALID_SCHEMA",
                             context="relative save escape")
        self.assertFalse((self.sessions_dir.parent / "escaped.soundgraph.json").exists(),
                         "a rejected save must not write outside the sessions root")

        absolute_escape = self.client.post(
            f"/projects/{self.session_id}/save",
            {"path": str(outside / "escaped.soundgraph.json")})
        support.assert_error(self, absolute_escape, "INVALID_SCHEMA",
                             context="absolute save escape")
        self.assertFalse((outside / "escaped.soundgraph.json").exists())

        missing_path = self.client.post(f"/projects/{self.session_id}/save", {})
        support.assert_error(self, missing_path, "INVALID_SCHEMA",
                             context="save without path")

        # The session is untouched by all rejected saves and still saves inside.
        inside = support.assert_ok(self, self.client.post(
            f"/projects/{self.session_id}/save",
            {"path": "after-rejected-saves.soundgraph.json"}),
            context="save inside root")
        self.assertTrue((self.sessions_dir / "after-rejected-saves.soundgraph.json").is_file())
        self.assertEqual(inside["revision"], self.project["revision"])

    def test_non_object_request_body_keeps_the_contract_envelope(self):
        """Contract line 11: *all* JSON responses are ok/value or ok/error.

        FastAPI's own request validation currently answers a non-object body with
        its native ``{"detail": ...}`` 422 envelope instead of the contract error
        object. Reported to the service owner; flips to a normal assertion once
        the service maps request-validation failures through ``result_response``.
        """

        response = self.client.post(f"/projects/{self.session_id}/commands", [1, 2])
        self.assertEqual(response.status_code, 422)
        body = json.loads(response.body.decode("utf-8"))
        self.assertEqual(set(body.keys()), {"ok", "error"})


if __name__ == "__main__":
    unittest.main(verbosity=2)
