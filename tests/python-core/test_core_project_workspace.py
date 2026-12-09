"""v4 project handling and atomic graph+definition transactions (M2.5-04).

The exhaustive replay against the accepted TypeScript implementation lives in
``work/m2-5-soundgraph-migration/check-project.py`` and ``check-workspace.py``.
This module guards the acceptance-critical behaviours in the normal test run.
"""

from __future__ import annotations

import copy
import unittest

import support

from anae_core import authoring, project_v4, workspace

V4_PILOT = "handoff/v4-pilot.soundgraph.json"
PLAN_MIX = "handoff/m2r10-plan-mix-v4.soundgraph.json"


def read_project(relative: str) -> dict:
    return copy.deepcopy(support.project_fixture(relative))


def project_text(project: dict) -> str:
    import json

    return json.dumps(project)


def call_node(definition: dict, node_id: str = "call", parameters: dict | None = None) -> dict:
    created = authoring.subgraph_call_node(
        definition, {"id": node_id, "layerId": "main", "parameters": parameters or {}})
    if not created["ok"]:
        raise AssertionError(created["error"])
    return created["value"]


def source_definition(definition_id: str = "anae.subgraph.m04-ws", version: str = "0.1.0") -> dict:
    def endpoint(node_id: str) -> dict:
        return {"nodeId": node_id, "portId": "audioOut"}

    return {
        "schemaVersion": "0.2.0",
        "id": definition_id,
        "version": version,
        "description": "Leaf source",
        "inputs": [],
        "outputs": [{"id": "audioOut", "kind": "audio", "source": endpoint("level")}],
        "parameters": [{
            "id": "pitch", "description": "Pitch", "unit": "Hz",
            "minimum": 20, "maximum": 8000, "default": 330, "automatable": True,
            "targets": [{"nodeId": "osc", "parameterId": "frequency",
                         "kind": "parameter", "offset": 0, "scale": 1}],
        }],
        "nodes": [
            {"id": "osc", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
             "parameters": {"frequency": 330}},
            {"id": "level", "moduleId": "anae.gain", "moduleVersion": "0.1.0",
             "parameters": {"gain": 0.5}},
        ],
        "connections": [{"id": "osc-level", "from": {"nodeId": "osc", "portId": "audioOut"},
                         "to": {"nodeId": "level", "portId": "audioIn"}}],
    }


def document_for(definition: dict, graph_id: str = "m04-workspace") -> dict:
    graph = {
        "schemaVersion": "0.2.0", "graphId": graph_id, "revision": 0, "seed": 42,
        "layers": [{"id": "main", "name": "Main", "locked": False}],
        "nodes": [call_node(definition)],
        "connections": [], "timeline": [],
        "output": {"nodeId": "call", "portId": "audioOut"},
    }
    return {
        "graph": graph,
        "subgraphDefinitions": [copy.deepcopy(definition)],
        "assets": [], "layout": {}, "nodeNames": {}, "sampleBindings": {},
        "definitionLayouts": {},
    }


def edit(edit_id: str, operations: list, graph_revision: int = 0,
         definition_revision: int = 0) -> dict:
    return {"editId": edit_id, "expectedGraphRevision": graph_revision,
            "expectedDefinitionRevision": definition_revision, "operations": operations}


