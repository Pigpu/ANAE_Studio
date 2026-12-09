"""M2.5-08 HTTP contract surface regressions (Developer A F1/F2/F3/F5/F6)."""

from __future__ import annotations

import json
import unittest
import urllib.request

import support


class ContractSurfaceTests(support.ApiTestCase):
    def _plain_session(self) -> str:
        created = self.create_project("surface")
        session_id = created["sessionId"]
        support.assert_ok(self, self.client.post(f"/projects/{session_id}/commands", {
            "operations": support.plain_operations(), "commandId": "surface-build"}),
            context="build plain graph")
        return session_id

    def test_malformed_preview_body_is_a_contract_error_not_a_500(self):
        session_id = self._plain_session()
        for body in ({"durationSeconds": "abc"}, {"channels": "abc"},
                     {"sampleRate": [48000]}):
            response = self.client.post(f"/projects/{session_id}/preview", body)
            self.assertEqual(response.status_code, 422, response.text)
            payload = response.json
            self.assertIs(payload.get("ok"), False, payload)
            self.assertIn("code", payload["error"])
            self.assertEqual(response.headers.get("cache-control"), "no-store")

    def test_unknown_route_and_wrong_method_keep_the_contract_envelope(self):
        response = self.client.get("/does-not-exist")
        self.assertEqual(response.status_code, 404, response.text)
        self.assertIs(response.json.get("ok"), False)
        self.assertIn("code", response.json["error"])
        self.assertEqual(response.headers.get("cache-control"), "no-store")
        response = self.client.request("GET", "/projects/xyz/commands")
        self.assertEqual(response.status_code, 422, response.text)
        self.assertIs(response.json.get("ok"), False)
        self.assertEqual(response.headers.get("cache-control"), "no-store")

    def test_frames_is_rejected_as_a_private_option(self):
        session_id = self._plain_session()
        response = self.client.post(f"/projects/{session_id}/render", {"frames": 12000})
        self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(response.json["error"]["code"], "INVALID_SCHEMA")
        response = self.client.post(f"/projects/{session_id}/render", {"durationSeconds": "x"})
        self.assertEqual(response.status_code, 422, response.text)

    def test_replay_response_revision_matches_the_stored_revision(self):
        session_id = self._plain_session()
        command_a = {
            "operations": [{"type": "parameter.set", "nodeId": "amp",
                            "parameterId": "gain", "value": 0.3}],
            "commandId": "stored-a",
        }
        first = support.assert_ok(self, self.client.post(
            f"/projects/{session_id}/commands", command_a), context="command a")
        revision_a = first["revision"]["graphRevision"]
        support.assert_ok(self, self.client.post(f"/projects/{session_id}/commands", {
            "operations": [{"type": "parameter.set", "nodeId": "amp",
                            "parameterId": "gain", "value": 0.4}],
            "commandId": "stored-b",
        }), context="command b")
        response = self.client.post(f"/projects/{session_id}/commands", command_a)
        replay = support.assert_ok(self, response, context="replay command a")
        self.assertTrue(replay["replayed"], replay)
        self.assertEqual(replay["revision"]["graphRevision"], revision_a)
        self.assertEqual(response.headers.get("x-anae-graph-revision"), str(revision_a))
        current = support.assert_ok(self, self.client.get(f"/projects/{session_id}"))
        self.assertNotEqual(revision_a, current["revision"]["graphRevision"])

    def test_invalid_graph_id_is_rejected_without_creating_a_session(self):
        before = support.assert_ok(self, self.client.get("/projects"))["sessions"]
        for graph_id in ("测试", "", "space id", "x" * 200):
            response = self.client.post("/projects", {"graphId": graph_id})
            self.assertEqual(response.status_code, 422, response.text)
            self.assertIs(response.json.get("ok"), False)
        after = support.assert_ok(self, self.client.get("/projects"))["sessions"]
        self.assertEqual(len(before), len(after))

    def test_loopback_cors_preflight_is_allowed(self):
        request = urllib.request.Request(
            self.client.base_url + "/api/anae/v1/projects",
            method="OPTIONS",
            headers={
                "Origin": "http://127.0.0.1:5173",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type",
            },
        )
        with urllib.request.urlopen(request, timeout=10) as response:
            self.assertIn(response.status, (200, 204))
            self.assertEqual(response.headers.get("access-control-allow-origin"),
                             "http://127.0.0.1:5173")


if __name__ == "__main__":
    unittest.main()
