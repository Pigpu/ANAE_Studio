"""Plain project round-trip over HTTP (M2.5-08).

Flow: create → one all-or-nothing ``commands`` batch (sine 220 Hz + gain 0.2 +
connection + output) → ``parameter.set`` gain 0.5 (graph revision 2) → render a
0.25 s mono WAV → JSON render metadata → analyze → save → reopen → re-render.

Acceptance: ``python -B -m unittest discover -s tests/anae-api -v`` from the
migration worktree root (see ``support.py``).
"""

from __future__ import annotations

import json
import unittest
from pathlib import Path

import support


class PlainProjectTests(support.ApiTestCase):
    """The accepted plain reference project at graph revision 2."""

    def setUp(self) -> None:
        self.project = self.build_plain_project("http-plain")

    def test_create_batch_and_parameter_set_reach_revision_two(self):
        created = self.project["created"]
        self.assertEqual(created["graphId"], "http-plain")
        self.assertEqual(created["revision"], {"graphId": "http-plain",
                                               "graphRevision": 0,
                                               "definitionRevision": 0})
        self.assertIsNone(created["path"])

        applied = self.project["applied"]
        self.assertEqual(applied["revision"]["graphRevision"], 1)
        self.assertIs(applied["replayed"], False)
        graph = applied["graph"]
        self.assertEqual([(node["id"], node["moduleId"])
                          for node in graph["nodes"]],
                         [("osc", "anae.sine"), ("amp", "anae.gain")])
        self.assertEqual(graph["nodes"][0]["parameters"], {"frequency": 220})
        self.assertEqual(graph["nodes"][1]["parameters"], {"gain": 0.2})
        self.assertEqual(graph["connections"], [{
            "id": "osc-amp",
            "from": {"nodeId": "osc", "portId": "audioOut"},
            "to": {"nodeId": "amp", "portId": "audioIn"},
        }])
        self.assertEqual(graph["output"], {"nodeId": "amp", "portId": "audioOut"})

        self.assertEqual(self.project["revision"],
                         {"graphId": "http-plain", "graphRevision": 2,
                          "definitionRevision": 0})

    def test_render_returns_the_known_plain_wav(self):
        response = self.render(self.project["sessionId"],
                               durationSeconds=0.25, channels=1)
        support.assert_wav(self, response, context="render")
        self.assertEqual(response.content_type, "audio/wav")
        support.assert_headers(self, response, revision=self.project["revision"],
                               wav_sha256=support.PLAIN_WAV_SHA256,
                               frames=12000, require_no_store=False)
        self.assertIn("attachment", response.headers.get("content-disposition", ""))

        digest = support.sha256_bytes(response.body)
        self.assertEqual(digest, support.PLAIN_WAV_SHA256,
                         "the plain 220 Hz x 0.5 render must keep its accepted digest")
        header = support.wav_header(response.body)
        self.assertEqual(header["audioFormat"], 1, "PCM integer WAV")
        self.assertEqual(header["channels"], 1)
        self.assertEqual(header["sampleRate"], 48000)
        self.assertEqual(header["bits"], 16)
        self.assertEqual(header["frames"], 12000, "0.25 s at 48 kHz")
        self.assertEqual(header["dataBytes"], 24000)
        self.assertEqual(header["bytes"], 24044)

    def test_render_metadata_is_a_json_projection(self):
        rendered = self.render(self.project["sessionId"],
                               durationSeconds=0.25, channels=1)
        support.assert_wav(self, rendered, context="render")
        metadata = support.assert_ok(
            self, self.client.post(
                f"/projects/{self.project['sessionId']}/render/metadata",
                {"durationSeconds": 0.25, "channels": 1}),
            context="render metadata")

        for forbidden in ("samples", "wav", "plan", "pcm", "bytes", "wavData"):
            self.assertNotIn(forbidden, metadata,
                             f"render metadata must not expose the raw {forbidden} value")
        for expected in ("revision", "revisionAfter", "sampleRate", "channels",
                         "frames", "durationSeconds", "wavBytes", "wavSha256",
                         "stats", "renderAllocations"):
            self.assertIn(expected, metadata)
        self.assertEqual(metadata["wavSha256"], support.PLAIN_WAV_SHA256)
        self.assertEqual(metadata["wavSha256"], response_sha_header(rendered))
        self.assertEqual(metadata["wavBytes"], len(rendered.body))
        self.assertEqual(metadata["frames"], 12000)
        self.assertEqual(metadata["channels"], 1)
        self.assertEqual(metadata["sampleRate"], 48000)
        self.assertEqual(metadata["durationSeconds"], 0.25)
        self.assertEqual(metadata["revision"], self.project["revision"])
        self.assertEqual(metadata["revisionAfter"], self.project["revision"])
        self.assertEqual(metadata["renderAllocations"], 0)

    def test_analyze_reads_220_hz_peak_half(self):
        analysis = support.assert_ok(
            self, self.client.post(
                f"/projects/{self.project['sessionId']}/analyze",
                {"durationSeconds": 0.25, "channels": 1}),
            context="analyze")
        self.assertEqual(analysis["frames"], 12000)
        self.assertEqual(analysis["channels"], 1)
        self.assertEqual(analysis["sampleRate"], 48000)
        self.assertAlmostEqual(analysis["frequencyEstimateHz"], 220.0, places=6)
        self.assertAlmostEqual(analysis["peak"], 0.5, places=6)
        self.assertAlmostEqual(analysis["peakDbfs"], -6.0206, places=3)
        self.assertEqual(analysis["renderAllocations"], 0)
        self.assertEqual(analysis["wavSha256"], support.PLAIN_WAV_SHA256)
        self.assertEqual(analysis["revision"], self.project["revision"])

        # Independent PCM cross-check of the reported peak.
        rate, channels, frames, samples = support.pcm16_samples(
            self.render(self.project["sessionId"],
                        durationSeconds=0.25, channels=1).body)
        self.assertEqual((rate, channels, frames), (48000, 1, 12000))
        peak = max(abs(value) for value in samples) / 32768.0
        self.assertAlmostEqual(peak, 0.5, delta=1 / 32768.0)

    def test_save_relative_path_reopen_and_rerender(self):
        session_id = self.project["sessionId"]
        name = "plain-http.soundgraph.json"
        save_response = self.client.post(
            f"/projects/{session_id}/save", {"path": name})
        saved = support.assert_ok(self, save_response, context="save")
        support.assert_headers(self, save_response, revision=self.project["revision"])

        target = self.sessions_dir / name
        self.assertTrue(target.is_file(),
                        "a relative save path must resolve inside ANAE_SESSIONS_DIR")
        self.assertEqual(Path(saved["path"]).resolve(), target.resolve())
        self.assertEqual(saved["bytes"], target.stat().st_size)
        self.assertEqual(saved["sha256"], support.file_sha256(target))
        self.assertEqual(saved["revision"], self.project["revision"])

        document = json.loads(target.read_text(encoding="utf-8"))
        self.assertEqual(document["format"], "anae-project")
        self.assertEqual(document["fileVersion"], 4)
        self.assertEqual(document["graph"]["revision"], 2)
        self.assertEqual(document["graph"]["nodes"][1]["parameters"], {"gain": 0.5})

        opened = self.open_fixture(name)
        self.assertEqual(opened["revision"], self.project["revision"],
                         "reopening restores the saved graph revision")
        self.assertEqual(opened["graphId"], "http-plain")
        self.assertEqual(opened["path"], str(target.resolve()))

        reopened_graph = self.graph(opened["sessionId"])["graph"]
        original_graph = self.graph(session_id)["graph"]
        self.assertEqual(reopened_graph, original_graph,
                         "reopening must reproduce the same graph")
        self.assertEqual(opened["diagnostics"]["diagnostics"], [],
                         "the saved project must reopen without diagnostics")

        rerendered = self.render(opened["sessionId"],
                                 durationSeconds=0.25, channels=1)
        support.assert_wav(self, rerendered, context="reopened render")
        self.assertEqual(support.sha256_bytes(rerendered.body),
                         support.PLAIN_WAV_SHA256,
                         "a reopened project must render the identical WAV sha")
        support.assert_headers(self, rerendered, revision=self.project["revision"],
                               wav_sha256=support.PLAIN_WAV_SHA256, frames=12000,
                               require_no_store=False)

    def test_built_graph_equals_the_accepted_plain_fixture(self):
        fixture = support.fixture_document(support.PLAIN_FIXTURE)
        built = self.graph(self.project["sessionId"])
        self.assertEqual(self.project["revision"]["graphRevision"],
                         fixture["graph"]["revision"])
        self.assertEqual(support.graph_without_identity(built["graph"]),
                         support.graph_without_identity(fixture["graph"]),
                         "the HTTP-built reference project must equal the accepted "
                         "fixture apart from its graphId")

        # The accepted fixture itself renders the same known digest.
        opened = self.open_fixture(support.PLAIN_FIXTURE)
        self.assertEqual(opened["revision"]["graphRevision"], support.PLAIN_REVISION)
        rendered = self.render(opened["sessionId"],
                               durationSeconds=0.25, channels=1)
        support.assert_wav(self, rendered, context="fixture render")
        self.assertEqual(support.sha256_bytes(rendered.body),
                         support.PLAIN_WAV_SHA256)


def response_sha_header(response: support.ApiResponse) -> str:
    return response.headers["x-anae-wav-sha256"]


if __name__ == "__main__":
    unittest.main(verbosity=2)
