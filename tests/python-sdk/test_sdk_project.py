"""Project create/edit/save/reopen and render round-trips (M2.5-07).

Two projects are exercised through the public SDK entry only:

1. a plain project created from nothing (sine -> gain -> output, parameter
   edit, save, reopen in a fresh ``Sdk``, identical revision/graph/WAV);
2. the accepted v4-pilot subgraph project: a public parameter
   (``pulse-a.pitchHz`` 550 -> 660) is edited through a graph command, then the
   project is saved, reopened in a fresh ``Sdk`` and rendered again.

The combined project (subgraph + public parameters + timeline events + embedded
sample) is built at test time in ``support.py`` and checked for save/reopen
stability. Render assertions skip cleanly when the native DLL is absent; the
editing/project-IO assertions keep running without it.
"""

from __future__ import annotations

import unittest

import support

from anae_sdk import unwrap

PLAIN_DURATION = 0.25
PLAIN_RENDER = {"duration_seconds": PLAIN_DURATION, "sample_rate": 48000,
                "block_frames": 128, "channels": 1, "seed": 42}
V4_RENDER = {"duration_seconds": 0.5, "sample_rate": 48000,
             "block_frames": 128, "channels": 2, "seed": 42}


def _pulse_parameters(graph: dict) -> dict:
    node = next(entry for entry in graph["nodes"] if entry["id"] == "pulse-a")
    return dict(node.get("parameters") or {})


