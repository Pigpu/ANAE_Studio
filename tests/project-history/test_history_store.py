"""Tests for the project-side creative history store (M3-02b)."""

from __future__ import annotations

import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path

from anae_agent import history


def sample_bundle(project_path: str, graph_id: str = "g-1",
                  conversation_id: str = "conv-1") -> dict:
    return {
        "format": history.FORMAT,
        "version": history.VERSION,
        "project": {
            "key": history.project_key(project_path),
            "path": history.canonical_project_path(project_path),
            "fileName": Path(project_path).name,
            "graphId": graph_id,
            "createdAt": "2026-12-13T00:00:00Z",
        },
        "savedAt": "2026-12-13T00:00:00Z",
        "conversations": [{
            "id": conversation_id,
            "title": "金属碰撞",
            "createdAt": "2026-12-13T00:00:00Z",
            "updatedAt": "2026-12-13T00:00:10Z",
            "messages": [
                {"id": "msg-1", "role": "user", "text": "做一声金属碰撞",
                 "createdAt": "2026-12-13T00:00:00Z", "status": "completed",
                 "attachments": []},
                {"id": "msg-2", "role": "assistant", "text": "草稿已生成",
                 "createdAt": "2026-12-13T00:00:10Z", "status": "completed",
                 "runId": "run-1", "model": "mock", "provider": "mock",
                 "usage": {"inputTokens": 10, "outputTokens": 20, "totalTokens": 30},
                 "attachments": []},
            ],
        }],
        "runs": [{
            "runId": "run-1", "conversationId": conversation_id,
            "status": "completed", "providerId": "mock", "model": "mock",
            "startedAt": "2026-12-13T00:00:00Z",
            "finishedAt": "2026-12-13T00:00:10Z",
            "latencyMs": 10_000, "firstTokenMs": 12,
            "usage": {"inputTokens": 10, "outputTokens": 20, "totalTokens": 30},
        }],
        "drafts": [{
            "draftId": "draft-1", "conversationId": conversation_id,
            "baseGraphRevision": 3, "status": "created",
            "createdAt": "2026-12-13T00:00:10Z", "summary": "金属碰撞",
            "operationCount": 2, "code": "project = anae.open()\n",
            "diagnostics": [],
        }],
        "checkpoints": [],
    }