class ProjectReadWriteTests(unittest.TestCase):
    def test_a_v4_project_parses_and_reports_no_diagnostics(self):
        project = read_project(PLAN_MIX)
        parsed = project_v4.parse_v4_project(project_text(project))
        self.assertTrue(parsed["ok"], parsed.get("error"))
        value = parsed["value"]
        self.assertEqual(value["project"]["format"], "anae-project")
        self.assertEqual(value["project"]["fileVersion"], 4)
        self.assertEqual(value["diagnostics"], [])

    def test_round_trip_preserves_the_project_fields(self):
        project = read_project(PLAN_MIX)
        parsed = project_v4.parse_v4_project(project_text(project))
        document = project_v4.v4_project_to_document(parsed["value"]["project"])
        serialized = project_v4.serialize_v4_project(document, support.module_catalog())
        self.assertTrue(serialized["ok"], serialized.get("error"))
        reread = project_v4.parse_v4_project(serialized["value"]["text"]
                                            if isinstance(serialized["value"], dict) else serialized["value"])
        self.assertTrue(reread["ok"])
        self.assertEqual(reread["value"]["project"]["graph"], project["graph"])
        self.assertEqual(len(reread["value"]["project"]["subgraphDefinitions"]),
                         len(project["subgraphDefinitions"]))

    def test_saving_keeps_the_legacy_definition_format(self):
        project = read_project(V4_PILOT)
        parsed = project_v4.parse_v4_project(project_text(project))
        document = project_v4.v4_project_to_document(parsed["value"]["project"])

        preserved = project_v4.preserved_definitions(document)

        self.assertEqual(len(preserved), 1)
        self.assertEqual(preserved[0]["schemaVersion"], "0.1.0")
        self.assertIn("output", preserved[0])
        self.assertNotIn("source", preserved[0]["outputs"][0])

    def test_explicit_migration_normalizes_the_definition(self):
        project = read_project(V4_PILOT)
        parsed = project_v4.parse_v4_project(project_text(project))
        document = project_v4.v4_project_to_document(parsed["value"]["project"])

        migrated = project_v4.migrate_document_definitions(document)

        definitions = project_v4.preserved_definitions(migrated)
        self.assertEqual(definitions[0]["schemaVersion"], "0.2.0")
        self.assertNotIn("output", definitions[0])
        self.assertIn("source", definitions[0]["outputs"][0])

    def test_definition_layouts_survive_the_round_trip(self):
        project = read_project(PLAN_MIX)
        project["definitionLayouts"] = {
            f"{project['subgraphDefinitions'][0]['id']}@{project['subgraphDefinitions'][0]['version']}":
                {"osc": {"x": 12, "y": 34}},
        }
        parsed = project_v4.parse_v4_project(project_text(project))
        self.assertTrue(parsed["ok"], parsed.get("error"))
        document = project_v4.v4_project_to_document(parsed["value"]["project"])
        self.assertIn("definitionLayouts", document)

    def test_a_malformed_project_is_rejected(self):
        for text in ('{"format":"anae-project"}', "not json", '{"format":"other","fileVersion":4}'):
            result = project_v4.parse_v4_project(text)
            self.assertFalse(result["ok"], text)

    def test_sample_resolution_reads_only_embedded_bytes(self):
        import base64
        import hashlib

        project = read_project(V4_PILOT)
        resolved = project_v4.resolve_v4_project_assets(project)
        self.assertTrue(resolved["ok"], resolved.get("error"))
        value = resolved["value"]
        self.assertEqual(len(value["assets"]), 1)

        declared = project["assets"][0]["assetId"]
        content = hashlib.sha256(base64.b64decode(project["assets"][0]["bytes"])).hexdigest()
        self.assertEqual(declared, content)
        self.assertEqual(value["assets"][0]["assetId"], declared)
        self.assertIn(declared, value["byDeclaredId"])
        self.assertIn(declared, value["byContentId"])

    def test_a_missing_sample_is_reported_the_same_in_a_cold_and_warm_session(self):
        project = read_project(V4_PILOT)
        cold = project_v4.resolve_v4_project_samples(project, {})
        again = project_v4.resolve_v4_project_samples(project, {})
        warm = project_v4.resolve_v4_project_samples(
            project, {"unrelated": {"assetId": "unrelated", "handle": 7}})
        self.assertEqual(cold, again)
        self.assertEqual(cold, warm)