class PlainProjectTests(unittest.TestCase):
    def test_create_edit_save_reopen_roundtrip(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = unwrap(sdk.create_project(support.PLAIN_GRAPH_ID, seed=42))
        self.assertEqual(session.revision(),
                         {"graphId": support.PLAIN_GRAPH_ID, "graphRevision": 0,
                          "definitionRevision": 0})
        applied = support.assert_ok(
            self, session.apply_operations(support.plain_operations(),
                                           command_id="plain-build"),
            "build plain graph")
        self.assertEqual(session.revision()["graphRevision"], 1)
        support.assert_ok(
            self, session.apply_operations(
                [{"type": "parameter.set", "nodeId": "amp",
                  "parameterId": "gain", "value": 0.5}],
                command_id="plain-gain"),
            "set gain")
        self.assertEqual(session.revision()["graphRevision"], 2)
        graph = session.read_graph()
        self.assertEqual([node["id"] for node in graph["nodes"]], ["osc", "amp"])
        self.assertEqual(graph["output"], {"nodeId": "amp", "portId": "audioOut"})
        gain = next(node for node in graph["nodes"] if node["id"] == "amp")
        self.assertEqual(gain["parameters"]["gain"], 0.5)

        workspace = support.temp_dir(self)
        project_path = workspace / "plain.soundgraph.json"
        saved = support.assert_ok(self, session.save(project_path), "save plain project")
        self.assertTrue(project_path.exists())
        self.assertEqual(saved["bytes"], project_path.stat().st_size)
        self.assertEqual(saved["sha256"],
                         support.sha256_bytes(project_path.read_bytes()))
        self.assertEqual(saved["revision"], session.revision())
        self.assertEqual(saved["diagnostics"], [])

        # A different Sdk value (fresh process analogue) opens the saved file.
        fresh_sdk = support.new_sdk()
        self.addCleanup(fresh_sdk.close)
        reopened = support.assert_ok(self, fresh_sdk.open_project(project_path),
                                     "reopen plain project")
        self.assertEqual(reopened.path, str(project_path))
        self.assertEqual(reopened.revision(), session.revision(),
                         "the graph revision is durable in the project file")
        self.assertEqual(reopened.read_graph(), session.read_graph())
        self.assertEqual(reopened.definitions(), session.definitions())
        self.assertEqual(support.assert_ok(self, reopened.diagnostics(),
                                           "reopen diagnostics")["diagnostics"], [])

        if not support.HAS_LIBRARY:
            self.skipTest(f"native library not built at {support.LIBRARY}")
        rendered = support.assert_ok(self, session.render(**PLAIN_RENDER),
                                     "render plain project")
        self.assertEqual(rendered["frames"], 12000)
        self.assertEqual(rendered["wavBytes"], 44 + 12000 * 2)
        self.assertEqual(rendered["renderAllocations"], 0)
        reopened_render = support.assert_ok(self, reopened.render(**PLAIN_RENDER),
                                            "render reopened project")
        self.assertEqual(reopened_render["wavSha256"], rendered["wavSha256"])
        self.assertEqual(reopened_render["wav"], rendered["wav"])
        self.assertEqual(reopened_render["frames"], rendered["frames"])

        exported_path = workspace / "plain.wav"
        exported = support.assert_ok(self, reopened.export(exported_path, **PLAIN_RENDER),
                                     "export reopened project")
        self.assertEqual(exported_path.read_bytes(), rendered["wav"])
        self.assertEqual(exported["sha256"], rendered["wavSha256"])

    def test_save_is_atomic_and_does_not_leave_temporary_files(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = support.plain_session(self, sdk)
        workspace = support.temp_dir(self)
        project_path = workspace / "atomic.soundgraph.json"
        support.assert_ok(self, session.save(project_path), "first save")
        first_bytes = project_path.read_bytes()
        support.assert_ok(self, session.save(project_path), "second save")
        self.assertEqual(project_path.read_bytes(), first_bytes)
        leftovers = [path.name for path in workspace.iterdir()
                     if path.name != project_path.name]
        self.assertEqual(leftovers, [], "save must not leave temporary files behind")


class V4PilotProjectTests(unittest.TestCase):
    def test_open_pilot_reports_revision_diagnostics_and_public_parameters(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = support.assert_ok(self, sdk.open_project(support.V4_PILOT_PATH),
                                    "open v4-pilot")
        self.assertEqual(session.revision(),
                         {"graphId": "plan-subgraph-mix", "graphRevision": 8,
                          "definitionRevision": 0})
        diagnostics = support.assert_ok(self, session.diagnostics(), "diagnostics")
        self.assertEqual(diagnostics["diagnostics"], [])
        self.assertEqual(diagnostics["revision"], session.revision())
        definitions = session.definitions()
        self.assertEqual([(entry["id"], entry["version"]) for entry in definitions],
                         [("anae.subgraph.energy-pulse", "0.1.0")])
        # The v4-pilot definition keeps its accepted 0.1.0 shape, where the
        # public parameters live under "parameters"; a normalized 0.2.0+
        # definition exposes the same list as "publicParameters".
        public_parameters = (definitions[0].get("publicParameters")
                             or definitions[0].get("parameters") or [])
        self.assertEqual({item["id"] for item in public_parameters},
                         {"pitchHz", "intensity"})
        self.assertEqual(_pulse_parameters(session.read_graph()),
                         {"pitchHz": 550, "intensity": 0.4})
        samples = support.assert_ok(self, session.samples(), "samples")
        self.assertEqual(len(samples["assets"]), 1)
        self.assertEqual(samples["assets"][0]["assetId"],
                         "d7e7efcaa17d7e83011137dc81ca4312eb350334adf0c73b777fe81830c9536c")
        self.assertEqual(list(samples["sampleBindings"]), ["sample-main"])
        expanded = support.assert_ok(self, session.expand(), "expand pilot")
        expanded_modules = {node["moduleId"] for node in expanded["graph"]["nodes"]}
        self.assertNotIn("anae.subgraph.energy-pulse", expanded_modules,
                         "expand() resolves the subgraph call into leaf modules")
        query = support.assert_ok(self, session.graph_query(), "graph_query")
        self.assertEqual(query["revision"], session.revision())
        pulse = next(node for node in query["graph"]["nodes"] if node["id"] == "pulse-a")
        self.assertEqual(pulse["parameters"]["pitchHz"], 550)
        self.assertEqual(len(query["definitions"]), 1)

    def test_public_parameter_edit_survives_save_and_fresh_reopen(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = support.assert_ok(self, sdk.open_project(support.V4_PILOT_PATH),
                                    "open v4-pilot")
        baseline_revision = session.revision()
        support.assert_ok(
            self, session.apply_operations(
                [{"type": "parameter.set", "nodeId": "pulse-a",
                  "parameterId": "pitchHz", "value": 660}],
                command_id="pilot-pitch"),
            "edit public parameter")
        edited_revision = session.revision()
        self.assertEqual(edited_revision["graphId"], baseline_revision["graphId"])
        self.assertEqual(edited_revision["graphRevision"],
                         baseline_revision["graphRevision"] + 1)
        self.assertEqual(edited_revision["definitionRevision"],
                         baseline_revision["definitionRevision"])
        edited_graph = session.read_graph()
        self.assertEqual(_pulse_parameters(edited_graph)["pitchHz"], 660)
        self.assertEqual(_pulse_parameters(edited_graph)["intensity"], 0.4)

        workspace = support.temp_dir(self)
        project_path = workspace / "pilot.soundgraph.json"
        saved = support.assert_ok(self, session.save(project_path), "save v4-pilot")
        self.assertEqual(saved["revision"], edited_revision)

        fresh_sdk = support.new_sdk()
        self.addCleanup(fresh_sdk.close)
        reopened = support.assert_ok(self, fresh_sdk.open_project(project_path),
                                     "reopen edited v4-pilot")
        self.assertEqual(reopened.revision(), edited_revision,
                         "graph revision is preserved across a fresh reopen")
        self.assertEqual(_pulse_parameters(reopened.read_graph())["pitchHz"], 660)
        self.assertEqual(reopened.read_graph(), edited_graph)
        self.assertEqual(reopened.definitions(), session.definitions(),
                         "subgraph definitions survive the save/reopen round-trip")
        reopened_diagnostics = support.assert_ok(self, reopened.diagnostics(),
                                                 "reopened diagnostics")
        self.assertEqual(reopened_diagnostics["diagnostics"], [])
        samples = support.assert_ok(self, reopened.samples(), "reopened samples")
        self.assertEqual(len(samples["assets"]), 1,
                         "the embedded sample asset is durable in the project file")

        if not support.HAS_LIBRARY:
            self.skipTest(f"native library not built at {support.LIBRARY}")
        baseline_render = support.assert_ok(self, session.render(**V4_RENDER),
                                            "render edited pilot")
        self.assertEqual(baseline_render["revision"], edited_revision)
        reopened_render = support.assert_ok(self, reopened.render(**V4_RENDER),
                                            "render reopened pilot")
        self.assertEqual(reopened_render["wav"], baseline_render["wav"])
        self.assertEqual(reopened_render["wavSha256"], baseline_render["wavSha256"])
        self.assertEqual(reopened_render["renderAllocations"], 0)
        # The pitch edit must be audible, i.e. change the rendered bytes.
        prior = support.v4_pilot_document()  # original fixture, 550 Hz
        unedited = support.assert_ok(
            self, sdk.open_project_text(
                support.v4_pilot_text(), path=str(support.V4_PILOT_PATH)),
            "open unedited pilot")
        unedited_render = support.assert_ok(self, unedited.render(**V4_RENDER),
                                            "render unedited pilot")
        self.assertNotEqual(edited_graph, support.v4_pilot_document()["graph"])
        self.assertNotEqual(baseline_render["wavSha256"],
                            unedited_render["wavSha256"],
                            "changing pulse-a.pitchHz must change the audio")
        del prior

    def test_combined_project_save_and_reopen(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = support.open_combined_project(sdk)
        self.assertEqual(session.revision()["graphRevision"], 8)
        self.assertEqual(len(session.definitions()), 1)
        self.assertEqual(len(support.assert_ok(self, session.samples(),
                                               "combined samples")["assets"]), 1)
        timeline = session.read_graph()["timeline"]
        self.assertEqual([(event["id"], event["type"], event["timeSeconds"])
                          for event in timeline],
                         [("gate-open", "trigger", 0.05),
                          ("gate-close", "trigger", 0.3)])
        self.assertEqual(session.read_graph()["output"],
                         {"nodeId": "gate", "portId": "audioOut"})
        diagnostics = support.assert_ok(self, session.diagnostics(),
                                        "combined diagnostics")
        self.assertEqual(diagnostics["diagnostics"], [])

        workspace = support.temp_dir(self)
        project_path = workspace / "combined.soundgraph.json"
        saved = support.assert_ok(self, session.save(project_path),
                                  "save combined project")
        self.assertEqual(saved["revision"], session.revision())
        fresh_sdk = support.new_sdk()
        self.addCleanup(fresh_sdk.close)
        reopened = support.assert_ok(self, fresh_sdk.open_project(project_path),
                                     "reopen combined project")
        self.assertEqual(reopened.revision(), session.revision())
        self.assertEqual(reopened.read_graph(), session.read_graph())
        self.assertEqual(reopened.definitions(), session.definitions())
        self.assertEqual(reopened.assets(), session.assets())

        if not support.HAS_LIBRARY:
            self.skipTest(f"native library not built at {support.LIBRARY}")
        rendered = support.assert_ok(self, session.render(**dict(V4_RENDER, channels=1)),
                                     "render combined")
        reopened_render = support.assert_ok(
            self, reopened.render(**dict(V4_RENDER, channels=1)), "render reopened combined")
        self.assertEqual(rendered["wavSha256"], support.COMBINED_MONO_WAV_SHA256)
        self.assertEqual(reopened_render["wav"], rendered["wav"])
        windows = support.gate_windows(rendered["wav"], channels=1)
        for key, expected in support.COMBINED_GATE_WINDOWS.items():
            self.assertAlmostEqual(windows[key], expected, places=6,
                                   msg=f"gate window {key}: {windows}")


if __name__ == "__main__":
    unittest.main()
