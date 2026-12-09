"""M2.5-08a: one authoritative session per canonical project path."""

from __future__ import annotations

import json
import shutil
import unittest
from concurrent.futures import ThreadPoolExecutor

import support


class ProjectIdentityTests(support.ApiTestCase):
    def _copy_fixture(self, name: str = "one.soundgraph.json") -> str:
        source = support.FIXTURES_DIR / "plain.soundgraph.json"
        shutil.copyfile(source, self.sessions_dir / name)
        return name

    def _file_graph(self, name: str) -> dict:
        return json.loads((self.sessions_dir / name).read_text(encoding="utf-8"))["graph"]

    def test_alias_open_reuses_the_same_session(self) -> None:
        name = self._copy_fixture()
        first = support.assert_ok(self, self.client.post(
            "/projects/open", {"path": name}), context="open plain name")
        second = support.assert_ok(self, self.client.post(
            "/projects/open", {"path": "./" + name}), context="open dotted alias")
        self.assertEqual(first["sessionId"], second["sessionId"])
        self.assertFalse(first.get("reused"), first)
        self.assertTrue(second.get("reused"), second)
        self.assertEqual(
            support.assert_ok(self, self.client.get(
                f"/projects/{first['sessionId']}/graph"))["graph"],
            support.assert_ok(self, self.client.get(
                f"/projects/{second['sessionId']}/graph"))["graph"])
        sessions = support.assert_ok(self, self.client.get("/projects"))["sessions"]
        opened = [item for item in sessions if item["sessionId"] == first["sessionId"]]
        self.assertEqual(len(opened), 1)
        self.assertEqual(len(sessions), len({item["sessionId"] for item in sessions}))

    def test_concurrent_alias_opens_create_one_authority(self) -> None:
        name = self._copy_fixture("concurrent.soundgraph.json")
        aliases = [name, "./" + name, name, "./" + name]

        def open_alias(alias: str):
            return self.client.post("/projects/open", {"path": alias})

        with ThreadPoolExecutor(max_workers=4) as pool:
            responses = [future.result(timeout=30)
                         for future in (pool.submit(open_alias, alias)
                                        for alias in aliases)]
        for response in responses:
            self.assertEqual(response.status_code, 200, response.text)
        session_ids = {support.assert_ok(self, response)["sessionId"]
                       for response in responses}
        self.assertEqual(len(session_ids), 1, session_ids)
        reused = [support.assert_ok(self, response).get("reused")
                  for response in responses]
        self.assertEqual(reused.count(False), 1, reused)

    def test_two_clients_observe_and_save_the_latest_revision(self) -> None:
        name = self._copy_fixture("clients.soundgraph.json")
        first = support.assert_ok(self, self.client.post(
            "/projects/open", {"path": name}), context="client one open")
        second = support.assert_ok(self, self.client.post(
            "/projects/open", {"path": "./" + name}), context="client two open")
        session_id = first["sessionId"]
        self.assertEqual(second["sessionId"], session_id)
        gain_id = next(node["id"] for node in
                       support.assert_ok(self, self.client.get(
                           f"/projects/{session_id}/graph"))["graph"]["nodes"]
                       if node["moduleId"] == "anae.gain")
        edited = support.assert_ok(self, self.command(
            session_id,
            [{"type": "parameter.set", "nodeId": gain_id,
              "parameterId": "gain", "value": 0.91}],
            command_id="08a-client-edit", expected_revision=2),
            context="edit through client one")
        self.assertEqual(edited["revision"]["graphRevision"], 3)
        self.assertEqual(support.assert_ok(self, self.client.get(
            f"/projects/{session_id}/graph"))["revision"]["graphRevision"], 3)
        for client in (self.client, self.client):
            saved = support.assert_ok(self, client.post(
                f"/projects/{session_id}/save", {"path": name}), context="save")
            self.assertEqual(saved["revision"]["graphRevision"], 3)
        written = self._file_graph(name)
        self.assertEqual(written["revision"], 3)
        saved_gain = next(node["parameters"]["gain"] for node in written["nodes"]
                          if node["id"] == gain_id)
        self.assertEqual(saved_gain, 0.91)

    def test_save_target_owned_by_another_session_is_blocked(self) -> None:
        first = self.create_project("owner-a")
        second = self.create_project("owner-b")
        support.assert_ok(self, self.client.post(
            f"/projects/{first['sessionId']}/save", {"path": "owner-a.soundgraph.json"}),
            context="save a")
        support.assert_ok(self, self.client.post(
            f"/projects/{second['sessionId']}/save", {"path": "owner-b.soundgraph.json"}),
            context="save b")
        revision_b = support.assert_ok(self, self.client.get(
            f"/projects/{second['sessionId']}/graph"))["revision"]
        blocked = self.client.post(
            f"/projects/{first['sessionId']}/save", {"path": "owner-b.soundgraph.json"})
        self.assertEqual(blocked.status_code, 423, blocked.text)
        self.assertEqual(blocked.json["error"]["code"], "LOCKED_SCOPE")
        self.assertEqual(blocked.headers.get("cache-control"), "no-store")
        self.assertEqual(
            support.assert_ok(self, self.client.get(
                f"/projects/{second['sessionId']}/graph"))["revision"], revision_b)
        support.assert_ok(self, self.client.post(
            f"/projects/{first['sessionId']}/save", {"path": "owner-a.soundgraph.json"}),
            context="same-owner save still works")

    def test_close_releases_ownership_and_reopen_is_a_new_session(self) -> None:
        name = self._copy_fixture("close-reopen.soundgraph.json")
        first = support.assert_ok(self, self.client.post(
            "/projects/open", {"path": name}), context="open before close")
        support.assert_ok(self, self.client.post(
            f"/projects/{first['sessionId']}/close"), context="close")
        second = support.assert_ok(self, self.client.post(
            "/projects/open", {"path": "./" + name}), context="open after close")
        self.assertNotEqual(first["sessionId"], second["sessionId"])
        self.assertFalse(second.get("reused"), second)

    def test_different_files_are_isolated(self) -> None:
        first_name = self._copy_fixture("isolated-a.soundgraph.json")
        second_name = self._copy_fixture("isolated-b.soundgraph.json")
        first = support.assert_ok(self, self.client.post(
            "/projects/open", {"path": first_name}), context="open a")
        second = support.assert_ok(self, self.client.post(
            "/projects/open", {"path": second_name}), context="open b")
        self.assertNotEqual(first["sessionId"], second["sessionId"])
        gain_id = next(node["id"] for node in
                       support.assert_ok(self, self.client.get(
                           f"/projects/{first['sessionId']}/graph"))["graph"]["nodes"]
                       if node["moduleId"] == "anae.gain")
        support.assert_ok(self, self.command(
            first["sessionId"],
            [{"type": "parameter.set", "nodeId": gain_id,
              "parameterId": "gain", "value": 0.77}],
            command_id="08a-isolation-edit", expected_revision=2))
        self.assertEqual(support.assert_ok(self, self.client.get(
            f"/projects/{second['sessionId']}/graph"))["revision"]["graphRevision"], 2)
        self.assertNotEqual(
            support.assert_ok(self, self.client.get(
                f"/projects/{second['sessionId']}/graph"))["graph"],
            support.assert_ok(self, self.client.get(
                f"/projects/{first['sessionId']}/graph"))["graph"])

    def test_save_as_moves_the_owned_path(self) -> None:
        name = self._copy_fixture("save-as-source.soundgraph.json")
        first = support.assert_ok(self, self.client.post(
            "/projects/open", {"path": name}), context="open source")
        support.assert_ok(self, self.client.post(
            f"/projects/{first['sessionId']}/save",
            {"path": "save-as-target.soundgraph.json"}), context="save as target")
        reopened = support.assert_ok(self, self.client.post(
            "/projects/open", {"path": name}), context="source is no longer owned")
        self.assertNotEqual(reopened["sessionId"], first["sessionId"])
        blocked = self.client.post(
            f"/projects/{reopened['sessionId']}/save",
            {"path": "save-as-target.soundgraph.json"})
        self.assertEqual(blocked.status_code, 423, blocked.text)
        self.assertEqual(blocked.json["error"]["code"], "LOCKED_SCOPE")
        support.assert_ok(self, self.client.post(
            f"/projects/{first['sessionId']}/save",
            {"path": "save-as-target.soundgraph.json"}), context="owner can save target")


if __name__ == "__main__":
    unittest.main()
