"""M3-02 second round: persisted write versions and save-as history sync.

The old CAS used ``savedAt`` (second precision). Three writes inside one second
could therefore all compare equal and the last request (``stale``) overwrote the
newer history. These tests pin the clock, replay that exact sequence, and cover
concurrency, restart, clear-then-late-write and the save-as target version over
real HTTP.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "tests" / "agent-provider"))
sys.path.insert(0, str(REPO_ROOT / "services" / "anae-api"))
from support import FakeModelServer, LiveAgentService  # noqa: E402

from anae_agent import history  # noqa: E402

AGENT_BASE = "/api/anae/v1/agent"
PROJECTS = "/api/anae/v1/projects"


def simple_bundle(project_path: str, graph_id: str = "g-1",
                  conversation_id: str = "conv-initial") -> dict:
    return {
        "format": history.FORMAT,
        "version": history.VERSION,
        "project": {"graphId": graph_id},
        "conversations": [{
            "id": conversation_id,
            "title": conversation_id,
            "messages": [
                {"id": f"msg-{conversation_id}", "role": "user",
                 "text": conversation_id, "status": "completed"},
            ],
        }],
        "runs": [],
        "drafts": [],
        "checkpoints": [],
    }


class FixedClock:
    def __init__(self, moment: datetime) -> None:
        self.moment = moment

    def __call__(self) -> datetime:
        return self.moment


def frozen() -> FixedClock:
    return FixedClock(datetime(2026, 12, 14, 3, 4, 5, 0, tzinfo=timezone.utc))


class PersistedVersionTest(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(tempfile.mkdtemp(prefix="anae-history-version-"))
        self.project = self.root / "metal.soundgraph"
        self.project.write_text("{}", encoding="utf-8")

    def tearDown(self) -> None:
        shutil.rmtree(self.root, ignore_errors=True)

    def write(self, conversation_id: str, **kwargs):
        return history.write_history(
            str(self.project), "g-1",
            simple_bundle(str(self.project), conversation_id=conversation_id),
            **kwargs)

    def disk_conversation(self) -> str:
        payload = json.loads(history.history_file(str(self.project)).read_text(encoding="utf-8"))
        return payload["conversations"][0]["id"]

    # -- the exact Tech Leader counterexample --------------------------

    def test_same_second_initial_new_stale_keeps_new_on_disk(self) -> None:
        clock = frozen()
        with mock.patch.object(history, "_utc_now", clock):
            initial = self.write("initial")
            self.assertEqual(initial["revision"], 1)
            self.assertTrue(initial["versionId"].startswith("hw-"))
            new = self.write("new", expected_version_id=initial["versionId"])
            self.assertEqual(new["revision"], 2)
            self.assertNotEqual(new["versionId"], initial["versionId"])
            with self.assertRaises(history.HistoryError) as caught:
                self.write("stale", expected_version_id=initial["versionId"])
        self.assertEqual(caught.exception.code, "HISTORY_CONFLICT")
        self.assertEqual(self.disk_conversation(), "new")

    def test_legacy_expected_saved_at_also_rejects_same_second_stale_write(self) -> None:
        clock = frozen()
        with mock.patch.object(history, "_utc_now", clock):
            initial = self.write("initial")
            new = self.write("new", expected_saved_at=initial["savedAt"])
            self.assertGreater(new["savedAt"], initial["savedAt"])
            with self.assertRaises(history.HistoryError) as caught:
                self.write("stale", expected_saved_at=initial["savedAt"])
        self.assertEqual(caught.exception.code, "HISTORY_CONFLICT")
        self.assertEqual(self.disk_conversation(), "new")

    def test_saved_at_is_strictly_increasing_with_a_frozen_clock(self) -> None:
        clock = frozen()
        stamps = []
        with mock.patch.object(history, "_utc_now", clock):
            version = None
            for index in range(3):
                written = self.write(f"conv-{index}", expected_version_id=version)
                stamps.append(written["savedAt"])
                version = written["versionId"]
        self.assertEqual(stamps, sorted(set(stamps)))
        payload = json.loads(history.history_file(str(self.project)).read_text(encoding="utf-8"))
        self.assertEqual(payload["revision"], 3)
        self.assertEqual(payload["conversations"][0]["id"], "conv-2")

    # -- concurrent writers --------------------------------------------

    def test_concurrent_writers_with_one_version_have_exactly_one_winner(self) -> None:
        version = self.write("initial")["versionId"]
        outcomes: list[tuple[str, str]] = []
        lock = threading.Lock()
        barrier = threading.Barrier(8)

        def attempt(index: int) -> None:
            barrier.wait()
            try:
                written = self.write(f"writer-{index}", expected_version_id=version)
                with lock:
                    outcomes.append(("ok", f"writer-{index}"))
                self.assertIn("versionId", written)
            except history.HistoryError as error:
                with lock:
                    outcomes.append((error.code, f"writer-{index}"))

        threads = [threading.Thread(target=attempt, args=(index,)) for index in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(30)
            self.assertFalse(thread.is_alive(), "a concurrent writer did not finish")
        winners = [name for status, name in outcomes if status == "ok"]
        conflicts = [name for status, name in outcomes if status == "HISTORY_CONFLICT"]
        self.assertEqual(len(winners), 1, outcomes)
        self.assertEqual(len(conflicts), 7, outcomes)
        self.assertEqual(self.disk_conversation(), winners[0])
        bundle, status = history.load_history(str(self.project), "g-1")
        self.assertEqual(status["state"], "ok")
        self.assertEqual(bundle["revision"], 2)
        self.assertEqual(status["versionId"], bundle["writeId"])
        self.assertNotEqual(bundle["writeId"], version)

    def test_restart_process_cannot_write_with_a_pre_restart_version(self) -> None:
        version = self.write("before-restart")["versionId"]
        ready = self.root / "ready"
        go = self.root / "go"
        script = (
            "import json, sys\n"
            "from pathlib import Path\n"
            f"sys.path.insert(0, {str(REPO_ROOT / 'services' / 'anae-api')!r})\n"
            "from anae_agent import history\n"
            f"bundle, status = history.load_history({str(self.project)!r}, 'g-1')\n"
            f"Path({str(ready)!r}).write_text(status['versionId'] or '', encoding='utf-8')\n"
            "import time\n"
            f"deadline = time.time() + 30\n"
            f"while not Path({str(go)!r}).exists() and time.time() < deadline:\n"
            "    time.sleep(0.02)\n"
            "try:\n"
            f"    history.write_history({str(self.project)!r}, 'g-1',\n"
            f"        {{'format': 'anae-project-history', 'version': 1,\n"
            "         'project': {'graphId': 'g-1'}, 'conversations': [], 'runs': [],\n"
            "         'drafts': [], 'checkpoints': []}, expected_version_id=status['versionId'])\n"
            "    print('WROTE')\n"
            "except Exception as error:\n"
            "    print(getattr(error, 'code', type(error).__name__))\n"
        )
        env = dict(**__import__("os").environ)
        env["PYTHONPATH"] = str(REPO_ROOT / "services" / "anae-api") + __import__("os").pathsep \
            + str(REPO_ROOT / "packages" / "anae-core" / "python")
        process = subprocess.Popen([sys.executable, "-B", "-c", script],
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                   env=env)
        try:
            deadline = __import__("time").time() + 30
            while not ready.exists() and __import__("time").time() < deadline:
                __import__("time").sleep(0.02)
            self.assertTrue(ready.exists(), "child did not read the history")
            self.assertEqual(ready.read_text(encoding="utf-8").strip(), version)
            newer = self.write("after-restart", expected_version_id=version)
            self.assertNotEqual(newer["versionId"], version)
            go.write_text("go", encoding="utf-8")
            out, err = process.communicate(timeout=60)
        finally:
            if process.poll() is None:
                process.kill()
        self.assertEqual(out.strip(), "HISTORY_CONFLICT", err)
        self.assertEqual(self.disk_conversation(), "after-restart")

    # -- clear and late writes -----------------------------------------

    def test_late_write_after_clear_cannot_resurrect_history(self) -> None:
        version = self.write("initial")["versionId"]
        cleared = history.clear_history(str(self.project))
        self.assertTrue(cleared["removed"])
        self.assertEqual(cleared["clearedVersionId"], version)
        with self.assertRaises(history.HistoryError) as caught:
            self.write("late", expected_version_id=version)
        self.assertEqual(caught.exception.code, "HISTORY_CONFLICT")
        self.assertEqual(history.load_history(str(self.project), "g-1")[1]["state"], "missing")

    def test_first_write_after_clear_expects_no_version_and_restarts_revision(self) -> None:
        self.write("initial")
        history.clear_history(str(self.project))
        recreated = self.write("recreated", expected_version_id=None)
        self.assertEqual(recreated["revision"], 1)
        self.assertEqual(self.disk_conversation(), "recreated")

    def test_stale_version_after_clear_then_recreate_is_rejected(self) -> None:
        first = self.write("initial")
        history.clear_history(str(self.project))
        recreated = self.write("recreated", expected_version_id=None)
        with self.assertRaises(history.HistoryError) as caught:
            self.write("late", expected_version_id=first["versionId"])
        self.assertEqual(caught.exception.code, "HISTORY_CONFLICT")
        with self.assertRaises(history.HistoryError) as caught:
            self.write("late", expected_saved_at=first["savedAt"])
        self.assertEqual(caught.exception.code, "HISTORY_CONFLICT")
        self.assertEqual(self.disk_conversation(), "recreated")
        self.assertEqual(recreated["revision"], 1)

    def test_save_as_copy_gets_a_new_identity_and_version(self) -> None:
        source = self.write("source")
        copy = self.root / "metal-copy.soundgraph"
        copy.write_text("{}", encoding="utf-8")
        copied = history.copy_history(str(self.project), str(copy), "g-2")
        self.assertTrue(copied["copied"])
        self.assertEqual(copied["revision"], 1)
        self.assertNotEqual(copied["versionId"], source["versionId"])
        with self.assertRaises(history.HistoryError):
            history.write_history(str(copy), "g-2",
                                  simple_bundle(str(copy), "g-2", "stale"),
                                  expected_version_id=source["versionId"])
        snapshot = history.snapshot_for_api(str(copy), "g-2")
        self.assertEqual(snapshot["status"]["state"], "ok")
        self.assertEqual(snapshot["status"]["versionId"], copied["versionId"])
        self.assertEqual(snapshot["bundle"]["revision"], 1)

    def test_old_history_without_version_fields_still_loads_and_is_upgraded(self) -> None:
        written = self.write("legacy")
        target = history.history_file(str(self.project))
        payload = json.loads(target.read_text(encoding="utf-8"))
        payload.pop("revision", None)
        payload.pop("writeId", None)
        target.write_text(json.dumps(payload), encoding="utf-8")
        bundle, status = history.load_history(str(self.project), "g-1")
        self.assertEqual(status["state"], "ok")
        self.assertEqual(bundle["revision"], 0)
        self.assertIsNone(bundle["writeId"])
        upgraded = self.write("upgraded", expected_saved_at=bundle["savedAt"])
        self.assertEqual(upgraded["revision"], 1)
        self.assertTrue(upgraded["versionId"].startswith("hw-"))
        self.assertEqual(self.disk_conversation(), "upgraded")

    # -- M3-03 execution record in the draft history -------------------

    def _bundle_with_execution(self, execution: dict) -> dict:
        bundle = simple_bundle(str(self.project))
        bundle["drafts"] = [{
            "draftId": "draft-exec", "conversationId": "conv-initial",
            "baseGraphRevision": 3, "status": "applied",
            "createdAt": "2026-12-14T03:04:05.000Z", "summary": "金属碰撞",
            "operationCount": 2, "code": "project = anae.open()\n",
            "diagnostics": [], "execution": execution,
        }]
        return bundle

    def test_execution_record_round_trips_and_is_bounded(self) -> None:
        execution = {
            "status": "ok", "taskId": "exec-123", "mode": "appcontainer",
            "isolation": {"mode": "appcontainer", "verified": True, "warnings": []},
            "hostVerified": True, "baseGraphRevision": 3,
            "baseDefinitionRevision": 0, "graphId": "g-1",
            "attempts": [{"attempt": 1, "repair": False, "outcome": "accepted"}],
            "repair": {"budget": 1, "used": 0, "stopReason": "not_needed"},
            "resources": {"wallMs": 120, "cpuMs": 40, "peakMemoryBytes": 21000000,
                          "outputBytes": 0},
            "startedAt": "2026-12-14T03:04:05.000Z",
            "finishedAt": "2026-12-14T03:04:06.000Z", "durationMs": 1000,
            "stopReason": "completed", "codeSha256": "a" * 64,
            "graphSha256": "b" * 64, "modelCalls": 1, "isolationVerified": True,
        }
        written = history.write_history(str(self.project), "g-1",
                                        self._bundle_with_execution(execution))
        self.assertEqual(written["revision"], 1)
        bundle, status = history.load_history(str(self.project), "g-1")
        self.assertEqual(status["state"], "ok")
        self.assertEqual(bundle["drafts"][0]["execution"]["mode"], "appcontainer")
        self.assertTrue(bundle["drafts"][0]["execution"]["hostVerified"])

    def test_execution_record_rejects_credentials_and_oversize_payloads(self) -> None:
        sensitive = {
            "status": "ok", "mode": "appcontainer",
            "isolation": {"mode": "appcontainer", "verified": True},
            "attempts": [{"attempt": 1, "outcome": "accepted",
                          "reasoning": "hidden chain"}],
        }
        with self.assertRaises(history.HistoryError) as caught:
            history.write_history(str(self.project), "g-1",
                                  self._bundle_with_execution(sensitive))
        self.assertEqual(caught.exception.code, "HISTORY_INVALID")
        oversized = {"status": "ok", "mode": "appcontainer",
                     "blob": "x" * (70 * 1024)}
        with self.assertRaises(history.HistoryError) as caught:
            history.write_history(str(self.project), "g-1",
                                  self._bundle_with_execution(oversized))
        self.assertIn(caught.exception.code, ("HISTORY_TOO_LARGE", "HISTORY_INVALID"))


class ProjectHistoryVersionApiTest(unittest.TestCase):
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
        self.work = Path(tempfile.mkdtemp(prefix="anae-history-version-api-"))
        self.addCleanup(shutil.rmtree, self.work, True)

    def new_project(self, graph_id: str) -> str:
        response = self.client.post(PROJECTS, {"graphId": graph_id, "seed": 42})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json["value"]["sessionId"]

    def save(self, session_id: str, name: str) -> dict:
        response = self.client.post(f"{PROJECTS}/{session_id}/save", {"path": name})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json["value"]

    def put(self, session_id: str, payload: dict, **expected):
        body = {"bundle": payload, **expected}
        return self.client.request("PUT", f"{PROJECTS}/{session_id}/project-history", body)

    def get(self, session_id: str) -> dict:
        response = self.client.get(f"{PROJECTS}/{session_id}/project-history")
        self.assertEqual(response.status_code, 200, response.text)
        return response.json["value"]

    def close(self, session_id: str) -> None:
        self.client.post(f"{PROJECTS}/{session_id}/close", {})

    def test_same_second_stale_put_is_rejected_and_new_stays_on_disk(self) -> None:
        session = self.new_project("version-a")
        saved = self.save(session, "version-a.soundgraph")
        initial = self.put(session, simple_bundle(saved["path"], "version-a", "initial"),
                           expectedVersionId=None)
        self.assertEqual(initial.status_code, 200, initial.text)
        version = initial.json["value"]["versionId"]
        self.assertTrue(version)
        newer = self.put(session, simple_bundle(saved["path"], "version-a", "new"),
                         expectedVersionId=version)
        self.assertEqual(newer.status_code, 200, newer.text)
        new_version = newer.json["value"]["versionId"]
        self.assertNotEqual(new_version, version)
        stale = self.put(session, simple_bundle(saved["path"], "version-a", "stale"),
                         expectedVersionId=version)
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertEqual(stale.json["error"]["code"], "HISTORY_CONFLICT")
        # The same counterexample through the legacy field is rejected too.
        legacy_stale = self.put(session, simple_bundle(saved["path"], "version-a", "stale2"),
                                expectedSavedAt=initial.json["value"]["savedAt"])
        self.assertEqual(legacy_stale.status_code, 409, legacy_stale.text)
        snapshot = self.get(session)
        self.assertEqual(snapshot["bundle"]["conversations"][0]["id"], "new")
        self.assertEqual(snapshot["status"]["versionId"], new_version)
        disk = history.history_file(saved["path"])
        self.assertTrue(disk.is_file(), "history must exist beside the project")
        payload = json.loads(disk.read_text(encoding="utf-8"))
        self.assertEqual(payload["conversations"][0]["id"], "new")
        self.assertEqual(payload["writeId"], new_version)
        self.close(session)

    def test_save_as_response_carries_target_version_and_latest_sync(self) -> None:
        session = self.new_project("version-b")
        source_saved = self.save(session, "version-b.soundgraph")
        source_put = self.put(session, simple_bundle(source_saved["path"], "version-b",
                                                     "conv-source"),
                              expectedVersionId=None)
        self.assertEqual(source_put.status_code, 200, source_put.text)
        source_version = source_put.json["value"]["versionId"]

        copied = self.save(session, "version-b-copy.soundgraph")
        self.assertTrue(copied.get("historyCopied"), copied)
        info = copied.get("history")
        self.assertIsInstance(info, dict)
        self.assertEqual(info.get("state"), "ok")
        self.assertTrue(info.get("copied"))
        target_version = info.get("versionId")
        self.assertTrue(target_version)
        self.assertNotEqual(target_version, source_version)
        self.assertNotEqual(info.get("projectKey"),
                            source_put.json["value"]["projectKey"])

        latest = simple_bundle(copied["path"], "version-b", "conv-latest")
        synced = self.put(session, latest, expectedVersionId=target_version)
        self.assertEqual(synced.status_code, 200, synced.text)
        snapshot = self.get(session)
        self.assertEqual(snapshot["bundle"]["conversations"][0]["id"], "conv-latest")

        # A stale source version must never overwrite the target.
        stale = self.put(session, simple_bundle(copied["path"], "version-b", "conv-stale"),
                         expectedVersionId=source_version)
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertEqual(self.get(session)["bundle"]["conversations"][0]["id"], "conv-latest")
        self.close(session)

        # The source project keeps its own saved history.
        original = self.client.post(f"{PROJECTS}/open",
                                    {"path": str(Path(self.service.sessions_dir)
                                                 / "version-b.soundgraph")})
        self.assertEqual(original.status_code, 200, original.text)
        original_session = original.json["value"]["sessionId"]
        self.assertEqual(self.get(original_session)["bundle"]["conversations"][0]["id"],
                         "conv-source")
        self.close(original_session)

    def test_clear_then_late_put_is_rejected_over_http(self) -> None:
        session = self.new_project("version-c")
        saved = self.save(session, "version-c.soundgraph")
        initial = self.put(session, simple_bundle(saved["path"], "version-c", "initial"),
                           expectedVersionId=None)
        version = initial.json["value"]["versionId"]
        cleared = self.client.delete(f"{PROJECTS}/{session}/project-history")
        self.assertEqual(cleared.status_code, 200, cleared.text)
        self.assertTrue(cleared.json["value"]["removed"])
        self.assertEqual(cleared.json["value"]["clearedVersionId"], version)
        late = self.put(session, simple_bundle(saved["path"], "version-c", "late"),
                        expectedVersionId=version)
        self.assertEqual(late.status_code, 409, late.text)
        self.assertEqual(self.get(session)["status"]["state"], "missing")

    def test_concurrent_puts_with_the_same_version_have_one_winner(self) -> None:
        session = self.new_project("version-d")
        saved = self.save(session, "version-d.soundgraph")
        initial = self.put(session, simple_bundle(saved["path"], "version-d", "initial"),
                           expectedVersionId=None)
        version = initial.json["value"]["versionId"]
        results: list[tuple[int, str]] = []
        lock = threading.Lock()
        barrier = threading.Barrier(6)

        def attempt(index: int) -> None:
            barrier.wait()
            response = self.put(session, simple_bundle(saved["path"], "version-d",
                                                       f"concurrent-{index}"),
                                expectedVersionId=version)
            with lock:
                results.append((response.status_code, f"concurrent-{index}"))

        threads = [threading.Thread(target=attempt, args=(index,)) for index in range(6)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(60)
            self.assertFalse(thread.is_alive(), "a concurrent PUT did not finish")
        successes = [name for status, name in results if status == 200]
        conflicts = [name for status, name in results if status == 409]
        self.assertEqual(len(successes), 1, results)
        self.assertEqual(len(conflicts), 5, results)
        self.assertEqual(self.get(session)["bundle"]["conversations"][0]["id"], successes[0])
        self.close(session)


if __name__ == "__main__":
    unittest.main()
