"""I-011 HTTP regression: async + sync draft routes refuse without isolation.

The service runs with ``ANAE_EXECUTION_TEST_FORCE_UNAVAILABLE=1``, which can
only make the isolation probe stricter. Both the async draft-task route and the
legacy synchronous draft route must fail with an explicit diagnostic, create no
draft, call the model only once (no auto-repair) and leave the project untouched.
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "tests" / "agent-provider"))
from support import FakeModelServer, LiveAgentService  # noqa: E402

PROJECTS = "/api/anae/v1/projects"
GOOD_METAL = {
    "summary": "金属碰撞",
    "operations": [
        {"type": "node.add", "node": {
            "id": "iso-metal", "moduleId": "anae.modal-resonator",
            "moduleVersion": "0.1.0", "layerId": "main",
            "parameters": {"frequency": 1800, "decay": 0.4}}},
        {"type": "output.set", "output": {"nodeId": "iso-metal",
                                          "portId": "audioOut"}},
    ],
}


class IsolationRefusalApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.execution_root = Path(tempfile.mkdtemp(prefix="anae-iso-http-"))
        cls.fake = FakeModelServer().start()
        cls.service = LiveAgentService().start(
            ANAE_EXECUTION_TEST_FORCE_UNAVAILABLE="1",
            ANAE_EXECUTION_WORK_ROOT=str(cls.execution_root),
        )
        cls.service.configure_profile(cls.fake.base_url, model="fake-chat")
        cls.client = cls.service.client

    @classmethod
    def tearDownClass(cls) -> None:
        cls.service.stop()
        cls.fake.stop()

    def setUp(self) -> None:
        self.fake.requests = []
        self.fake.contents = [json.dumps(GOOD_METAL)]
        response = self.client.post(PROJECTS, {"graphId": f"iso-{self._testMethodName}",
                                               "seed": 9})
        self.assertEqual(response.status_code, 200, response.text)
        self.session = response.json["value"]["sessionId"]
        self.base_revision = response.json["value"]["revision"]["graphRevision"]

    def graph(self) -> dict:
        return self.client.get(f"{PROJECTS}/{self.session}/graph").json["value"]["graph"]

    def draft_calls(self) -> list:
        return [record for record in self.fake.requests
                if record["method"] == "POST" and record["body"]
                and record["path"].endswith("/chat/completions")]

    def assert_no_staging(self) -> None:
        leftovers = list(self.execution_root.rglob("anae-exec-*")) \
            if self.execution_root.exists() else []
        self.assertEqual(leftovers, [], f"execution staging leaked: {leftovers}")

    def test_async_draft_task_is_refused_without_isolation(self) -> None:
        started = self.client.post(
            f"{PROJECTS}/{self.session}/agent/draft/tasks",
            {"instruction": "做一声金属碰撞", "expectedGraphRevision": self.base_revision})
        self.assertEqual(started.status_code, 200, started.text)
        task_id = started.json["value"]["taskId"]
        events = self.client.stream(
            f"{PROJECTS}/{self.session}/agent/draft/tasks/{task_id}/events")
        types = [event["type"] for event in events]
        self.assertIn("draft.failed", types)
        self.assertNotIn("draft.created", types)
        self.assertNotIn("execution.started", types,
                         "no execution process may start without verified isolation")
        failed = next(event for event in events if event["type"] == "draft.failed")
        self.assertEqual(failed["payload"]["error"]["code"],
                         "ISOLATION_APPCONTAINER_UNAVAILABLE")
        diagnostics = failed["payload"]["diagnostics"]
        self.assertTrue(diagnostics)
        self.assertFalse(diagnostics[0]["repairable"],
                         "an isolation failure must not trigger auto-repair")
        self.assertEqual([node["id"] for node in self.graph()["nodes"]], [])
        # M3-04: one planning call plus one generation call. The isolation
        # diagnostic is still not fed back for a repair, so nothing follows.
        self.assertEqual(len(self.draft_calls()), 2)
        self.assert_no_staging()
        # No draft id was produced, so there is nothing to apply.
        self.assertNotIn("draft", failed["payload"])

    def test_sync_draft_route_is_refused_consistently(self) -> None:
        response = self.client.post(
            f"{PROJECTS}/{self.session}/agent/draft",
            {"instruction": "做一声金属碰撞",
             "expectedGraphRevision": self.base_revision})
        self.assertFalse(response.json.get("ok"), response.text)
        self.assertEqual(response.json["error"]["code"],
                         "ISOLATION_APPCONTAINER_UNAVAILABLE")
        self.assertTrue(response.json["error"].get("diagnostics"))
        self.assertEqual([node["id"] for node in self.graph()["nodes"]], [])
        self.assertEqual(len(self.draft_calls()), 2)
        self.assert_no_staging()


if __name__ == "__main__":
    unittest.main()
