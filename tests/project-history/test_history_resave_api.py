"""M3-02g / I-013: same-path edit+save relinks the history file fingerprint.

The project file is authoritative. A trusted Studio save changes its SHA, so the
history binding (which stores the old SHA) must be relinked by the very next
history write using the SAME version the client had loaded. Tests cover repeated
edits, a failed history write with retry, and an external file replacement that
must stay isolated (distrusted until an explicit clear).
"""

from __future__ import annotations

import json
import os
import shutil
import stat
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "tests" / "agent-provider"))
from support import LiveAgentService  # noqa: E402

sys.path.insert(0, str(REPO_ROOT / "services" / "anae-api"))
from anae_agent import history  # noqa: E402

PROJECTS = "/api/anae/v1/projects"


def bundle_for(path: str, graph_id: str, conversation_id: str) -> dict:
    return {
        "format": "anae-project-history",
        "version": 1,
        "project": {"graphId": graph_id},
        "conversations": [{
            "id": conversation_id,
            "title": conversation_id,
            "messages": [
                {"id": "m1", "role": "user", "text": "做一声金属碰撞",
                 "status": "completed"},
                {"id": "m2", "role": "assistant", "text": "草稿已生成",
                 "status": "completed", "runId": "run-1"},
            ],
        }],
        "runs": [],
        "drafts": [],
        "checkpoints": [],
    }


class HistoryResaveApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.service = LiveAgentService().start()
        cls.client = cls.service.client

    @classmethod
    def tearDownClass(cls) -> None:
        cls.service.stop()

    def setUp(self) -> None:
        self.work = Path(tempfile.mkdtemp(prefix="anae-resave-api-"))
        self.addCleanup(shutil.rmtree, self.work, True)

    # -- helpers -------------------------------------------------------

    def new_saved_project(self, graph_id: str) -> tuple[str, str]:
        created = self.client.post(PROJECTS, {"graphId": graph_id, "seed": 42})
        self.assertEqual(created.status_code, 200, created.text)
        session = created.json["value"]["sessionId"]
        saved = self.client.post(f"{PROJECTS}/{session}/save",
                                 {"path": f"{graph_id}.soundgraph"})
        self.assertEqual(saved.status_code, 200, saved.text)
        return session, saved.json["value"]["path"]

    def put_initial(self, session: str, path: str, graph_id: str) -> dict:
        response = self.client.request(
            "PUT", f"{PROJECTS}/{session}/project-history",
            {"bundle": bundle_for(path, graph_id, f"conv-{graph_id}"),
             "expectedVersionId": None})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json["value"]

    def snapshot(self, session: str) -> dict:
        response = self.client.get(f"{PROJECTS}/{session}/project-history")
        self.assertEqual(response.status_code, 200, response.text)
        return response.json["value"]

    def edit_add_node(self, session: str, node_id: str) -> None:
        response = self.client.post(f"{PROJECTS}/{session}/commands", {
            "operations": [
                {"type": "node.add", "node": {
                    "id": node_id, "moduleId": "anae.sine",
                    "moduleVersion": "0.1.0", "layerId": "main",
                    "parameters": {"frequency": 330}}},
            ],
            "recordHistory": True,
        })
        self.assertTrue(response.json.get("ok"), response.text)

    def save(self, session: str, path: str) -> dict:
        response = self.client.post(f"{PROJECTS}/{session}/save", {"path": path})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(response.json.get("ok"), response.text)
        return response.json["value"]

    def close(self, session: str) -> None:
        self.client.post(f"{PROJECTS}/{session}/close", {})

    # -- 1. edit + same-path save + relink -----------------------------

    def test_edit_and_same_path_save_relinks_history_instead_of_losing_it(self) -> None:
        session, path = self.new_saved_project("resave-edit")
        initial = self.put_initial(session, path, "resave-edit")
        self.edit_add_node(session, "extra-edit")
        # In-memory edit does not touch the file yet: history is still readable.
        before = self.snapshot(session)
        self.assertEqual(before["status"]["state"], "ok")

        saved = self.save(session, path)
        info = saved["history"]
        self.assertEqual(info["state"], "ok", info)
        self.assertTrue(info["previousFileShaMatched"], info)
        self.assertTrue(info["needsRelink"], info)
        self.assertEqual(info["versionId"], initial["versionId"],
                         "a trusted save must keep the history CAS version")
        self.assertEqual(self.snapshot(session)["status"]["state"], "mismatch")

        # The client writes its bundle with the local base version; the write
        # relinks the new project file SHA and keeps the conversation.
        written = self.client.request(
            "PUT", f"{PROJECTS}/{session}/project-history",
            {"bundle": bundle_for(path, "resave-edit", "conv-resave-edit"),
             "expectedVersionId": info["versionId"]})
        self.assertEqual(written.status_code, 200, written.text)
        after = self.snapshot(session)
        self.assertEqual(after["status"]["state"], "ok")
        self.assertEqual(len(after["bundle"]["conversations"]), 1)
        self.assertEqual(len(after["bundle"]["conversations"][0]["messages"]), 2)

        # Close and reopen: graph edit and creative history both survive.
        self.close(session)
        reopened = self.client.post(f"{PROJECTS}/open", {"path": path})
        self.assertEqual(reopened.status_code, 200, reopened.text)
        new_session = reopened.json["value"]["sessionId"]
        graph = self.client.get(f"{PROJECTS}/{new_session}/graph").json["value"]["graph"]
        self.assertIn("extra-edit", [node["id"] for node in graph["nodes"]])
        restored = self.snapshot(new_session)
        self.assertEqual(restored["status"]["state"], "ok")
        self.assertEqual(restored["bundle"]["conversations"][0]["id"],
                         "conv-resave-edit")
        self.close(new_session)

    # -- 2. repeated edits and saves -----------------------------------

    def test_repeated_edits_and_saves_keep_relinking(self) -> None:
        session, path = self.new_saved_project("resave-repeat")
        version = self.put_initial(session, path, "resave-repeat")["versionId"]
        for index in range(3):
            self.edit_add_node(session, f"extra-{index}")
            saved = self.save(session, path)
            info = saved["history"]
            self.assertTrue(info["previousFileShaMatched"], (index, info))
            self.assertTrue(info["needsRelink"], (index, info))
            self.assertEqual(info["versionId"], version,
                             "history version only moves when Studio writes it")
            written = self.client.request(
                "PUT", f"{PROJECTS}/{session}/project-history",
                {"bundle": bundle_for(path, "resave-repeat", f"conv-repeat-{index}"),
                 "expectedVersionId": version})
            self.assertEqual(written.status_code, 200, (index, written.text))
            version = written.json["value"]["versionId"]
            after = self.snapshot(session)
            self.assertEqual(after["status"]["state"], "ok")
            self.assertEqual(after["bundle"]["conversations"][0]["id"],
                             f"conv-repeat-{index}")
        graph = self.client.get(f"{PROJECTS}/{session}/graph").json["value"]["graph"]
        for index in range(3):
            self.assertIn(f"extra-{index}", [node["id"] for node in graph["nodes"]])
        self.close(session)

    # -- 3. history write failure + valid retry ------------------------

    def test_failed_history_write_can_be_retried_with_the_same_version(self) -> None:
        session, path = self.new_saved_project("resave-retry")
        initial = self.put_initial(session, path, "resave-retry")
        self.edit_add_node(session, "extra-retry")
        info = self.save(session, path)["history"]
        history_file = history.history_file(path)
        self.assertTrue(history_file.is_file())
        original_mode = history_file.stat().st_mode
        os.chmod(history_file, stat.S_IREAD)
        try:
            failed = self.client.request(
                "PUT", f"{PROJECTS}/{session}/project-history",
                {"bundle": bundle_for(path, "resave-retry", "conv-retry-failed"),
                 "expectedVersionId": initial["versionId"]})
        finally:
            os.chmod(history_file, original_mode)
        self.assertEqual(failed.status_code, 503, failed.text)
        self.assertEqual(failed.json["error"]["code"], "HISTORY_WRITE_FAILED")
        # The version is unchanged because the write failed.
        retried = self.client.request(
            "PUT", f"{PROJECTS}/{session}/project-history",
            {"bundle": bundle_for(path, "resave-retry", "conv-retry-ok"),
             "expectedVersionId": initial["versionId"]})
        self.assertEqual(retried.status_code, 200, retried.text)
        after = self.snapshot(session)
        self.assertEqual(after["status"]["state"], "ok")
        self.assertEqual(after["bundle"]["conversations"][0]["id"], "conv-retry-ok")
        self.close(session)

    # -- 4. external replacement stays isolated ------------------------

    def test_external_file_replacement_is_not_adopted_and_requires_clear(self) -> None:
        session, path = self.new_saved_project("resave-external")
        self.put_initial(session, path, "resave-external")
        # A second project's file replaces the open project file behind Studio's back.
        other_session, other_path = self.new_saved_project("resave-other")
        self.close(other_session)
        shutil.copyfile(other_path, path)
        self.assertEqual(self.snapshot(session)["status"]["state"], "mismatch")
        # The session content also changed, so saving it cannot restore the
        # binding: this must stay isolated and require an explicit clear.
        self.edit_add_node(session, "extra-external")
        saved = self.save(session, path)
        info = saved["history"]
        self.assertEqual(info["state"], "mismatch", info)
        self.assertFalse(info["previousFileShaMatched"], info)
        self.assertEqual(self.snapshot(session)["status"]["state"], "mismatch")
        refused = self.client.request(
            "PUT", f"{PROJECTS}/{session}/project-history",
            {"bundle": bundle_for(path, "resave-external", "conv-external"),
             "expectedVersionId": None})
        self.assertEqual(refused.status_code, 409, refused.text)
        self.assertEqual(refused.json["error"]["code"], "HISTORY_MISMATCH")
        # Explicit clear is the user-confirmed recovery; a new history may then
        # be bound to the current project file.
        cleared = self.client.delete(f"{PROJECTS}/{session}/project-history")
        self.assertEqual(cleared.status_code, 200, cleared.text)
        recreated = self.client.request(
            "PUT", f"{PROJECTS}/{session}/project-history",
            {"bundle": bundle_for(path, "resave-external", "conv-after-clear"),
             "expectedVersionId": None})
        self.assertEqual(recreated.status_code, 200, recreated.text)
        after = self.snapshot(session)
        self.assertEqual(after["status"]["state"], "ok")
        self.assertEqual(after["bundle"]["conversations"][0]["id"],
                         "conv-after-clear")
        self.close(session)

    def test_external_replacement_then_identical_save_restores_binding(self) -> None:
        session, path = self.new_saved_project("resave-restore")
        initial = self.put_initial(session, path, "resave-restore")
        other_session, other_path = self.new_saved_project("resave-restore-other")
        self.close(other_session)
        shutil.copyfile(other_path, path)
        self.assertEqual(self.snapshot(session)["status"]["state"], "mismatch")
        # Saving the unchanged session restores byte-identical project content,
        # so the stored history SHA matches again and the binding is valid.
        saved = self.save(session, path)
        info = saved["history"]
        self.assertEqual(info["state"], "ok", info)
        self.assertTrue(info["previousFileShaMatched"], info)
        self.assertFalse(info["needsRelink"], info)
        self.assertEqual(info["versionId"], initial["versionId"])
        self.assertEqual(self.snapshot(session)["status"]["state"], "ok")
        # A subsequent edit+save relinks normally and keeps the conversation.
        self.edit_add_node(session, "extra-restore")
        info2 = self.save(session, path)["history"]
        self.assertTrue(info2["needsRelink"], info2)
        written = self.client.request(
            "PUT", f"{PROJECTS}/{session}/project-history",
            {"bundle": bundle_for(path, "resave-restore", "conv-restore"),
             "expectedVersionId": info2["versionId"]})
        self.assertEqual(written.status_code, 200, written.text)
        self.assertEqual(self.snapshot(session)["status"]["state"], "ok")
        self.close(session)

    # -- 5. first save keeps a clean, non-relink history ---------------

    def test_first_save_creates_history_without_relink(self) -> None:
        created = self.client.post(PROJECTS, {"graphId": "resave-first", "seed": 1})
        session = created.json["value"]["sessionId"]
        saved = self.client.post(f"{PROJECTS}/{session}/save",
                                 {"path": "resave-first.soundgraph"})
        self.assertEqual(saved.status_code, 200, saved.text)
        info = saved.json["value"]["history"]
        self.assertEqual(info["state"], "missing")
        self.assertFalse(info["needsRelink"])
        written = self.client.request(
            "PUT", f"{PROJECTS}/{session}/project-history",
            {"bundle": bundle_for(saved.json["value"]["path"], "resave-first",
                                  "conv-first"),
             "expectedVersionId": None})
        self.assertEqual(written.status_code, 200, written.text)
        self.assertEqual(self.snapshot(session)["status"]["state"], "ok")
        self.close(session)


if __name__ == "__main__":
    unittest.main()