class HistoryStoreTest(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(tempfile.mkdtemp(prefix="anae-history-"))
        self.project = self.root / "metal.soundgraph"
        self.project.write_text("{}", encoding="utf-8")

    def tearDown(self) -> None:
        shutil.rmtree(self.root, ignore_errors=True)

    def test_key_is_per_project_in_the_same_directory(self) -> None:
        other = self.root / "wood.soundgraph"
        other.write_text("{}", encoding="utf-8")
        self.assertNotEqual(history.project_key(self.project), history.project_key(other))
        self.assertNotEqual(history.history_directory(self.project),
                            history.history_directory(other))

    def test_writes_under_dot_anae_and_round_trips(self) -> None:
        written = history.write_history(str(self.project), "g-1",
                                        sample_bundle(str(self.project)))
        bundle, status = history.load_history(str(self.project), "g-1")
        self.assertEqual(status["state"], "ok")
        self.assertEqual(bundle["conversations"][0]["id"], "conv-1")
        self.assertEqual(bundle["runs"][0]["runId"], "run-1")
        self.assertEqual(bundle["drafts"][0]["draftId"], "draft-1")
        target = Path(written["path"])
        self.assertIn(".anae", target.parts)
        self.assertIn("history", target.parts)
        self.assertTrue(target.is_file())
        # The project file is untouched.
        self.assertEqual(self.project.read_text(encoding="utf-8"), "{}")

    def test_missing_history_is_empty_not_an_error(self) -> None:
        bundle, status = history.load_history(str(self.project), "g-1")
        self.assertEqual(status["state"], "missing")
        self.assertEqual(bundle["conversations"], [])

    def test_corrupt_history_is_reported_and_keeps_its_file(self) -> None:
        target = history.history_file(str(self.project))
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text("{not json", encoding="utf-8")
        bundle, status = history.load_history(str(self.project), "g-1")
        self.assertEqual(status["state"], "invalid")
        self.assertEqual(bundle["conversations"], [])
        self.assertEqual(target.read_text(encoding="utf-8"), "{not json")

    def test_moved_copy_never_reads_the_source_history(self) -> None:
        history.write_history(str(self.project), "g-1", sample_bundle(str(self.project)))
        moved = self.root / "moved.soundgraph"
        shutil.copyfile(self.project, moved)
        bundle, status = history.load_history(str(moved), "g-1")
        self.assertEqual(status["state"], "missing")
        self.assertEqual(bundle["conversations"], [])

    def test_binding_rejects_a_bundle_for_another_project(self) -> None:
        forged = sample_bundle(str(self.project))
        forged["project"]["key"] = "ph-0000000000000000"
        forged["project"]["path"] = "C:/elsewhere/other.soundgraph"
        with self.assertRaises(history.HistoryError) as caught:
            history.write_history(str(self.project), "g-1", forged)
        self.assertEqual(caught.exception.code, "HISTORY_MISMATCH")

    def test_sensitive_and_unknown_fields_are_rejected(self) -> None:
        for mutate in (
            lambda b: b["conversations"][0]["messages"][1].update({"reasoning": "hidden"}),
            lambda b: b["conversations"][0]["messages"][1].update({"apiKey": "sk-x"}),
            lambda b: b["conversations"][0]["messages"][1].update({"headers": {}}),
            lambda b: b.update({"extra": True}),
        ):
            bundle = sample_bundle(str(self.project))
            mutate(bundle)
            with self.assertRaises(history.HistoryError):
                history.write_history(str(self.project), "g-1", bundle)

    def test_unknown_version_and_graph_mismatch_are_rejected(self) -> None:
        wrong_version = sample_bundle(str(self.project))
        wrong_version["version"] = 99
        with self.assertRaises(history.HistoryError) as caught:
            history.write_history(str(self.project), "g-1", wrong_version)
        self.assertEqual(caught.exception.code, "HISTORY_UNSUPPORTED_VERSION")

        with self.assertRaises(history.HistoryError) as caught:
            history.write_history(str(self.project), "other-graph",
                                  sample_bundle(str(self.project)))
        self.assertEqual(caught.exception.code, "HISTORY_MISMATCH")

    def test_limits_are_enforced(self) -> None:
        bundle = sample_bundle(str(self.project))
        bundle["conversations"][0]["messages"][0]["text"] = "x" * (history.MAX_MESSAGE_CHARS + 1)
        with self.assertRaises(history.HistoryError):
            history.write_history(str(self.project), "g-1", bundle)

        bundle = sample_bundle(str(self.project))
        bundle["drafts"][0]["operationCount"] = 129
        with self.assertRaises(history.HistoryError):
            history.write_history(str(self.project), "g-1", bundle)

    def test_clear_only_affects_the_current_project(self) -> None:
        other = self.root / "wood.soundgraph"
        other.write_text("{}", encoding="utf-8")
        history.write_history(str(self.project), "g-1", sample_bundle(str(self.project)))
        history.write_history(str(other), "g-2", sample_bundle(str(other), graph_id="g-2",
                                                              conversation_id="conv-2"))
        cleared = history.clear_history(str(self.project))
        self.assertTrue(cleared["removed"])
        self.assertEqual(history.load_history(str(self.project), "g-1")[1]["state"], "missing")
        self.assertEqual(history.load_history(str(other), "g-2")[1]["state"], "ok")

    def test_save_as_copies_and_then_independent(self) -> None:
        history.write_history(str(self.project), "g-1", sample_bundle(str(self.project)))
        copy = self.root / "metal-copy.soundgraph"
        copy.write_text("{}", encoding="utf-8")
        copied = history.copy_history(str(self.project), str(copy), "g-2")
        self.assertTrue(copied["copied"])
        bundle, status = history.load_history(str(copy), "g-2")
        self.assertEqual(status["state"], "ok")
        self.assertEqual(bundle["conversations"][0]["id"], "conv-1")
        # Later edits on the copy leave the source untouched.
        updated = sample_bundle(str(copy), graph_id="g-2", conversation_id="conv-copy")
        history.write_history(str(copy), "g-2", updated)
        source, _ = history.load_history(str(self.project), "g-1")
        self.assertEqual(source["conversations"][0]["id"], "conv-1")
        # Clearing the copy keeps the source.
        history.clear_history(str(copy))
        self.assertEqual(history.load_history(str(self.project), "g-1")[1]["state"], "ok")

    def test_write_failure_keeps_previous_bundle(self) -> None:
        history.write_history(str(self.project), "g-1", sample_bundle(str(self.project)))
        original = history.history_file(str(self.project)).read_text(encoding="utf-8")

        def broken(*_args, **_kwargs):
            raise OSError("disk full")

        saved = history._atomic_write
        history._atomic_write = broken
        try:
            with self.assertRaises(history.HistoryError) as caught:
                history.write_history(str(self.project), "g-1",
                                      sample_bundle(str(self.project)))
            self.assertEqual(caught.exception.code, "HISTORY_WRITE_FAILED")
        finally:
            history._atomic_write = saved
        self.assertEqual(history.history_file(str(self.project)).read_text(encoding="utf-8"),
                         original)

    def test_unavailable_directory_is_reported(self) -> None:
        missing = self.root / "gone" / "project.soundgraph"
        with self.assertRaises(history.HistoryError) as caught:
            history.write_history(str(missing), "g-1", sample_bundle(str(missing)))
        self.assertEqual(caught.exception.code, "HISTORY_UNAVAILABLE")


if __name__ == "__main__":
    unittest.main()
