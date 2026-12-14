"""I-010: real HTTP + TS client + useAgentChat history conflict regression.

The Tech Leader counterexamples are replayed end to end against a live service:
an old window loads a history bundle, another writer appends a message or clears
the history, then the old window performs an ordinary project save. The save
must be refused (``sync: false``), the server content must stay intact and the
local in-memory content must be preserved for explicit recovery.
"""

from __future__ import annotations

import json
import shutil
import subprocess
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

NODE_SCRIPT = r"""
import {useAgentChat} from './apps/anae-editor/src/studio/agent/useAgentChat.ts';
import {createAneApiClient} from './packages/anae-api-client/src/index.ts';
const [baseUrl, sessionId, path, mode, copyPath] = process.argv.slice(1);
const client = createAneApiClient({ baseUrl });
const agent = useAgentChat({ client });
const scope = { sessionId, path, graphRevision: 1 };
await agent.setProjectScope(scope);
const snapshot = await client.projectHistory(sessionId);
const conversation = snapshot.bundle.conversations[0] ?? null;
const initialMessages = conversation?.messages.length ?? 0;
const read = async () =>
  (await client.projectHistory(sessionId)).bundle.conversations.map((item) => item.messages.length);
const post = async (target) => {
  const response = await fetch(baseUrl + '/projects/' + sessionId + '/save', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: target }),
  });
  return response.json();
};
let sync = null;
let conflictKind = null;
let before = null;
let after = null;
let historyState = null;
if (mode === 'append') {
  if (conversation === null) throw new Error('append mode needs a loaded conversation');
  conversation.messages.push({ ...conversation.messages[0], id: 'second-message',
                               text: 'another window message' });
  await client.saveProjectHistory(sessionId, snapshot.bundle,
                                  { expectedVersionId: snapshot.status.versionId });
  before = await read();
  const saved = await post(path);
  sync = await agent.handleProjectSaved({ ...scope, history: saved.value.history });
  after = await read();
} else if (mode === 'clear') {
  await client.clearProjectHistory(sessionId);
  before = await read();
  const saved = await post(path);
  sync = await agent.handleProjectSaved({ ...scope, history: saved.value.history });
  after = await read();
} else if (mode === 'none') {
  before = await read();
  const saved = await post(path);
  sync = await agent.handleProjectSaved({ ...scope, history: saved.value.history });
  after = await read();
} else if (mode === 'edit' || mode === 'external-edit-save') {
  if (mode === 'edit') {
    const response = await fetch(baseUrl + '/projects/' + sessionId + '/commands', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operations: [{ type: 'node.add', node: {
        id: 'extra-node', moduleId: 'anae.sine', moduleVersion: '0.1.0',
        layerId: 'main', parameters: {} } }], recordHistory: true }),
    });
    if (!response.ok) throw new Error('edit failed ' + response.status);
  } else {
    const response = await fetch(baseUrl + '/projects/' + sessionId + '/commands', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operations: [{ type: 'node.add', node: {
        id: 'external-extra', moduleId: 'anae.sine', moduleVersion: '0.1.0',
        layerId: 'main', parameters: {} } }], recordHistory: true }),
    });
    if (!response.ok) throw new Error('edit failed ' + response.status);
  }
  before = await read();
  const saved = await post(path);
  sync = await agent.handleProjectSaved({ ...scope, history: saved.value.history });
  after = await read();
  historyState = (await client.projectHistory(sessionId)).status.state;
} else if (mode === 'save-as') {
  agent.newConversation();
  const now = '2026-12-14T00:00:00Z';
  agent.conversation.value = {
    id: 'conv-unsaved', title: '', createdAt: now, updatedAt: now,
    messages: [{ id: 'conv-unsaved-m1', role: 'user', text: 'unsaved message',
                 createdAt: now, runId: null, status: 'sent', model: null,
                 provider: null, usage: null, error: null, attachments: [] }],
  };
  before = await read();
  const saved = await post(copyPath);
  sync = await agent.handleProjectSaved({ ...scope, path: copyPath,
                                          history: saved.value.history });
  after = await read();
} else {
  throw new Error('unknown mode ' + mode);
}
conflictKind = agent.historyConflict.value?.kind ?? null;
const localMessages = agent.conversation.value?.messages.length ?? 0;
console.log(JSON.stringify({
  mode, sync, before, after, historyState, initialMessages, localMessages,
  conflictKind, historyError: agent.historyError.value,
}));
"""


