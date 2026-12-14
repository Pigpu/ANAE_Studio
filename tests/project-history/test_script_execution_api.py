"""M3-03 script execution: real isolated build, diagnosis, repair, preview, apply.

The provider is the controllable fake from ``tests/agent-provider``. The
execution itself is real: a separate AppContainer child process, host
revalidation and the native engine render path.
"""

from __future__ import annotations

import json
import struct
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "tests" / "agent-provider"))
from support import FakeModelServer, LiveAgentService  # noqa: E402

PROJECTS = "/api/anae/v1/projects"
GOOD_METAL = {
    "summary": "金属碰撞：噪声瞬态 + 三个模态共振",
    "operations": [
        {"type": "node.add", "node": {
            "id": "hit-burst", "moduleId": "anae.noise-burst", "moduleVersion": "0.1.0",
            "layerId": "main", "parameters": {"duration": 0.012}}},
        {"type": "node.add", "node": {
            "id": "metal-a", "moduleId": "anae.modal-resonator", "moduleVersion": "0.1.0",
            "layerId": "main", "parameters": {"frequency": 1800, "decay": 0.35,
                                              "gain": 0.8}}},
        {"type": "connection.add", "connection": {
            "id": "hit-a", "from": {"nodeId": "hit-burst", "portId": "audioOut"},
            "to": {"nodeId": "metal-a", "portId": "audioIn"}}},
        {"type": "output.set", "output": {"nodeId": "metal-a", "portId": "audioOut"}},
    ],
}
BAD_RANGE = {
    "summary": "非法共鸣频率",
    "operations": [
        {"type": "node.add", "node": {
            "id": "metal-bad", "moduleId": "anae.modal-resonator",
            "moduleVersion": "0.1.0", "layerId": "main",
            "parameters": {"frequency": 9000}}},
        {"type": "output.set", "output": {"nodeId": "metal-bad",
                                          "portId": "audioOut"}},
    ],
}
ELECTRONIC_BEEP = {
    "summary": "短促电子确认提示音",
    "operations": [
        {"type": "node.add", "node": {
            "id": "beep-sine", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
            "layerId": "main", "parameters": {"frequency": 880}}},
        {"type": "node.add", "node": {
            "id": "beep-gain", "moduleId": "anae.gain", "moduleVersion": "0.1.0",
            "layerId": "main", "parameters": {"gain": 0.4}}},
        {"type": "connection.add", "connection": {
            "id": "beep-wire", "from": {"nodeId": "beep-sine", "portId": "audioOut"},
            "to": {"nodeId": "beep-gain", "portId": "audioIn"}}},
        {"type": "output.set", "output": {"nodeId": "beep-gain",
                                          "portId": "audioOut"}},
    ],
}


def wav_frames(payload: bytes) -> int:
    if len(payload) < 44 or payload[:4] != b"RIFF":
        return 0
    return struct.unpack("<I", payload[40:44])[0] if len(payload) >= 44 else 0


class ScriptExecutionApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.fake = FakeModelServer().start()
        cls.service = LiveAgentService().start()
        cls.service.configure_profile(cls.fake.base_url, model="fake-chat")
        cls.client = cls.service.client
        # Trigger the one-time isolation capability probe with a real draft so
        # later assertions never race the first AppContainer profile creation.
        warm = cls.client.post(PROJECTS, {"graphId": "warm-exec", "seed": 1})
        session = warm.json["value"]["sessionId"]
        cls.fake.content = json.dumps(GOOD_METAL)
        started = cls.client.post(f"{PROJECTS}/{session}/agent/draft/tasks",
                                  {"instruction": "预热执行能力"})
        task_id = started.json["value"]["taskId"]
        cls.client.stream(f"{PROJECTS}/{session}/agent/draft/tasks/{task_id}/events")
        cls.capability = cls.client.get(PROJECTS + f"/{session}").json["value"]
        cls.warm_session = session

    @classmethod
    def tearDownClass(cls) -> None:
        cls.service.stop()
        cls.fake.stop()

    def setUp(self) -> None:
        self.fake.delay_seconds = 0.0
        self.fake.contents = []
        response = self.client.post(PROJECTS, {"graphId": f"exec-{self._testMethodName}",
                                               "seed": 7})
        self.assertEqual(response.status_code, 200, response.text)
        self.session = response.json["value"]["sessionId"]
        self.base_revision = response.json["value"]["revision"]["graphRevision"]

    def start_task(self, instruction: str) -> tuple[str, list]:
        started = self.client.post(f"{PROJECTS}/{self.session}/agent/draft/tasks",
                                   {"instruction": instruction,
                                    "expectedGraphRevision": self.base_revision})
        self.assertEqual(started.status_code, 200, started.text)
        self.assertTrue(started.json.get("ok"), started.text)
        task_id = started.json["value"]["taskId"]
        events = self.client.stream(
            f"{PROJECTS}/{self.session}/agent/draft/tasks/{task_id}/events")
        return task_id, events

    def graph(self) -> dict:
        return self.client.get(f"{PROJECTS}/{self.session}/graph").json["value"]["graph"]

    # -- scenario A: normal creation ------------------------------------

    def test_normal_creation_builds_in_isolation_and_previews_before_apply(self) -> None:
        self.fake.content = json.dumps(GOOD_METAL)
        _, events = self.start_task("帮我制作一声清脆的金属碰撞音效，"
                                    "具有明显的瞬态和逐渐衰减的金属共鸣。")
        types = [event["type"] for event in events]
        self.assertIn("draft.started", types)
        self.assertIn("context.prepared", types)
        self.assertIn("model.requested", types)
        self.assertIn("validation.started", types)
        self.assertIn("execution.started", types)
        self.assertIn("execution.completed", types)
        self.assertIn("draft.created", types)
        started = next(event for event in events if event["type"] == "execution.started")
        self.assertEqual(started["payload"]["mode"], "appcontainer")
        self.assertTrue(started["payload"]["isolation"]["verified"])
        completed = next(event for event in events
                         if event["type"] == "execution.completed")
        self.assertTrue(completed["payload"]["hostVerified"])
        self.assertGreaterEqual(completed["payload"]["durationMs"], 0)
        self.assertGreaterEqual(completed["payload"]["resources"]["peakMemoryBytes"], 0)
        created = next(event for event in events if event["type"] == "draft.created")
        draft = created["payload"]["draft"]
        execution = draft["execution"]
        self.assertEqual(execution["mode"], "appcontainer")
        self.assertTrue(execution["hostVerified"])
        self.assertEqual(execution["attempts"][0]["outcome"], "accepted")
        # M3-04: one planning call + one generation call.
        self.assertEqual(execution["modelCalls"], 2)
        self.assertEqual(execution["planning"]["calls"], 1)
        self.assertEqual(execution["generation"]["calls"], 1)
        self.assertEqual(execution["stopReason"], "completed")
        self.assertEqual(execution["baseGraphRevision"], self.base_revision)
        self.assertTrue(execution["codeSha256"])
        self.assertTrue(execution["graphSha256"])
        self.assertIn("frequency=1800", draft["code"])
        self.assertEqual(draft["operationCount"], len(GOOD_METAL["operations"]))
        self.assertEqual([node["id"] for node in self.graph()["nodes"]], [])

        # Listen before applying: the project must stay untouched.
        preview = self.client.request(
            "POST",
            f"{PROJECTS}/{self.session}/agent/drafts/{draft['draftId']}/preview",
            {"durationSeconds": 0.5, "sampleRate": 48000, "channels": 1})
        self.assertEqual(preview.status_code, 200, preview.text[:400])
        self.assertEqual(preview.content_type, "audio/wav")
        self.assertEqual(preview.headers.get("x-anae-draft-id"), draft["draftId"])
        self.assertGreaterEqual(len(preview.body), 44)
        self.assertGreater(wav_frames(preview.body), 0)
        self.assertGreater(len(preview.headers.get("x-anae-wav-sha256") or ""), 32)
        self.assertEqual([node["id"] for node in self.graph()["nodes"]], [])

        applied = self.client.post(
            f"{PROJECTS}/{self.session}/agent/drafts/{draft['draftId']}/apply",
            {"expectedGraphRevision": self.base_revision})
        self.assertEqual(applied.status_code, 200, applied.text)
        value = applied.json["value"]
        self.assertEqual(value["status"], "applied")
        self.assertGreater(value["revision"]["graphRevision"], self.base_revision)
        self.assertIn("hit-burst", [node["id"] for node in value["graph"]["nodes"]])
        self.assertIsNotNone(value["history"])
        undone = self.client.post(f"{PROJECTS}/{self.session}/undo", {})
        self.assertTrue(undone.json.get("ok"), undone.text)
        self.assertEqual(undone.json["value"]["graph"]["nodes"], [])

    # -- scenario B: auto repair succeeds -------------------------------

    def test_auto_repair_feeds_real_diagnostics_back_to_the_model(self) -> None:
        self.fake.contents = [json.dumps(BAD_RANGE), json.dumps(GOOD_METAL)]
        before = len(self.fake.requests)
        _, events = self.start_task("做一声金属碰撞")
        types = [event["type"] for event in events]
        self.assertIn("validation.failed", types)
        self.assertIn("repair.started", types)
        self.assertIn("draft.created", types)
        failed = next(event for event in events if event["type"] == "validation.failed")
        diagnostic = failed["payload"]["diagnostics"][0]
        self.assertEqual(diagnostic["code"], "OUT_OF_RANGE")
        self.assertEqual(diagnostic["nodeId"], "metal-bad")
        self.assertEqual(diagnostic["parameterId"], "frequency")
        self.assertEqual(diagnostic["value"], 9000)
        self.assertEqual(diagnostic["allowedRange"], {"minimum": 40, "maximum": 2000})
        self.assertEqual(diagnostic["unit"], "Hz")
        self.assertTrue(diagnostic["moduleId"])
        repair = next(event for event in events if event["type"] == "repair.started")
        self.assertEqual(repair["payload"]["nextAttempt"], 2)
        created = next(event for event in events if event["type"] == "draft.created")
        draft = created["payload"]["draft"]
        execution = draft["execution"]
        self.assertEqual(execution["repair"]["used"], 1)
        # planning 1 + generation 2 (initial + one repair).
        self.assertEqual(execution["modelCalls"], 3)
        self.assertEqual(execution["planning"]["calls"], 1)
        self.assertEqual(execution["generation"]["calls"], 2)
        self.assertEqual(len(execution["attempts"]), 2)
        self.assertEqual(execution["attempts"][0]["outcome"], "rejected")
        self.assertEqual(execution["attempts"][0]["stage"], "validation")
        self.assertEqual(execution["attempts"][1]["outcome"], "accepted")
        self.assertIn("frequency=1800", draft["code"])
        # The repair prompt really carried the previous diagnostics.
        requests = [record for record in self.fake.requests[before:]
                    if record["method"] == "POST" and record["body"]
                    and "chat/completions" in record["path"]]
        repair_prompt = json.dumps(requests[-1]["body"], ensure_ascii=False)
        self.assertIn("OUT_OF_RANGE", repair_prompt)
        self.assertIn("9000", repair_prompt)
        self.assertIn("2000", repair_prompt)
        self.assertEqual([node["id"] for node in self.graph()["nodes"]], [])

    # -- scenario C: repair budget exhausted ----------------------------

    def test_repair_budget_exhausted_stops_and_keeps_project_unchanged(self) -> None:
        self.fake.contents = [json.dumps(BAD_RANGE), json.dumps(BAD_RANGE)]
        before = len(self.fake.requests)
        _, events = self.start_task("一直使用非法共鸣频率")
        types = [event["type"] for event in events]
        self.assertNotIn("draft.created", types)
        self.assertIn("draft.failed", types)
        failed = next(event for event in events if event["type"] == "draft.failed")
        self.assertEqual(failed["payload"]["error"]["code"],
                         "DRAFT_REPAIR_BUDGET_EXHAUSTED")
        diagnostics = failed["payload"]["diagnostics"]
        self.assertTrue(diagnostics)
        self.assertEqual(diagnostics[0]["code"], "OUT_OF_RANGE")
        asks = [record for record in self.fake.requests[before:]
                if record["method"] == "POST" and record["body"]
                and "chat/completions" in record["path"]]
        self.assertEqual(len(asks), 3,
                         "one planning call + one initial call + one repair call")
        self.assertEqual([node["id"] for node in self.graph()["nodes"]], [])

    # -- scenario D: cancellation --------------------------------------

    def test_cancel_during_model_never_touches_the_project(self) -> None:
        self.fake.content = json.dumps(GOOD_METAL)
        self.fake.delay_seconds = 1.2
        try:
            started = self.client.post(
                f"{PROJECTS}/{self.session}/agent/draft/tasks",
                {"instruction": "做一声金属碰撞"})
            task_id = started.json["value"]["taskId"]
            self.client.post(
                f"{PROJECTS}/{self.session}/agent/draft/tasks/{task_id}/cancel")
            events = self.client.stream(
                f"{PROJECTS}/{self.session}/agent/draft/tasks/{task_id}/events")
        finally:
            self.fake.delay_seconds = 0.0
        self.assertTrue(any(event["type"] == "draft.cancelled" for event in events))
        self.assertFalse(any(event["type"] == "draft.created" for event in events))
        self.assertEqual([node["id"] for node in self.graph()["nodes"]], [])

    def test_stale_draft_cannot_be_previewed_or_applied(self) -> None:
        self.fake.content = json.dumps(GOOD_METAL)
        _, events = self.start_task("做一声金属碰撞")
        draft = next(event for event in events
                     if event["type"] == "draft.created")["payload"]["draft"]
        committed = self.client.post(f"{PROJECTS}/{self.session}/commands", {
            "operations": [
                {"type": "node.add", "node": {
                    "id": "user-node", "moduleId": "anae.sine",
                    "moduleVersion": "0.1.0", "layerId": "main",
                    "parameters": {}}},
                {"type": "output.set",
                 "output": {"nodeId": "user-node", "portId": "audioOut"}},
            ], "recordHistory": True})
        self.assertTrue(committed.json.get("ok"), committed.text)
        preview = self.client.request(
            "POST",
            f"{PROJECTS}/{self.session}/agent/drafts/{draft['draftId']}/preview",
            {})
        self.assertNotEqual(preview.status_code, 200)
        self.assertEqual(preview.json["error"]["code"], "REVISION_CONFLICT")
        applied = self.client.post(
            f"{PROJECTS}/{self.session}/agent/drafts/{draft['draftId']}/apply", {})
        self.assertFalse(applied.json.get("ok"))
        self.assertEqual(applied.json["error"]["code"], "REVISION_CONFLICT")
        self.assertNotIn("hit-burst", [node["id"] for node in self.graph()["nodes"]])

    # -- scenario F: non-preset requests -------------------------------

    def test_three_other_requests_build_distinct_real_drafts(self) -> None:
        wood = {
            "summary": "木质轻敲",
            "operations": [
                {"type": "node.add", "node": {"id": "wood-burst",
                 "moduleId": "anae.noise-burst", "moduleVersion": "0.1.0",
                 "layerId": "main", "parameters": {"duration": 0.02}}},
                {"type": "node.add", "node": {"id": "wood-body",
                 "moduleId": "anae.bandpass", "moduleVersion": "0.1.0",
                 "layerId": "main", "parameters": {"frequency": 1200, "q": 2}}},
                {"type": "connection.add", "connection": {"id": "wood-wire",
                 "from": {"nodeId": "wood-burst", "portId": "audioOut"},
                 "to": {"nodeId": "wood-body", "portId": "audioIn"}}},
                {"type": "output.set", "output": {"nodeId": "wood-body",
                                                  "portId": "audioOut"}},
            ]}
        water = {
            "summary": "水滴落水",
            "operations": [
                {"type": "node.add", "node": {"id": "drop-sine",
                 "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                 "layerId": "main", "parameters": {"frequency": 600}}},
                {"type": "node.add", "node": {"id": "drop-delay",
                 "moduleId": "anae.delay", "moduleVersion": "0.1.0",
                 "layerId": "main", "parameters": {"timeMs": 60, "feedback": 0.4}}},
                {"type": "connection.add", "connection": {"id": "drop-wire",
                 "from": {"nodeId": "drop-sine", "portId": "audioOut"},
                 "to": {"nodeId": "drop-delay", "portId": "audioIn"}}},
                {"type": "output.set", "output": {"nodeId": "drop-delay",
                                                  "portId": "audioOut"}},
            ]}
        seen: set[tuple[str, ...]] = set()
        for instruction, payload, needle in (
                ("木质物体轻敲一下", wood, "frequency=1200"),
                ("一滴水落入水中", water, "frequency=600"),
                ("短促的电子确认提示音", ELECTRONIC_BEEP, "frequency=880")):
            self.fake.content = json.dumps(payload)
            _, events = self.start_task(instruction)
            draft = next(event for event in events
                         if event["type"] == "draft.created")["payload"]["draft"]
            self.assertIn(needle, draft["code"])
            self.assertTrue(draft["execution"]["hostVerified"])
            seen.add(tuple(sorted(node["id"] for node in draft["diff"]["addedNodes"])))
        self.assertEqual(len(seen), 3, "each request must build its own graph")
        self.assertEqual([node["id"] for node in self.graph()["nodes"]], [])


if __name__ == "__main__":
    unittest.main()