class WorkspaceTransactionTests(unittest.TestCase):
    def create(self, document: dict | None = None, options: dict | None = None):
        definition = source_definition()
        document = document if document is not None else document_for(definition)
        options = dict(options or {})
        options.setdefault("modules", support.module_catalog())
        created = workspace.create_subgraph_workspace(document, options)
        self.assertTrue(created["ok"], created.get("error"))
        return created["value"]

    def test_a_presentation_edit_commits_in_place(self):
        instance = self.create()
        before = instance.revision()
        definition = instance.definitions()[0]

        result = instance.commit(edit("describe", [{
            "type": "definition.edit", "id": definition["id"],
            "version": definition["version"],
            "edits": [{"type": "description.set", "description": "In place"}],
        }]))

        self.assertTrue(result["ok"], result.get("error"))
        after = instance.revision()
        self.assertEqual(after["graphRevision"], before["graphRevision"])
        self.assertEqual(after["definitionRevision"], before["definitionRevision"] + 1)

    def test_a_structural_edit_on_a_called_version_is_rejected(self):
        instance = self.create()
        definition = instance.definitions()[0]
        before = instance.snapshot()

        result = instance.commit(edit("break", [{
            "type": "definition.edit", "id": definition["id"],
            "version": definition["version"],
            "edits": [{"type": "output.source.set", "portId": "audioOut",
                       "source": {"nodeId": "osc", "portId": "audioOut"}}],
        }]))

        self.assertFalse(result["ok"])
        self.assertEqual(result["error"]["code"], "LOCKED_SCOPE")
        self.assertEqual(instance.snapshot(), before)

    def test_a_failed_batch_leaves_the_document_unchanged(self):
        instance = self.create()
        definition = instance.definitions()[0]
        before = instance.snapshot()

        result = instance.commit(edit("bad-graph", [{
            "type": "graph.apply", "command": {
                "schemaVersion": "0.2.0", "type": "graph.apply",
                "graphId": "m04-workspace", "commandId": "c1", "expectedRevision": 0,
                "operations": [{"type": "parameter.set", "nodeId": "ghost",
                                "parameterId": "pitch", "value": 1}],
            },
        }]))

        self.assertFalse(result["ok"])
        self.assertEqual(instance.snapshot(), before)
        self.assertIsNone(instance.last_document_commit())

    def test_preflight_does_not_publish(self):
        instance = self.create()
        definition = instance.definitions()[0]
        before = instance.snapshot()

        result = instance.preflight(edit("preview", [{
            "type": "definition.edit", "id": definition["id"],
            "version": definition["version"],
            "edits": [{"type": "description.set", "description": "Preview"}],
        }]))

        self.assertTrue(result["ok"], result.get("error"))
        self.assertEqual(instance.snapshot(), before)

    def test_a_retry_returns_the_stored_receipt(self):
        instance = self.create()
        definition = instance.definitions()[0]
        request = edit("once", [{
            "type": "definition.edit", "id": definition["id"],
            "version": definition["version"],
            "edits": [{"type": "description.set", "description": "Once"}],
        }])
        first = instance.commit(copy.deepcopy(request))
        self.assertTrue(first["ok"], first.get("error"))

        replay = instance.commit(copy.deepcopy(request))

        self.assertTrue(replay["ok"], replay.get("error"))
        self.assertTrue(replay["value"].get("replayed"))
        self.assertEqual(replay["value"]["receipt"], first["value"]["receipt"])

    def test_a_reused_edit_id_with_new_content_is_rejected(self):
        instance = self.create()
        definition = instance.definitions()[0]
        first = edit("reuse", [{
            "type": "definition.edit", "id": definition["id"],
            "version": definition["version"],
            "edits": [{"type": "description.set", "description": "One"}],
        }])
        self.assertTrue(instance.commit(copy.deepcopy(first))["ok"])

        second = edit("reuse", [{
            "type": "definition.edit", "id": definition["id"],
            "version": definition["version"],
            "edits": [{"type": "description.set", "description": "Two"}],
        }])
        result = instance.commit(second)

        self.assertFalse(result["ok"])
        self.assertEqual(result["error"]["code"], "INVALID_GRAPH")

    def test_undo_restores_content_and_advances_revisions(self):
        instance = self.create()
        definition = instance.definitions()[0]
        self.assertTrue(instance.commit(edit("change", [{
            "type": "definition.edit", "id": definition["id"],
            "version": definition["version"],
            "edits": [{"type": "description.set", "description": "Changed"}],
        }]))["ok"])
        changed = instance.revision()

        undone = instance.undo()

        self.assertTrue(undone["ok"], undone.get("error"))
        restored = instance.revision()
        self.assertEqual(restored["graphRevision"], changed["graphRevision"] + 1)
        self.assertEqual(restored["definitionRevision"], changed["definitionRevision"] + 1)
        self.assertEqual(instance.definitions()[0]["description"], "Leaf source")

    def test_undo_voids_edit_and_command_ids(self):
        instance = self.create()
        definition = instance.definitions()[0]
        request = edit("void-me", [{
            "type": "definition.edit", "id": definition["id"],
            "version": definition["version"],
            "edits": [{"type": "description.set", "description": "Voided"}],
        }])
        self.assertTrue(instance.commit(copy.deepcopy(request))["ok"])
        self.assertTrue(instance.undo()["ok"])

        replay = instance.commit(copy.deepcopy(request))

        self.assertFalse(replay["ok"])
        self.assertEqual(replay["error"]["code"], "INVALID_GRAPH")

    def test_a_second_undo_has_nothing_to_restore(self):
        instance = self.create()
        definition = instance.definitions()[0]
        self.assertTrue(instance.commit(edit("one", [{
            "type": "definition.edit", "id": definition["id"],
            "version": definition["version"],
            "edits": [{"type": "description.set", "description": "One"}],
        }]))["ok"])
        self.assertTrue(instance.undo()["ok"])
        self.assertEqual(instance.undo()["error"]["code"], "NOT_FOUND")


if __name__ == "__main__":
    unittest.main()