def bundle_with_conversation(project_path: str, conversation_id: str,
                            graph_id: str) -> dict:
    return {
        "format": "anae-project-history",
        "version": 1,
        "project": {"graphId": graph_id},
        "conversations": [{
            "id": conversation_id,
            "title": conversation_id,
            "messages": [{
                "id": "msg-initial", "role": "user", "text": "initial",
                "createdAt": "2026-12-14T03:04:05.000Z", "status": "completed",
            }],
        }],
        "runs": [],
        "drafts": [],
        "checkpoints": [],
    }


class HistoryConflictApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.service = LiveAgentService().start()
        cls.client = cls.service.client

    @classmethod
    def tearDownClass(cls) -> None:
        cls.service.stop()

    def setUp(self) -> None:
        self.work = Path(tempfile.mkdtemp(prefix="anae-conflict-api-"))
        self.addCleanup(shutil.rmtree, self.work, True)

    def new_project(self, graph_id: str) -> tuple[str, str]:
        response = self.client.post(PROJECTS, {"graphId": graph_id, "seed": 42})
        self.assertEqual(response.status_code, 200, response.text)
        session = response.json["value"]["sessionId"]
        name = graph_id + ".soundgraph"
        saved = self.client.post(f"{PROJECTS}/{session}/save", {"path": name})
        self.assertEqual(saved.status_code, 200, saved.text)
        path = saved.json["value"]["path"]
        return session, path

    def put_initial(self, session: str, path: str, conversation_id: str,
                    graph_id: str) -> dict:
        response = self.client.request(
            "PUT", f"{PROJECTS}/{session}/project-history",
            {"bundle": bundle_with_conversation(path, conversation_id, graph_id),
             "expectedVersionId": None})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json["value"]

    def run_node(self, mode: str, session: str, path: str,
                 copy_path: str = "") -> dict:
        base = self.service.base_url + "/api/anae/v1"
        completed = subprocess.run(
            ["node", "--input-type=module", "-e", NODE_SCRIPT,
             base, session, path, mode, copy_path],
            cwd=str(REPO_ROOT), capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=180)
        stdout = completed.stdout if isinstance(completed.stdout, str) else ""
        stderr = completed.stderr if isinstance(completed.stderr, str) else ""
        self.assertEqual(completed.returncode, 0, f"node failed: {stderr[-2000:]}")
        lines = [line for line in stdout.splitlines() if line.strip().startswith("{")]
        self.assertTrue(lines, f"node produced no result: {stdout[-1000:]}\n{stderr[-2000:]}")
        return json.loads(lines[-1])

    def history_snapshot(self, session: str) -> dict:
        response = self.client.get(f"{PROJECTS}/{session}/project-history")
        self.assertEqual(response.status_code, 200, response.text)
        return response.json["value"]

    def disk_bundle(self, path: str) -> dict:
        return json.loads(history.history_file(path).read_text(encoding="utf-8"))

    # -- counterexample 1: another writer appended to the same conversation --

    def test_old_window_save_cannot_drop_an_appended_message(self) -> None:
        session, path = self.new_project("conflict-append")
        self.put_initial(session, path, "conv-append", "conflict-append")
        result = self.run_node("append", session, path)
        self.assertEqual(result["initialMessages"], 1)
        self.assertEqual(result["before"], [2], "the other writer's message is on the server")
        self.assertIs(result["sync"], False, "the old window save must be refused")
        self.assertEqual(result["after"], [2], "the server keeps the appended message")
        self.assertEqual(result["conflictKind"], "changed")
        self.assertEqual(result["localMessages"], 1,
                         "the old window keeps its local conversation for recovery")
        # Final persisted content: the appended message is still there.
        disk = self.disk_bundle(path)
        self.assertEqual(len(disk["conversations"][0]["messages"]), 2)
        snapshot = self.history_snapshot(session)
        self.assertEqual(len(snapshot["bundle"]["conversations"][0]["messages"]), 2)
        self.close(session)

    # -- counterexample 2: another writer cleared the history ---------------

    def test_old_window_save_cannot_resurrect_cleared_history(self) -> None:
        session, path = self.new_project("conflict-clear")
        self.put_initial(session, path, "conv-clear", "conflict-clear")
        result = self.run_node("clear", session, path)
        self.assertEqual(result["before"], [], "the other writer cleared the history")
        self.assertIs(result["sync"], False, "the old window save must be refused")
        self.assertEqual(result["after"], [], "cleared history stays cleared")
        self.assertEqual(result["conflictKind"], "cleared")
        self.assertEqual(result["localMessages"], 1,
                         "the local content is preserved in memory")
        snapshot = self.history_snapshot(session)
        self.assertEqual(snapshot["status"]["state"], "missing")
        self.assertEqual(snapshot["bundle"]["conversations"], [])
        self.close(session)

    # -- positive paths -----------------------------------------------------

    def test_ordinary_save_without_external_change_still_syncs(self) -> None:
        session, path = self.new_project("conflict-none")
        self.put_initial(session, path, "conv-none", "conflict-none")
        result = self.run_node("none", session, path)
        self.assertIs(result["sync"], True)
        self.assertIsNone(result["conflictKind"])
        self.assertEqual(result["after"], [1])
        self.assertEqual(len(self.disk_bundle(path)["conversations"][0]["messages"]), 1)
        self.close(session)

    def test_save_as_still_copies_local_unsaved_conversation(self) -> None:
        session, path = self.new_project("conflict-saveas")
        self.put_initial(session, path, "conv-source", "conflict-saveas")
        copy_path = str(Path(path).parent / "conflict-saveas-copy.soundgraph")
        result = self.run_node("save-as", session, path, copy_path)
        self.assertIs(result["sync"], True)
        self.assertIsNone(result["conflictKind"])
        copied = self.disk_bundle(copy_path)
        ids = [item["id"] for item in copied["conversations"]]
        self.assertIn("conv-source", ids)
        self.assertGreaterEqual(len(ids), 2, "local unsaved conversation must be copied")
        # The source project keeps its own history.
        source = self.disk_bundle(path)
        self.assertEqual([item["id"] for item in source["conversations"]],
                         ["conv-source"])
        self.close(session)

    def test_same_path_edit_then_save_relinks_history_via_the_ts_client(self) -> None:
        session, path = self.new_project("resave-ts")
        initial = self.put_initial(session, path, "conv-resave-ts", "resave-ts")
        result = self.run_node("edit", session, path)
        self.assertIs(result["sync"], True, result)
        self.assertEqual(result["before"], [1])
        self.assertEqual(result["after"], [1])
        self.assertEqual(result["historyState"], "ok")
        self.assertIsNone(result["conflictKind"])
        self.assertIsNone(result["historyError"])
        self.close(session)
        reopened = self.client.post(f"{PROJECTS}/open", {"path": path})
        self.assertEqual(reopened.status_code, 200, reopened.text)
        new_session = reopened.json["value"]["sessionId"]
        graph = self.client.get(f"{PROJECTS}/{new_session}/graph").json["value"]["graph"]
        self.assertIn("extra-node", [node["id"] for node in graph["nodes"]])
        restored = self.history_snapshot(new_session)
        self.assertEqual(restored["status"]["state"], "ok")
        self.assertEqual(restored["bundle"]["conversations"][0]["id"],
                         "conv-resave-ts")
        self.assertNotEqual(restored["status"]["versionId"], initial["versionId"])
        self.close(new_session)

    def test_external_replacement_edit_save_is_refused_by_the_ts_client(self) -> None:
        session, path = self.new_project("external-ts")
        initial = self.put_initial(session, path, "conv-external-ts", "external-ts")
        other_response = self.client.post(PROJECTS, {"graphId": "external-ts-other",
                                                     "seed": 2})
        other_session = other_response.json["value"]["sessionId"]
        other_saved = self.client.post(f"{PROJECTS}/{other_session}/save",
                                       {"path": "external-ts-other.soundgraph"})
        other_path = other_saved.json["value"]["path"]
        self.client.post(f"{PROJECTS}/{other_session}/close", {})
        shutil.copyfile(other_path, path)
        result = self.run_node("external-edit-save", session, path)
        self.assertIs(result["sync"], False, result)
        self.assertEqual(result["conflictKind"], "unreadable")
        self.assertEqual(result["after"], [], "history stays unreadable after refusal")
        disk = self.disk_bundle(path)
        self.assertEqual(len(disk["conversations"][0]["messages"]), 1)
        self.assertEqual(disk["writeId"], initial["versionId"],
                         "the refusal must not write any history")
        self.close(session)

    def test_persisted_version_fields_are_consistent_after_refusal(self) -> None:
        session, path = self.new_project("conflict-version")
        initial = self.put_initial(session, path, "conv-version", "conflict-version")
        result = self.run_node("append", session, path)
        self.assertIs(result["sync"], False)
        disk = self.disk_bundle(path)
        self.assertEqual(disk["writeId"], self.history_snapshot(session)["status"]["versionId"])
        self.assertGreater(disk["revision"], 0)
        self.assertNotEqual(disk["writeId"], initial["versionId"])
        self.close(session)

    def close(self, session: str) -> None:
        self.client.post(f"{PROJECTS}/{session}/close", {})


if __name__ == "__main__":
    unittest.main()
