"""HTTP health, module catalog and response-contract tests (M2.5-08).

Acceptance: ``python -B -m unittest discover -s tests/anae-api -v`` from the
migration worktree root (see ``support.py`` for the environment recipe).
"""

from __future__ import annotations

import hashlib
import json
import unittest
from pathlib import Path

import support


class HealthTests(support.ApiTestCase):
    """``GET /healthz`` must expose the real native fingerprint and catalog."""

    def test_native_fingerprint_matches_current_build(self):
        response = self.client.get("/healthz")
        value = support.assert_ok(self, response, context="healthz")
        self.assertEqual(value.get("service"), "anae-api/1")
        native = value["native"]
        self.assertIs(native.get("loaded"), True)
        self.assertNotIn("error", native)

        dll = support.NATIVE_DLL
        self.assertTrue(dll.is_file(), f"the native engine is not built at {dll}")
        actual_sha256 = support.sha256_bytes(dll.read_bytes())
        self.assertEqual(Path(native["path"]).resolve(), dll.resolve(),
                         "healthz must report the library the service actually loaded")
        self.assertEqual(native["sha256"], actual_sha256,
                         "healthz sha256 must be the digest of the loaded DLL")

        artifact = support.build_artifact("anae-native.dll")
        self.assertIsNotNone(artifact.get("sha256"),
                             "build/build.json has no anae-native.dll artifact sha256")
        self.assertEqual(native["buildJsonSha256"], artifact["sha256"],
                         "healthz must report the current build.json artifact sha")
        self.assertIs(native["matchesBuildFingerprint"], True)
        self.assertEqual(actual_sha256, artifact["sha256"],
                         "the loaded DLL is the artifact recorded in build/build.json")
        self.assertEqual(native["sha256"], native["buildJsonSha256"])

    def test_module_catalog_is_the_production_artifact(self):
        response = self.client.get("/healthz")
        value = support.assert_ok(self, response, context="healthz")
        catalog = value["moduleCatalog"]
        self.assertEqual(catalog["count"], support.MODULE_COUNT)
        self.assertIsNotNone(catalog["sha256"])
        expected_sha = support.sha256_bytes(support.PRODUCTION_CATALOG.read_bytes())
        self.assertEqual(catalog["sha256"], expected_sha,
                         "healthz catalog sha256 must be the production catalog file sha")
        self.assertEqual(len(support.production_catalog()), support.MODULE_COUNT)

    def test_healthz_lists_open_sessions_with_their_revision(self):
        created = self.create_project("health-sessions", seed=7)
        session_id = created["sessionId"]
        value = support.assert_ok(self, self.client.get("/healthz"), context="healthz")
        entries = {entry["sessionId"]: entry for entry in value["sessions"]}
        self.assertIn(session_id, entries)
        entry = entries[session_id]
        self.assertEqual(entry["graphId"], "health-sessions")
        self.assertEqual(entry["revision"]["graphRevision"], 0)
        self.assertIsNone(entry["path"])


class ModuleCatalogTests(support.ApiTestCase):
    """``GET /modules`` must be the 28 accepted production definitions."""

    def test_modules_is_the_production_catalog(self):
        response = self.client.get("/modules")
        value = support.assert_ok(self, response, context="modules")
        modules = value["modules"]
        expected = support.production_catalog()
        self.assertEqual(len(modules), support.MODULE_COUNT)
        self.assertEqual(
            [(module["id"], module["version"]) for module in modules],
            [(module["id"], module["version"]) for module in expected],
            "module ids/versions must match packages/anae-core/python/anae_sdk/module-catalog.json")
        self.assertEqual(modules, expected,
                         "the served catalog must equal the production artifact verbatim")

    def test_modules_endpoint_is_no_store_json(self):
        response = self.client.get("/modules")
        self.assertEqual(response.content_type, "application/json")
        self.assertEqual(response.headers.get("cache-control"), "no-store")


