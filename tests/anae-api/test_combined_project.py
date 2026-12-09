"""Combined fixture project over HTTP: subgraph + public parameters + timeline +
embedded sample (M2.5-08).

The fixture is opened through the service and rendered as a 0.5 s stereo WAV; the
digest must be byte-identical to a render of the same file obtained through the
Python SDK directly (``anae_sdk.open_project`` + ``render`` with the same
options). Events after open/edit must show ``project.opened`` and
``graph.committed``.

Acceptance: ``python -B -m unittest discover -s tests/anae-api -v`` from the
migration worktree root (see ``support.py``).
"""

from __future__ import annotations

import unittest

import support

COMBINED_NODE_IDS = ["pulse-a", "pulse-b", "pan-a", "pan-b", "mix",
                     "sample-main", "gate-main"]


class CombinedProjectTests(support.ApiTestCase):
    """The accepted combined project (subgraph + public params + sample + timeline)."""

    def test_open_fixture_exposes_subgraph_timeline_and_sample(self):
        opened = self.open_fixture(support.COMBINED_FIXTURE)
        self.assertEqual(opened["graphId"], "plan-subgraph-mix")
        self.assertEqual(opened["revision"], {"graphId": "plan-subgraph-mix",
                                              "graphRevision": support.COMBINED_REVISION,
                                              "definitionRevision": 0})
        self.assertTrue(opened["path"].endswith(support.COMBINED_FIXTURE))
        self.assertEqual(opened["diagnostics"]["diagnostics"], [])

        graph = self.graph(opened["sessionId"])
        value = graph["graph"]
        self.assertEqual([node["id"] for node in value["nodes"]], COMBINED_NODE_IDS)
        self.assertEqual(len(value["connections"]), 6)
        self.assertEqual(value["output"], {"nodeId": "gate-main", "portId": "audioOut"})
        self.assertEqual(
            [(event["id"], event["timeSeconds"], event["target"]["nodeId"])
             for event in value["timeline"]],
            [("gate-open", 0.05, "gate-main"), ("gate-close", 0.3, "gate-main")])
        # The 28 production modules plus the fixture's document subgraph definition.
        module_keys = {(module["id"], module["version"])
                       for module in graph["modules"]}
        self.assertEqual(len(module_keys), support.MODULE_COUNT + 1)
        self.assertIn(("anae.subgraph.energy-pulse", "0.1.0"), module_keys)

        info = support.assert_ok(self, self.client.get(
            f"/projects/{opened['sessionId']}"), context="combined project info")
        snapshot = info["snapshot"]
        self.assertEqual(len(snapshot["subgraphDefinitions"]), 1)
        definition = snapshot["subgraphDefinitions"][0]
        self.assertEqual((definition["id"], definition["version"]),
                         ("anae.subgraph.energy-pulse", "0.1.0"))
        self.assertEqual([parameter["id"] for parameter in definition["parameters"]],
                         ["pitchHz", "intensity"])
        self.assertEqual(len(snapshot["assets"]), 1)
        self.assertEqual(info["diagnostics"]["diagnostics"], [])

        samples = info["samples"]
        assets = samples["assets"]
        self.assertEqual(len(assets), 1)
        asset = assets[0]
        fixture = support.fixture_document(support.COMBINED_FIXTURE)
        expected_asset = fixture["assets"][0]
        self.assertEqual(asset["assetId"], expected_asset["assetId"])
        self.assertEqual(asset["name"], "quiet-tone.wav")
        self.assertEqual(asset["mimeType"], "audio/wav")
        self.assertEqual(asset["sampleRate"], 48000)
        self.assertAlmostEqual(asset["durationSeconds"], 0.5, places=6)
        self.assertEqual(asset["channels"], 1)
        self.assertIn("sample-main", samples["sampleBindings"])

    def test_stereo_render_is_byte_identical_to_the_sdk_render(self):
        opened = self.open_fixture(support.COMBINED_FIXTURE)
        options = {"durationSeconds": 0.5, "channels": 2, "sampleRate": 48000}
        response = self.render(opened["sessionId"], **options)
        support.assert_wav(self, response, context="combined render")
        self.assertEqual(response.content_type, "audio/wav")
        support.assert_headers(self, response, revision=opened["revision"],
                               wav_sha256=support.COMBINED_WAV_SHA256,
                               frames=24000, require_no_store=False)

        http_sha = support.sha256_bytes(response.body)
        self.assertEqual(http_sha, support.COMBINED_WAV_SHA256)
        header = support.wav_header(response.body)
        self.assertEqual(header["channels"], 2)
        self.assertEqual(header["sampleRate"], 48000)
        self.assertEqual(header["bits"], 16)
        self.assertEqual(header["frames"], 24000)
        self.assertEqual(header["dataBytes"], 96000)
        self.assertEqual(header["bytes"], 96044)

        direct = support.sdk_render_project(
            self.sessions_dir, support.COMBINED_FIXTURE,
            duration_seconds=0.5, channels=2, sample_rate=48000)
        self.assertEqual(direct["revision"], opened["revision"])
        self.assertEqual(direct["frames"], 24000)
        self.assertEqual(direct["channels"], 2)
        self.assertEqual(direct["sampleRate"], 48000)
        self.assertEqual(direct["renderAllocations"], 0)
        self.assertEqual(direct["wavSha256"], http_sha,
                         "the SDK and the HTTP service must report the same WAV sha")
        self.assertEqual(direct["wav"], response.body,
                         "the HTTP render must be byte-identical to the SDK render")

    def test_render_metadata_and_analyze_sanity(self):
        opened = self.open_fixture(support.COMBINED_FIXTURE)
        metadata = support.assert_ok(
            self, self.client.post(
                f"/projects/{opened['sessionId']}/render/metadata",
                {"durationSeconds": 0.5, "channels": 2}),
            context="combined render metadata")
        for forbidden in ("samples", "wav", "plan", "pcm", "bytes", "wavData"):
            self.assertNotIn(forbidden, metadata)
        self.assertEqual(metadata["wavSha256"], support.COMBINED_WAV_SHA256)
        self.assertEqual(metadata["frames"], 24000)
        self.assertEqual(metadata["channels"], 2)
        self.assertEqual(metadata["durationSeconds"], 0.5)
        self.assertEqual(metadata["revision"], opened["revision"])
        self.assertEqual(metadata["revisionAfter"], opened["revision"])

        analysis = support.assert_ok(
            self, self.client.post(
                f"/projects/{opened['sessionId']}/analyze",
                {"durationSeconds": 0.5, "channels": 2}),
            context="combined analyze")
        self.assertEqual(analysis["frames"], 24000)
        self.assertEqual(analysis["channels"], 2)
        self.assertEqual(analysis["sampleRate"], 48000)
        self.assertEqual(analysis["renderAllocations"], 0)
        self.assertEqual(analysis["wavSha256"], support.COMBINED_WAV_SHA256)
        self.assertEqual(analysis["revision"], opened["revision"])

    def test_open_and_edit_publish_project_opened_and_graph_committed(self):
        opened = self.open_fixture(support.COMBINED_FIXTURE)
        session_id = opened["sessionId"]

        after_open = self.events(session_id)
        self.assertEqual(support.event_types(after_open), ["project.opened"])
        self.assertEqual(support.event_sequences(after_open), [1])
        self.assertEqual(after_open["lastSequence"], 1)
        self.assertEqual(after_open["revision"], opened["revision"])

        # A graph command over HTTP (subgraph public parameter) commits revision 11.
        response = self.command(session_id, [{
            "type": "parameter.set", "nodeId": "pulse-a",
            "parameterId": "pitchHz", "value": 550,
        }], command_id="combined-pitch")
        applied = support.assert_ok(self, response, context="combined command")
        self.assertEqual(applied["revision"]["graphRevision"], 11)
        support.assert_headers(self, response, revision=applied["revision"])

        after_command = self.events(session_id)
        self.assertEqual(support.event_types(after_command),
                         ["project.opened", "graph.committed"])
        self.assertEqual(support.event_sequences(after_command), [1, 2])
        self.assertEqual(after_command["lastSequence"], 2)
        committed = support.events_of_type(after_command, "graph.committed")[0]
        self.assertEqual(committed["payload"]["payload"]["commandId"],
                         "combined-pitch")
        self.assertEqual(committed["payload"]["taskId"], "combined-pitch")
        self.assertEqual(committed["revision"]["graphRevision"], 11)
        graph = self.graph(session_id)["graph"]
        pulse_a = next(node for node in graph["nodes"] if node["id"] == "pulse-a")
        self.assertEqual(pulse_a["parameters"]["pitchHz"], 550)

        # A document edit publishes project.committed; the graph command event stays.
        edit = support.assert_ok(self, self.client.post(
            f"/projects/{session_id}/edits",
            {"operations": [{"type": "metadata.set",
                             "layout": {"mix": {"x": 10, "y": 20}}}],
             "editId": "combined-layout",
             "expectedGraphRevision": 11,
             "expectedDefinitionRevision": 0}),
            context="combined edit")
        self.assertIs(edit["replayed"], False)
        self.assertEqual(edit["revision"]["definitionRevision"], 1)
        after_edit = self.events(session_id)
        self.assertEqual(support.event_types(after_edit),
                         ["project.opened", "graph.committed", "project.committed"])
        self.assertEqual(support.event_sequences(after_edit), [1, 2, 3])
        receipt = support.events_of_type(after_edit, "project.committed")[0]["payload"]
        self.assertEqual(receipt["editId"], "combined-layout")


if __name__ == "__main__":
    unittest.main(verbosity=2)
