"""M3-02b/02c service integration: history persistence and SDK drafts."""

from __future__ import annotations

import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "tests" / "agent-provider"))
from support import FakeModelServer, LiveAgentService  # noqa: E402

AGENT_BASE = "/api/anae/v1/agent"
PROJECTS = "/api/anae/v1/projects"
DRAFT_ENVELOPE = {
    "summary": "一声清脆的金属碰撞：高频正弦瞬态加短促衰减",
    "operations": [
        {"type": "node.add", "node": {
            "id": "metal-1", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
            "layerId": "main", "parameters": {"frequency": 3200}}},
        {"type": "output.set", "output": {"nodeId": "metal-1", "portId": "audioOut"}},
    ],
}


def bundle(project_path: str, graph_id: str, conversation_id: str = "conv-saved") -> dict:
    return {
        "format": "anae-project-history",
        "version": 1,
        # Binding is server-authoritative; leave key/path out so the request
        # does not claim another project.
        "project": {"graphId": graph_id},
        "conversations": [{
            "id": conversation_id,
            "title": "金属碰撞",
            "messages": [
                {"id": "msg-a", "role": "user", "text": "做一声金属碰撞", "status": "completed"},
                {"id": "msg-b", "role": "assistant", "text": "草稿已生成",
                 "status": "completed", "runId": "run-a"},
            ],
        }],
        "runs": [{"runId": "run-a", "conversationId": conversation_id,
                  "status": "completed", "providerId": "fake", "model": "fake-chat"}],
        "drafts": [],
        "checkpoints": [],
    }


class ProjectHistoryApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.fake = FakeModelServer().start()
        cls.service = LiveAgentService().start()
        cls.service.configure_profile(cls.fake.base_url, model="fake-chat")
        cls.client = cls.service.client

    @classmethod
    def tearDownClass(cls) -> None:
        cls.service.stop()
        cls.fake.stop()

    def setUp(self) -> None:
        self.fake.scenario = "ok"
        self.fake.content = json.dumps(DRAFT_ENVELOPE)
        self.work = Path(tempfile.mkdtemp(prefix="anae-history-api-"))
        self.addCleanup(shutil.rmtree, self.work, True)

    # -- helpers -------------------------------------------------------

    def new_project(self, graph_id: str = "history-a") -> tuple[str, dict]:
        response = self.client.post(f"{PROJECTS}", {"graphId": graph_id, "seed": 42})
        self.assertEqual(response.status_code, 200, response.text)
        value = response.json["value"]
        return value["sessionId"], value["revision"]

    def save(self, session_id: str, name: str) -> dict:
        response = self.client.post(f"{PROJECTS}/{session_id}/save", {"path": name})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(response.json.get("ok"), response.text)
        return response.json["value"]

    def history(self, session_id: str) -> dict:
        response = self.client.get(f"{PROJECTS}/{session_id}/project-history")
        self.assertEqual(response.status_code, 200, response.text)
        return response.json["value"]

    def put_history(self, session_id: str, body: dict):
        return self.client.request("PUT", f"{PROJECTS}/{session_id}/project-history",
                                   {"bundle": body})

    def open_project(self, name: str) -> str:
        response = self.client.post(f"{PROJECTS}/open", {"path": name})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json["value"]["sessionId"]

    def close(self, session_id: str) -> None:
        self.client.post(f"{PROJECTS}/{session_id}/close", {})

    def commit_node(self, session_id: str, node_id: str = "extra-1") -> dict:
        response = self.client.post(f"{PROJECTS}/{session_id}/commands", {
            "operations": [
                {"type": "node.add", "node": {
                    "id": node_id, "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                    "layerId": "main", "parameters": {}}},
                {"type": "output.set",
                 "output": {"nodeId": node_id, "portId": "audioOut"}},
            ],
            "recordHistory": True,
        })
        self.assertTrue(response.json.get("ok"), response.text)
        return response.json

    # -- 02b -----------------------------------------------------------

    def test_history_round_trip_after_reopen(self) -> None:
        session, revision = self.new_project("history-a")
        self.save(session, "history-a.soundgraph")
        payload = bundle("history-a.soundgraph", "history-a")
        saved = self.put_history(session, payload)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertTrue(saved.json.get("ok"), saved.text)
        restored = self.history(session)
        self.assertEqual(restored["status"]["state"], "ok")
        self.assertEqual(restored["bundle"]["conversations"][0]["id"], "conv-saved")
        self.assertEqual(restored["bundle"]["runs"][0]["runId"], "run-a")
        self.close(session)
        reopened = self.open_project("history-a.soundgraph")
        again = self.history(reopened)
        self.assertEqual(again["status"]["state"], "ok")
        self.assertEqual(again["bundle"]["project"]["graphId"], "history-a")
        self.close(reopened)

    def test_unsaved_project_has_no_history_and_refuses_history_write(self) -> None:
        session, _ = self.new_project("history-unsaved")
        value = self.history(session)
        self.assertEqual(value["status"]["state"], "unsaved")
        self.assertEqual(value["bundle"]["conversations"], [])
        refused = self.put_history(session, bundle("x", "history-unsaved"))
        self.assertFalse(refused.json.get("ok"))
        self.assertEqual(refused.json["error"]["code"], "HISTORY_UNSAVED")

    def test_corrupt_or_mismatched_history_does_not_block_the_project(self) -> None:
        session, _ = self.new_project("history-b")
        saved = self.save(session, "history-b.soundgraph")
        self.put_history(session, bundle("history-b.soundgraph", "history-b"))
        history_file = Path(saved["path"]).parent / ".anae" / "history"
        files = list(history_file.rglob("*.json"))
        self.assertEqual(len(files), 1)
        files[0].write_text("{broken", encoding="utf-8")
        value = self.history(session)
        self.assertEqual(value["status"]["state"], "invalid")
        self.assertEqual(value["bundle"]["conversations"], [])
        graph = self.client.get(f"{PROJECTS}/{session}/graph")
        self.assertEqual(graph.status_code, 200, graph.text)
        # A different project's history copied to this path is ignored.
        other, _ = self.new_project("history-c")
        other_saved = self.save(other, "history-c.soundgraph")
        self.put_history(other, bundle("history-c.soundgraph", "history-c"))
        other_files = list((Path(other_saved["path"]).parent / ".anae" / "history").rglob("*.json"))
        files[0].write_bytes(other_files[0].read_bytes())
        value = self.history(session)
        self.assertIn(value["status"]["state"], ("mismatch", "invalid"))
        self.assertEqual(value["bundle"]["conversations"], [])
        self.close(other)

    def test_save_as_copies_history_and_then_independent(self) -> None:
        session, _ = self.new_project("history-d")
        self.save(session, "history-d.soundgraph")
        self.put_history(session, bundle("history-d.soundgraph", "history-d"))
        copied = self.save(session, "history-d-copy.soundgraph")
        self.assertTrue(copied.get("historyCopied"), copied)
        value = self.history(session)
        self.assertEqual(value["status"]["state"], "ok")
        self.assertEqual(value["bundle"]["project"]["graphId"], "history-d")
        # Clearing the copy's history must not touch the source file on disk.
        cleared = self.client.delete(f"{PROJECTS}/{session}/project-history")
        self.assertTrue(cleared.json["value"]["removed"])
        self.assertEqual(self.history(session)["status"]["state"], "missing")
        source = Path(self.service.sessions_dir) / "history-d.soundgraph"
        self.assertTrue(source.is_file())
        self.close(session)
        # The original still has its history when reopened.
        original = self.open_project("history-d.soundgraph")
        self.assertEqual(self.history(original)["status"]["state"], "ok")
        self.close(original)

    def test_sensitive_fields_are_rejected_by_the_service(self) -> None:
        session, _ = self.new_project("history-e")
        self.save(session, "history-e.soundgraph")
        payload = bundle("history-e.soundgraph", "history-e")
        payload["conversations"][0]["messages"][1]["reasoning"] = "hidden chain"
        refused = self.put_history(session, payload)
        self.assertFalse(refused.json.get("ok"))
        self.assertEqual(refused.json["error"]["code"], "HISTORY_INVALID")
        self.assertEqual(self.history(session)["status"]["state"], "missing")

    def test_imported_conversation_is_readable(self) -> None:
        response = self.client.post(f"{AGENT_BASE}/conversations/import", {
            "id": "conv-imported", "title": "旧对话",
            "messages": [
                {"id": "m1", "role": "user", "text": "旧问题"},
                {"id": "m2", "role": "assistant", "text": "旧回答", "status": "completed"},
            ],
        })
        self.assertEqual(response.status_code, 200, response.text)
        conversation_id = response.json["value"]["id"]
        fetched = self.client.get(f"{AGENT_BASE}/conversations/{conversation_id}")
        self.assertEqual(fetched.json["value"]["messages"][1]["text"], "旧回答")

    # -- 02c -----------------------------------------------------------

    def test_draft_apply_undo_and_stale_rejection(self) -> None:
        session, revision = self.new_project("history-f")
        base = revision["graphRevision"]
        created = self.client.post(f"{PROJECTS}/{session}/agent/draft", {
            "instruction": "帮我制作一声清脆的金属碰撞音效",
            "expectedGraphRevision": base,
        })
        self.assertEqual(created.status_code, 200, created.text)
        body = created.json
        self.assertTrue(body.get("ok"), created.text)
        draft = body["value"]["draft"]
        self.assertEqual(len(draft["operations"]), 2)
        self.assertIn("frequency=3200", draft["code"])
        self.assertEqual(draft["diff"]["addedNodes"][0]["id"], "metal-1")
        self.assertEqual(body["value"]["events"][0]["type"], "agent.started")
        self.assertEqual(body["value"]["events"][-1]["type"], "draft.created")
        self.assertTrue(body["value"]["conversation"]["messages"])

        applied = self.client.post(
            f"{PROJECTS}/{session}/agent/drafts/{draft['draftId']}/apply",
            {"expectedGraphRevision": base})
        self.assertEqual(applied.status_code, 200, applied.text)
        self.assertTrue(applied.json.get("ok"), applied.text)
        applied_revision = applied.json["value"]["revision"]["graphRevision"]
        self.assertGreater(applied_revision, base)
        ids = [node["id"] for node in applied.json["value"]["graph"]["nodes"]]
        self.assertIn("metal-1", ids)

        undone = self.client.post(f"{PROJECTS}/{session}/undo", {})
        self.assertTrue(undone.json.get("ok"), undone.text)
        # Undo advances revisions monotonically; the graph returns to the base.
        self.assertEqual(undone.json["value"]["graph"]["nodes"], [])
        base = undone.json["value"]["revision"]["graphRevision"]

        # A draft bound to the old revision cannot overwrite a newer project.
        stale = self.client.post(f"{PROJECTS}/{session}/agent/draft", {
            "instruction": "再来一声", "expectedGraphRevision": base})
        stale_id = stale.json["value"]["draft"]["draftId"]
        self.commit_node(session)
        rejected = self.client.post(
            f"{PROJECTS}/{session}/agent/drafts/{stale_id}/apply", {})
        self.assertFalse(rejected.json.get("ok"))
        self.assertEqual(rejected.json["error"]["code"], "REVISION_CONFLICT")
        graph = self.client.get(f"{PROJECTS}/{session}/graph").json["value"]["graph"]
        self.assertNotIn("metal-1", [node["id"] for node in graph["nodes"]])

    def test_bad_model_output_never_touches_the_project(self) -> None:
        session, revision = self.new_project("history-g")
        before = self.client.get(f"{PROJECTS}/{session}/graph").json["value"]
        self.fake.content = "这一句不是 JSON"
        refused = self.client.post(f"{PROJECTS}/{session}/agent/draft", {
            "instruction": "做一声碰撞"})
        self.assertIn(refused.status_code, (200, 422), refused.text)
        self.assertFalse(refused.json.get("ok"))
        self.assertEqual(refused.json["error"]["code"], "DRAFT_INVALID")
        after = self.client.get(f"{PROJECTS}/{session}/graph").json["value"]
        self.assertEqual(before["graph"], after["graph"])
        self.assertEqual(before["revision"]["graphRevision"],
                         after["revision"]["graphRevision"])

    def test_draft_discard_marks_it_not_pending(self) -> None:
        session, revision = self.new_project("history-h")
        created = self.client.post(f"{PROJECTS}/{session}/agent/draft", {
            "instruction": "金属碰撞", "expectedGraphRevision": revision["graphRevision"]})
        draft_id = created.json["value"]["draft"]["draftId"]
        discarded = self.client.delete(
            f"{PROJECTS}/{session}/agent/drafts/{draft_id}")
        self.assertEqual(discarded.json["value"]["status"], "discarded")
        applied = self.client.post(
            f"{PROJECTS}/{session}/agent/drafts/{draft_id}/apply", {})
        self.assertEqual(applied.json["error"]["code"], "DRAFT_NOT_PENDING")


if __name__ == "__main__":
    unittest.main()