class ProjectResponseHeaderTests(support.ApiTestCase):
    """Sessions/commands/renders carry the contract revision (and WAV) headers."""

    def test_project_responses_carry_revision_headers(self):
        created = self.create_project("header-project")
        session_id = created["sessionId"]
        create_response = self.client.post("/projects", {"graphId": "header-second"})
        created_second = support.assert_ok(self, create_response)
        self._track_session(created_second["sessionId"])
        support.assert_headers(self, create_response, revision=created_second["revision"])

        applied_response = self.command(
            session_id, support.plain_operations(), command_id="header-build")
        applied = support.assert_ok(self, applied_response, context="batch")
        support.assert_headers(self, applied_response, revision=applied["revision"])

        graph_response = self.client.get(f"/projects/{session_id}/graph")
        graph_value = support.assert_ok(self, graph_response, context="graph")
        support.assert_headers(self, graph_response, revision=graph_value["revision"])

        events_response = self.client.get(f"/projects/{session_id}/events?after=0")
        events_value = support.assert_ok(self, events_response, context="events")
        support.assert_headers(self, events_response, revision=events_value["revision"])

        metadata_response = self.client.post(
            f"/projects/{session_id}/render/metadata", {"durationSeconds": 0.05})
        metadata = support.assert_ok(self, metadata_response, context="metadata")
        support.assert_headers(self, metadata_response, revision=metadata["revision"])

        analyze_response = self.client.post(
            f"/projects/{session_id}/analyze", {"durationSeconds": 0.05})
        analysis = support.assert_ok(self, analyze_response, context="analyze")
        support.assert_headers(self, analyze_response, revision=analysis["revision"])
        self.assertEqual(analysis["wavSha256"], metadata["wavSha256"])

        save_response = self.client.post(
            f"/projects/{session_id}/save", {"path": "header-project.soundgraph.json"})
        saved = support.assert_ok(self, save_response, context="save")
        support.assert_headers(self, save_response, revision=saved["revision"])
        self.assertTrue((self.sessions_dir / "header-project.soundgraph.json").is_file())

        open_response = self.client.post(
            "/projects/open", {"path": "header-project.soundgraph.json"})
        opened = support.assert_ok(self, open_response, context="open")
        self._track_session(opened["sessionId"])
        support.assert_headers(self, open_response, revision=opened["revision"])

    def test_project_list_and_project_info(self):
        created = self.create_project("info-project")
        session_id = created["sessionId"]
        support.assert_ok(self, self.command(
            session_id, support.plain_operations(), command_id="info-build"))

        info_response = self.client.get(f"/projects/{session_id}")
        info = support.assert_ok(self, info_response, context="project info")
        self.assertEqual(info["sessionId"], session_id)
        self.assertEqual(info["graphId"], "info-project")
        self.assertEqual(info["revision"]["graphRevision"], 1)
        self.assertIn("graph", info["snapshot"])
        self.assertEqual(len(info["snapshot"]["graph"]["nodes"]), 2)
        self.assertEqual(info["diagnostics"]["diagnostics"], [])
        support.assert_headers(self, info_response, revision=info["revision"])

        list_response = self.client.get("/projects")
        listing = support.assert_ok(self, list_response, context="project list")
        entries = {entry["sessionId"]: entry for entry in listing["sessions"]}
        self.assertIn(session_id, entries)
        self.assertEqual(entries[session_id]["graphId"], "info-project")
        self.assertIs(entries[session_id]["closed"], False)
        self.assertIn("path", entries[session_id])


class SurfaceTests(support.ApiTestCase):
    """Preview/download/close round out the documented surface."""

    def setUp(self) -> None:
        self.project = self.build_plain_project("surface-project")
        self.session_id = self.project["sessionId"]

    def test_preview_returns_wav_with_headers(self):
        response = self.client.post(
            f"/projects/{self.session_id}/preview",
            {"durationSeconds": 0.1, "channels": 1})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content_type, "audio/wav")
        header = support.wav_header(response.body)
        self.assertEqual(header["channels"], 1)
        self.assertEqual(header["sampleRate"], 48000)
        self.assertEqual(header["frames"], 4800)
        self.assertEqual(support.sha256_bytes(response.body),
                         response.headers["x-anae-wav-sha256"])
        support.assert_headers(self, response, revision=self.project["revision"],
                               frames=4800, require_no_store=False)
        self.assertEqual(response.headers.get("x-anae-graph-revision"), "2")

    def test_download_returns_attachment_wav(self):
        response = self.client.get(
            f"/projects/{self.session_id}/download"
            "?durationSeconds=0.1&sampleRate=48000&channels=1")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content_type, "audio/wav")
        self.assertIn("attachment", response.headers.get("content-disposition", ""))
        header = support.wav_header(response.body)
        self.assertEqual(header["frames"], 4800)
        self.assertEqual(support.sha256_bytes(response.body),
                         response.headers["x-anae-wav-sha256"])

    def test_close_removes_the_session(self):
        close_response = self.client.post(f"/projects/{self.session_id}/close")
        closed = support.assert_ok(self, close_response, context="close")
        self.assertEqual(closed, {"sessionId": self.session_id, "closed": True})
        support.assert_no_store(self, close_response)
        missing = self.client.get(f"/projects/{self.session_id}/graph")
        support.assert_error(self, missing, "NOT_FOUND", context="closed session")
        listing = support.assert_ok(self, self.client.get("/projects"))
        self.assertNotIn(self.session_id,
                         [entry["sessionId"] for entry in listing["sessions"]])

    def test_wav_responses_carry_cache_control(self):
        """Contract line 16 says *every* response is ``Cache-Control: no-store``.

        The service sets it on JSON/error responses but not on the render,
        preview and download WAV responses. Reported to the service owner; this
        expected failure flips to a normal assertion once fixed.
        """

        for path, body in (
                ("render", {"durationSeconds": 0.05}),
                ("preview", {"durationSeconds": 0.05}),
        ):
            with self.subTest(path=path):
                response = self.client.post(f"/projects/{self.session_id}/{path}", body)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.headers.get("cache-control"), "no-store")
        download = self.client.get(
            f"/projects/{self.session_id}/download?durationSeconds=0.05")
        self.assertEqual(download.status_code, 200)
        self.assertEqual(download.headers.get("cache-control"), "no-store")


class CatalogExportTests(unittest.TestCase):
    """Optional Node check: the served JSON catalog matches the TS registry."""

    def test_export_script_check_passes(self):
        node = support.shutil_which_node()
        if node is None:
            self.skipTest("node is not on PATH; cannot run scripts/export-module-catalog.mts")
        completed = support.run_node_catalog_check()
        self.assertEqual(completed.returncode, 0,
                         "scripts/export-module-catalog.mts --check failed:\n"
                         + completed.stdout + "\n" + completed.stderr)
        payload = support.parse_last_json_line(completed.stdout)
        self.assertEqual(payload["definitions"], support.MODULE_COUNT)
        self.assertIs(payload["matches"], True,
                      "packages/anae-core/python/anae_sdk/module-catalog.json drifted "
                      "from the TypeScript module registry")


if __name__ == "__main__":
    unittest.main(verbosity=2)
