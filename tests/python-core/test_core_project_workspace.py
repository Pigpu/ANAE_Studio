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


class DefinitionLayoutTransactionTests(unittest.TestCase):
    """M2.5-10d: the approved v4 ``definitionLayouts`` field through ``metadata.set``."""

    def create(self):
        definition = source_definition()
        created = workspace.create_subgraph_workspace(
            document_for(definition), {"modules": support.module_catalog()})
        self.assertTrue(created["ok"], created.get("error"))
        return created["value"], definition

    def layouts_of(self, instance) -> dict:
        return instance.snapshot()["definitionLayouts"]

    def test_metadata_set_writes_the_definition_layout(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        before = instance.revision()

        result = instance.commit(edit("layout", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": 12, "y": 34}}},
        }]))

        self.assertTrue(result["ok"], result.get("error"))
        self.assertEqual(self.layouts_of(instance), {key: {"osc": {"x": 12, "y": 34}}})
        after = instance.revision()
        self.assertEqual(after["graphRevision"], before["graphRevision"])
        self.assertEqual(after["definitionRevision"], before["definitionRevision"] + 1)
        self.assertEqual(instance.read_document()["definitionLayouts"],
                         {key: {"osc": {"x": 12, "y": 34}}})

    def test_an_unknown_definition_key_is_rejected_and_nothing_changes(self):
        instance, _ = self.create()
        before = instance.snapshot()

        result = instance.commit(edit("bad-key", [{
            "type": "metadata.set",
            "definitionLayouts": {"anae.subgraph.ghost@0.1.0": {"osc": {"x": 1, "y": 2}}},
        }]))

        self.assertFalse(result["ok"])
        self.assertEqual(result["error"]["code"], "INVALID_SCHEMA")
        self.assertEqual(result["error"]["path"],
                         "definitionLayouts.anae.subgraph.ghost@0.1.0")
        self.assertEqual(instance.snapshot(), before)

    def test_an_unknown_local_node_is_rejected_with_its_path(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        before = instance.snapshot()

        result = instance.commit(edit("bad-node", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"ghost": {"x": 1, "y": 2}}},
        }]))

        self.assertFalse(result["ok"])
        self.assertEqual(result["error"]["path"], f"definitionLayouts.{key}.ghost")
        self.assertEqual(instance.snapshot(), before)

    def test_a_non_finite_point_is_rejected(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        before = instance.snapshot()

        result = instance.commit(edit("bad-point", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": "left", "y": 2}}},
        }]))

        self.assertFalse(result["ok"])
        self.assertEqual(result["error"]["code"], "INVALID_SCHEMA")
        self.assertEqual(instance.snapshot(), before)

    def test_metadata_set_without_the_field_keeps_existing_layouts(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        self.assertTrue(instance.commit(edit("layout", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": 5, "y": 6}}},
        }]))["ok"])

        self.assertTrue(instance.commit(edit("names", [{
            "type": "metadata.set",
            "nodeNames": {"call": "Source"},
        }], definition_revision=1))["ok"])

        self.assertEqual(self.layouts_of(instance), {key: {"osc": {"x": 5, "y": 6}}})

    def test_undo_restores_the_previous_layout(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        self.assertTrue(instance.commit(edit("layout", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": 5, "y": 6}}},
        }]))["ok"])

        undone = instance.undo()

        self.assertTrue(undone["ok"], undone.get("error"))
        self.assertEqual(self.layouts_of(instance), {})

    def test_removing_a_definition_prunes_its_layout(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        self.assertTrue(instance.commit(edit("layout", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": 5, "y": 6}}},
        }]))["ok"])

        # The call node has to go first; the layout entry must not block removal.
        removed_call = instance.commit(edit("drop-call", [
            {"type": "graph.apply", "command": {
                "schemaVersion": "0.2.0", "type": "graph.apply",
                "graphId": "m04-workspace", "commandId": "drop-call",
                "expectedRevision": 0,
                "operations": [
                    {"type": "output.set", "output": None},
                    {"type": "node.remove", "nodeId": "call"},
                ],
            }},
        ], definition_revision=1))
        self.assertTrue(removed_call["ok"], removed_call.get("error"))

        result = instance.commit(edit("remove", [
            {"type": "definition.remove", "id": definition["id"],
             "version": definition["version"]},
        ], graph_revision=1, definition_revision=1))

        self.assertTrue(result["ok"], result.get("error"))
        self.assertEqual(self.layouts_of(instance), {})

    def test_the_layout_survives_a_v4_save_and_reopen(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        self.assertTrue(instance.commit(edit("layout", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": 7, "y": 8}}},
        }]))["ok"])

        serialized = project_v4.serialize_v4_project(
            instance.read_document(), support.module_catalog())
        self.assertTrue(serialized["ok"], serialized.get("error"))
        text = serialized["value"]["text"] if isinstance(serialized["value"], dict) else serialized["value"]
        self.assertIn("definitionLayouts", text)
        parsed = project_v4.parse_v4_project(text)
        self.assertTrue(parsed["ok"], parsed.get("error"))
        document = project_v4.v4_project_to_document(parsed["value"]["project"])
        self.assertEqual(document["definitionLayouts"], {key: {"osc": {"x": 7, "y": 8}}})


class DefinitionLayoutNumericBoundaryTests(unittest.TestCase):
    """M2.5-10f-01: every accepted write must leave a serialisable document.

    The first implementation checked ``x == x`` (NaN only), so ``inf`` and
    ``-inf`` were accepted, advanced the definition revision and only failed
    later in ``serialize_v4_project``. These tests pin the boundary: a rejected
    value must change nothing, and the next valid edit, save and undo must keep
    working.
    """

    def create(self):
        definition = source_definition()
        created = workspace.create_subgraph_workspace(
            document_for(definition), {"modules": support.module_catalog()})
        self.assertTrue(created["ok"], created.get("error"))
        return created["value"], definition

    def layouts_of(self, instance) -> dict:
        return instance.snapshot()["definitionLayouts"]

    def assert_layout_rejected(self, x, y):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        before_snapshot = instance.snapshot()
        before_revision = instance.revision()
        before_document = instance.read_document()

        result = instance.commit(edit("bad-point", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": x, "y": y}}},
        }]))

        self.assertFalse(result["ok"], f"({x!r}, {y!r}) was accepted")
        self.assertEqual(result["error"]["code"], "INVALID_SCHEMA")
        self.assertEqual(result["error"]["path"], f"definitionLayouts.{key}.osc")
        self.assertEqual(instance.snapshot(), before_snapshot)
        self.assertEqual(instance.revision(), before_revision)
        self.assertEqual(instance.read_document(), before_document)
        self.assertEqual(self.layouts_of(instance), {})

        # The rejected value must not have polluted the authoritative document:
        # a save still succeeds and a normal edit still commits afterwards.
        serialized = project_v4.serialize_v4_project(
            instance.read_document(), support.module_catalog())
        self.assertTrue(serialized["ok"], serialized.get("error"))
        follow_up = instance.commit(edit("after-reject", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": 4, "y": 5}}},
        }]))
        self.assertTrue(follow_up["ok"], follow_up.get("error"))
        self.assertEqual(self.layouts_of(instance), {key: {"osc": {"x": 4, "y": 5}}})

    def test_positive_infinity_x_is_rejected(self):
        self.assert_layout_rejected(float("inf"), 1.0)

    def test_positive_infinity_y_is_rejected(self):
        self.assert_layout_rejected(1.0, float("inf"))

    def test_negative_infinity_x_is_rejected(self):
        self.assert_layout_rejected(float("-inf"), 1.0)

    def test_negative_infinity_y_is_rejected(self):
        self.assert_layout_rejected(1.0, float("-inf"))

    def test_both_coordinates_infinite_is_rejected(self):
        self.assert_layout_rejected(float("inf"), float("-inf"))

    def test_nan_is_rejected(self):
        self.assert_layout_rejected(float("nan"), float("nan"))

    def test_boolean_coordinates_are_rejected(self):
        self.assert_layout_rejected(True, False)

    def test_none_coordinates_are_rejected(self):
        self.assert_layout_rejected(None, None)

    def test_string_coordinates_are_rejected(self):
        self.assert_layout_rejected("12", "34")

    def test_an_integer_beyond_the_double_range_is_rejected(self):
        self.assert_layout_rejected(10 ** 400, 1)

    def test_a_missing_coordinate_is_rejected(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        before = instance.snapshot()

        result = instance.commit(edit("missing-y", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": 1}}},
        }]))

        self.assertFalse(result["ok"])
        self.assertEqual(result["error"]["code"], "INVALID_SCHEMA")
        self.assertEqual(instance.snapshot(), before)

    def test_negative_finite_coordinates_are_accepted(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        result = instance.commit(edit("negative", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": -12.5, "y": -7}}},
        }]))
        self.assertTrue(result["ok"], result.get("error"))
        self.assertEqual(self.layouts_of(instance), {key: {"osc": {"x": -12.5, "y": -7}}})

    def test_only_the_last_node_of_a_group_may_be_the_rejected_one(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        before = instance.snapshot()

        result = instance.commit(edit("last-bad", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {
                "osc": {"x": 1, "y": 2},
                "level": {"x": 3, "y": float("inf")},
            }},
        }]))

        self.assertFalse(result["ok"])
        self.assertEqual(result["error"]["path"], f"definitionLayouts.{key}.level")
        self.assertEqual(instance.snapshot(), before)

    def test_a_mixed_transaction_rolls_back_completely(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        before_snapshot = instance.snapshot()
        before_revision = instance.revision()

        result = instance.commit(edit("mixed", [
            {"type": "metadata.set", "nodeNames": {"call": "Renamed"}},
            {"type": "metadata.set",
             "definitionLayouts": {key: {"osc": {"x": float("-inf"), "y": 0}}}},
        ]))

        self.assertFalse(result["ok"])
        self.assertEqual(result["error"]["code"], "INVALID_SCHEMA")
        self.assertEqual(instance.snapshot(), before_snapshot)
        self.assertEqual(instance.revision(), before_revision)

    def test_an_undo_record_is_not_polluted_by_a_rejected_write(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        self.assertTrue(instance.commit(edit("first", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": 9, "y": 9}}},
        }]))["ok"])

        rejected = instance.commit(edit("bad", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": float("inf"), "y": 9}}},
        }], definition_revision=1))
        self.assertFalse(rejected["ok"])

        undone = instance.undo()
        self.assertTrue(undone["ok"], undone.get("error"))
        self.assertEqual(self.layouts_of(instance), {})

    def test_a_rejected_write_keeps_the_project_reloadable(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        self.assertTrue(instance.commit(edit("layout", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": 2, "y": 3}}},
        }]))["ok"])
        self.assertFalse(instance.commit(edit("bad", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": 2, "y": float("-inf")}}},
        }], definition_revision=1))["ok"])

        serialized = project_v4.serialize_v4_project(
            instance.read_document(), support.module_catalog())
        self.assertTrue(serialized["ok"], serialized.get("error"))
        text = serialized["value"]["text"] if isinstance(serialized["value"], dict) else serialized["value"]
        parsed = project_v4.parse_v4_project(text)
        self.assertTrue(parsed["ok"], parsed.get("error"))
        document = project_v4.v4_project_to_document(parsed["value"]["project"])
        self.assertEqual(document["definitionLayouts"], {key: {"osc": {"x": 2, "y": 3}}})


class WorkspaceHistoryTests(unittest.TestCase):
    """M2.5-10f-02: one ordered history for graph and document operations."""

    def create(self):
        definition = source_definition()
        created = workspace.create_subgraph_workspace(
            document_for(definition), {"modules": support.module_catalog()})
        self.assertTrue(created["ok"], created.get("error"))
        return created["value"], definition

    def command(self, instance, command_id: str, operations: list, revision: int = 0) -> dict:
        return instance.apply_graph({
            "schemaVersion": "0.2.0", "type": "graph.apply", "graphId": "m04-workspace",
            "commandId": command_id, "expectedRevision": revision, "operations": operations,
        })

    def test_undo_goes_back_through_several_steps(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        self.assertTrue(instance.commit(edit("names-1", [{
            "type": "metadata.set", "nodeNames": {"call": "First"}}]))["ok"])
        self.assertTrue(instance.commit(edit("names-2", [{
            "type": "metadata.set", "nodeNames": {"call": "Second"}}], definition_revision=1))["ok"])
        self.assertTrue(instance.commit(edit("layout", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": 1, "y": 2}}}}], definition_revision=2))["ok"])

        self.assertEqual(instance.snapshot()["metadata"]["nodeNames"], {"call": "Second"})
        self.assertEqual(instance.history()["value"], {"undoDepth": 3, "redoDepth": 0})

        for expected_depth in (2, 1, 0):
            undone = instance.undo()
            self.assertTrue(undone["ok"], undone.get("error"))
            self.assertEqual(instance.history()["value"]["undoDepth"], expected_depth)

        self.assertEqual(instance.snapshot()["metadata"]["nodeNames"], {})
        self.assertEqual(instance.snapshot()["definitionLayouts"], {})
        self.assertEqual(instance.history()["value"], {"undoDepth": 0, "redoDepth": 3})
        self.assertEqual(instance.undo()["error"]["code"], "NOT_FOUND")

    def test_redo_replays_the_undone_steps_in_order(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        self.assertTrue(instance.commit(edit("names", [{
            "type": "metadata.set", "nodeNames": {"call": "Renamed"}}]))["ok"])
        self.assertTrue(instance.commit(edit("layout", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": 7, "y": 8}}}}], definition_revision=1))["ok"])
        self.assertTrue(instance.undo()["ok"])
        self.assertTrue(instance.undo()["ok"])
        self.assertEqual(instance.snapshot()["metadata"]["nodeNames"], {})

        first = instance.redo()
        self.assertTrue(first["ok"], first.get("error"))
        self.assertEqual(instance.snapshot()["metadata"]["nodeNames"], {"call": "Renamed"})
        second = instance.redo()
        self.assertTrue(second["ok"], second.get("error"))
        self.assertEqual(instance.snapshot()["definitionLayouts"], {key: {"osc": {"x": 7, "y": 8}}})
        self.assertEqual(instance.redo()["error"]["code"], "NOT_FOUND")

    def test_new_commit_after_undo_clears_redo(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        self.assertTrue(instance.commit(edit("one", [{
            "type": "metadata.set", "nodeNames": {"call": "One"}}]))["ok"])
        self.assertTrue(instance.undo()["ok"])
        self.assertEqual(instance.history()["value"]["redoDepth"], 1)

        after_undo = instance.revision()
        self.assertTrue(instance.commit(edit(
            "two", [{"type": "metadata.set", "nodeNames": {"call": "Two"}}],
            graph_revision=after_undo["graphRevision"],
            definition_revision=after_undo["definitionRevision"]))["ok"])

        self.assertEqual(instance.history()["value"], {"undoDepth": 1, "redoDepth": 0})
        self.assertEqual(instance.redo()["error"]["code"], "NOT_FOUND")
        self.assertEqual(instance.snapshot()["metadata"]["nodeNames"], {"call": "Two"})
        self.assertEqual(instance.snapshot()["definitionLayouts"], {})

    def test_history_moves_advance_both_revisions(self):
        instance, definition = self.create()
        self.assertTrue(instance.commit(edit("names", [{
            "type": "metadata.set", "nodeNames": {"call": "Renamed"}}]))["ok"])
        before = instance.revision()
        undone = instance.undo()
        after_undo = undone["value"]["revision"]
        self.assertGreater(after_undo["graphRevision"], before["graphRevision"])
        self.assertGreater(after_undo["definitionRevision"], before["definitionRevision"])
        redone = instance.redo()
        after_redo = redone["value"]["revision"]
        self.assertGreater(after_redo["graphRevision"], after_undo["graphRevision"])
        self.assertGreater(after_redo["definitionRevision"], after_undo["definitionRevision"])

    def test_graph_and_document_edits_share_one_history(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        applied = self.command(instance, "background", [
            {"type": "node.add", "node": {
                "id": "noise-1", "moduleId": "anae.white-noise", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {}}},
        ])
        self.assertTrue(applied["ok"], applied.get("error"))
        self.assertTrue(instance.commit(edit("layout", [{
            "type": "metadata.set",
            "definitionLayouts": {key: {"osc": {"x": 3, "y": 4}}}}], graph_revision=1))["ok"])

        # Undo the definition-layout document edit first, then the graph command.
        self.assertTrue(instance.undo()["ok"])
        self.assertEqual(instance.snapshot()["definitionLayouts"], {})
        self.assertIn("noise-1", [node["id"] for node in instance.read_graph()["nodes"]])

        self.assertTrue(instance.undo()["ok"])
        self.assertNotIn("noise-1", [node["id"] for node in instance.read_graph()["nodes"]])

        self.assertTrue(instance.redo()["ok"])
        self.assertIn("noise-1", [node["id"] for node in instance.read_graph()["nodes"]])
        self.assertTrue(instance.redo()["ok"])
        self.assertEqual(instance.snapshot()["definitionLayouts"], {key: {"osc": {"x": 3, "y": 4}}})

    def test_redo_without_an_undo_is_not_found(self):
        instance, _ = self.create()
        self.assertEqual(instance.redo()["error"]["code"], "NOT_FOUND")
        self.assertEqual(instance.undo()["error"]["code"], "NOT_FOUND")

    def test_stale_request_ids_stay_voided_after_redo(self):
        instance, definition = self.create()
        key = f"{definition['id']}@{definition['version']}"
        first = edit("first", [{"type": "metadata.set",
                                "definitionLayouts": {key: {"osc": {"x": 1, "y": 1}}}}])
        self.assertTrue(instance.commit(first)["ok"])
        self.assertTrue(instance.undo()["ok"])
        self.assertTrue(instance.redo()["ok"])

        replay = instance.commit(first)
        self.assertFalse(replay["ok"])
        self.assertEqual(replay["error"]["code"], "INVALID_GRAPH")

    def test_history_depth_is_reported(self):
        instance, _ = self.create()
        self.assertEqual(instance.history()["value"], {"undoDepth": 0, "redoDepth": 0})
        self.assertTrue(instance.commit(edit("names", [{
            "type": "metadata.set", "nodeNames": {"call": "A"}}]))["ok"])
        self.assertEqual(instance.history()["value"], {"undoDepth": 1, "redoDepth": 0})
        self.assertTrue(instance.undo()["ok"])
        self.assertEqual(instance.history()["value"], {"undoDepth": 0, "redoDepth": 1})


class GroupedTransactionHistoryTests(unittest.TestCase):
    """M2.5-10h: one user action is one transaction and one history step.

    The Studio sends the node addition and its placement in one document edit;
    these tests pin the server side of that contract: the composite transaction
    is atomic, occupies exactly one undo step, and the 50-step cap drops whole
    transactions only.
    """

    MAX_HISTORY = 50

    def create(self):
        definition = source_definition()
        created = workspace.create_subgraph_workspace(
            document_for(definition), {"modules": support.module_catalog()})
        self.assertTrue(created["ok"], created.get("error"))
        return created["value"]

    def composite_add(self, instance, index: int) -> dict:
        revision = instance.revision()
        command = {
            "schemaVersion": "0.2.0",
            "type": "graph.apply",
            "graphId": "m04-workspace",
            "commandId": f"add-{index}",
            "expectedRevision": revision["graphRevision"],
            "operations": [{
                "type": "node.add",
                "node": {
                    "id": f"gain-{index}",
                    "moduleId": "anae.gain",
                    "moduleVersion": "0.1.0",
                    "layerId": "main",
                    "parameters": {"gain": 0.5},
                },
            }],
        }
        return instance.commit(edit(
            f"add-{index}",
            [
                {"type": "graph.apply", "command": command},
                {"type": "metadata.set",
                 "layout": {f"gain-{index}": {"x": 100 + index, "y": 200}}},
            ],
            graph_revision=revision["graphRevision"],
            definition_revision=revision["definitionRevision"]))

    def assert_consistent(self, instance) -> None:
        history = instance.history()["value"]
        snapshot = instance.snapshot()
        self.assertEqual(history["undoDepth"], len(instance._undo_history))
        self.assertEqual(history["redoDepth"], len(instance._redo_history))
        self.assertGreaterEqual(snapshot["revision"]["graphRevision"], 1)
        self.assertGreaterEqual(snapshot["revision"]["definitionRevision"], 0)

    def test_h01_25_composite_edits_and_a_parameter_edit_undo_one_by_one(self):
        instance = self.create()
        for index in range(25):
            self.assertTrue(self.composite_add(instance, index)["ok"])
        revision = instance.revision()
        parameter = instance.commit(edit(
            "parameter",
            [{"type": "graph.apply", "command": {
                "schemaVersion": "0.2.0", "type": "graph.apply", "graphId": "m04-workspace",
                "commandId": "parameter", "expectedRevision": revision["graphRevision"],
                "operations": [{"type": "parameter.set", "nodeId": "gain-0",
                                "parameterId": "gain", "value": 0.7}],
            }}],
            graph_revision=revision["graphRevision"],
            definition_revision=revision["definitionRevision"]))
        self.assertTrue(parameter["ok"], parameter.get("error"))
        self.assertEqual(instance.history()["value"]["undoDepth"], 26)

        for step in range(25):
            undone = instance.undo()
            self.assertTrue(undone["ok"], undone.get("error"))
            self.assertEqual(instance.history()["value"]["undoDepth"], 25 - step)
            self.assert_consistent(instance)
        # Exactly one action left, matching the server depth.
        self.assertEqual(instance.history()["value"]["undoDepth"], 1)
        last = instance.undo()
        self.assertTrue(last["ok"], last.get("error"))
        self.assertEqual(instance.history()["value"], {"undoDepth": 0, "redoDepth": 26})
        self.assertEqual(instance.undo()["error"]["code"], "NOT_FOUND")
        self.assertEqual(instance.history()["value"]["undoDepth"], 0)

    def test_h02_26_composite_edits_then_25_undos_leave_one_action(self):
        instance = self.create()
        for index in range(26):
            self.assertTrue(self.composite_add(instance, index)["ok"])
        self.assertEqual(instance.history()["value"]["undoDepth"], 26)
        for _ in range(25):
            self.assertTrue(instance.undo()["ok"])
        self.assertEqual(instance.history()["value"], {"undoDepth": 1, "redoDepth": 25})
        self.assertTrue(instance.undo()["ok"])
        self.assertEqual(instance.history()["value"]["undoDepth"], 0)

    def test_h03_h04_h05_history_cap_counts_whole_transactions(self):
        for edits, expected in ((self.MAX_HISTORY - 1, self.MAX_HISTORY - 1),
                                (self.MAX_HISTORY, self.MAX_HISTORY),
                                (self.MAX_HISTORY + 1, self.MAX_HISTORY)):
            instance = self.create()
            for index in range(edits):
                result = self.composite_add(instance, index)
                self.assertTrue(result["ok"], result.get("error"))
            self.assertEqual(instance.history()["value"]["undoDepth"], expected,
                             f"{edits} transactions must keep {expected} steps")
            for _ in range(expected):
                self.assertTrue(instance.undo()["ok"])
            self.assertEqual(instance.history()["value"]["undoDepth"], 0)
            self.assertEqual(instance.undo()["error"]["code"], "NOT_FOUND")
            # Whole transactions were dropped: the surviving node count equals
            # edits - cap, never a half-added node.
            self.assertEqual(len(instance.read_graph()["nodes"]), max(0, edits - self.MAX_HISTORY) + 1)

    def test_h06_more_than_twice_the_cap(self):
        instance = self.create()
        for index in range(self.MAX_HISTORY * 2):
            self.assertTrue(self.composite_add(instance, index)["ok"])
        self.assertEqual(instance.history()["value"]["undoDepth"], self.MAX_HISTORY)
        for _ in range(self.MAX_HISTORY):
            self.assertTrue(instance.undo()["ok"])
        self.assertEqual(instance.history()["value"]["undoDepth"], 0)
        self.assertEqual(instance.undo()["error"]["code"], "NOT_FOUND")
        self.assertEqual(len(instance.read_graph()["nodes"]), self.MAX_HISTORY + 1)

    def test_h07_mixed_write_counts_still_occupy_one_step_each(self):
        instance = self.create()
        # One-write graph command.
        self.assertTrue(instance.commit(edit("single", [{
            "type": "graph.apply", "command": {
                "schemaVersion": "0.2.0", "type": "graph.apply", "graphId": "m04-workspace",
                "commandId": "single", "expectedRevision": 0,
                "operations": [{"type": "parameter.set", "nodeId": "call",
                                "parameterId": "pitch", "value": 440}],
            }}]))["ok"])
        # Two-write composite transaction.
        self.assertTrue(self.composite_add(instance, 0)["ok"])
        # Three-operation transaction: definition + graph + metadata.
        revision = instance.revision()
        definition = source_definition("anae.subgraph.h-group", "0.1.0")
        self.assertTrue(instance.commit(edit(
            "three-ops",
            [
                {"type": "definition.put", "definition": definition},
                {"type": "graph.apply", "command": {
                    "schemaVersion": "0.2.0", "type": "graph.apply", "graphId": "m04-workspace",
                    "commandId": "three-ops", "expectedRevision": revision["graphRevision"],
                    "operations": [{"type": "parameter.set", "nodeId": "call",
                                    "parameterId": "pitch", "value": 550}],
                }},
                {"type": "metadata.set", "nodeNames": {"call": "Oscillator"}},
            ],
            graph_revision=revision["graphRevision"],
            definition_revision=revision["definitionRevision"]))["ok"])
        self.assertEqual(instance.history()["value"]["undoDepth"], 3)
        for _ in range(3):
            self.assertTrue(instance.undo()["ok"])
        self.assertEqual(instance.history()["value"]["undoDepth"], 0)

    def test_h08_h09_undo_and_redo_to_the_boundaries(self):
        instance = self.create()
        for index in range(3):
            self.assertTrue(self.composite_add(instance, index)["ok"])
        nodes_after_edits = [node["id"] for node in instance.read_graph()["nodes"]]
        for _ in range(3):
            self.assertTrue(instance.undo()["ok"])
        self.assertEqual(instance.history()["value"], {"undoDepth": 0, "redoDepth": 3})
        for _ in range(3):
            self.assertTrue(instance.redo()["ok"])
        self.assertEqual(instance.history()["value"], {"undoDepth": 3, "redoDepth": 0})
        self.assertEqual([node["id"] for node in instance.read_graph()["nodes"]], nodes_after_edits)
        self.assertEqual(instance.redo()["error"]["code"], "NOT_FOUND")

    def test_h10_new_edit_after_undo_clears_the_redo_branch(self):
        instance = self.create()
        self.assertTrue(self.composite_add(instance, 0)["ok"])
        self.assertTrue(instance.undo()["ok"])
        self.assertEqual(instance.history()["value"]["redoDepth"], 1)
        self.assertTrue(self.composite_add(instance, 1)["ok"])
        self.assertEqual(instance.history()["value"], {"undoDepth": 1, "redoDepth": 0})
        self.assertEqual(instance.redo()["error"]["code"], "NOT_FOUND")

    def test_h11_a_failed_composite_transaction_changes_nothing(self):
        instance = self.create()
        before_snapshot = instance.snapshot()
        before_history = instance.history()["value"]
        revision = instance.revision()
        failed = instance.commit(edit(
            "broken-composite",
            [
                {"type": "graph.apply", "command": {
                    "schemaVersion": "0.2.0", "type": "graph.apply", "graphId": "m04-workspace",
                    "commandId": "broken", "expectedRevision": revision["graphRevision"],
                    "operations": [{"type": "node.add", "node": {
                        "id": "ghost-add", "moduleId": "anae.gain", "moduleVersion": "0.1.0",
                        "layerId": "main", "parameters": {}}}],
                }},
                {"type": "metadata.set", "layout": {"missing-node": {"x": 1, "y": 2}}},
            ],
            graph_revision=revision["graphRevision"],
            definition_revision=revision["definitionRevision"]))
        self.assertFalse(failed["ok"])
        self.assertEqual(failed["error"]["code"], "INVALID_SCHEMA")
        self.assertEqual(instance.snapshot(), before_snapshot)
        self.assertEqual(instance.history()["value"], before_history)
        # The failed transaction leaves no history entry and no half-added node.
        self.assertNotIn("ghost-add", [node["id"] for node in instance.read_graph()["nodes"]])

    def test_h12_stale_history_expectation_is_rejected(self):
        instance = self.create()
        self.assertTrue(self.composite_add(instance, 0)["ok"])
        current = instance.revision()
        stale = instance.undo(expected_graph_revision=current["graphRevision"] + 5,
                              expected_definition_revision=current["definitionRevision"])
        self.assertFalse(stale["ok"])
        self.assertEqual(stale["error"]["code"], "REVISION_CONFLICT")
        self.assertEqual(instance.revision(), current)
        self.assertEqual(instance.history()["value"]["undoDepth"], 1)
        self.assertTrue(instance.undo(
            expected_graph_revision=current["graphRevision"],
            expected_definition_revision=current["definitionRevision"])["ok"])

    def test_h14_repeated_undo_and_redo_do_not_skip_steps(self):
        instance = self.create()
        for index in range(4):
            self.assertTrue(self.composite_add(instance, index)["ok"])
        for expected in (3, 2, 1, 0):
            self.assertTrue(instance.undo()["ok"])
            self.assertEqual(instance.history()["value"]["undoDepth"], expected)
        for expected in (1, 2, 3, 4):
            self.assertTrue(instance.redo()["ok"])
            self.assertEqual(instance.history()["value"]["undoDepth"], expected)

    def test_h15_definition_and_layout_undo_together(self):
        instance = self.create()
        definition = source_definition("anae.subgraph.h-layout", "0.1.0")
        key = f"{definition['id']}@{definition['version']}"
        revision = instance.revision()
        committed = instance.commit(edit(
            "definition-and-layout",
            [
                {"type": "definition.put", "definition": definition},
                {"type": "metadata.set",
                 "definitionLayouts": {key: {"osc": {"x": 3, "y": 4}}}},
            ],
            graph_revision=revision["graphRevision"],
            definition_revision=revision["definitionRevision"]))
        self.assertTrue(committed["ok"], committed.get("error"))
        self.assertEqual(instance.history()["value"]["undoDepth"], 1)
        self.assertIn(key, instance.snapshot()["definitionLayouts"])
        self.assertTrue(instance.undo()["ok"])
        self.assertNotIn(key, [item["id"] + "@" + item["version"]
                               for item in instance.snapshot()["subgraphDefinitions"]])
        self.assertEqual(instance.snapshot()["definitionLayouts"], {})

    def test_h17_a_reopened_workspace_starts_with_an_empty_history(self):
        instance = self.create()
        self.assertTrue(self.composite_add(instance, 0)["ok"])
        document = instance.read_document()
        reopened = workspace.create_subgraph_workspace(
            document, {"modules": support.module_catalog()})
        self.assertTrue(reopened["ok"], reopened.get("error"))
        fresh = reopened["value"]
        self.assertEqual(fresh.history()["value"], {"undoDepth": 0, "redoDepth": 0})
        self.assertEqual(fresh.undo()["error"]["code"], "NOT_FOUND")


class RecordHistorySemanticsTests(unittest.TestCase):
    """M2.5-10j-02: recordHistory=false is an initialisation-only baseline write.

    The flag exists so the Studio starter project does not occupy a user undo
    step. Once the session has an undo or redo branch, a non-history write would
    either be lost from the branch or let a stale redo restore an older edit over
    it, so it is rejected instead of silently corrupting the history.
    """

    def create(self):
        definition = source_definition()
        created = workspace.create_subgraph_workspace(
            document_for(definition), {"modules": support.module_catalog()})
        self.assertTrue(created["ok"], created.get("error"))
        return created["value"]

    def names_edit(self, edit_id: str, name: str, revision: int) -> dict:
        return edit(edit_id, [{"type": "metadata.set", "nodeNames": {"call": name}}],
                    definition_revision=revision)

    def add_node_command(self, command_id: str, expected: int) -> dict:
        return {
            "schemaVersion": "0.2.0", "type": "graph.apply", "graphId": "m04-workspace",
            "commandId": command_id, "expectedRevision": expected,
            "operations": [{"type": "node.add", "node": {
                "id": f"gain-{command_id}", "moduleId": "anae.gain",
                "moduleVersion": "0.1.0", "layerId": "main",
                "parameters": {"gain": 0.5}}}],
        }

    def test_j17_initialisation_write_does_not_occupy_a_history_step(self):
        instance = self.create()
        baseline = instance.commit(self.names_edit("baseline", "Base", 0), record_history=False)
        self.assertTrue(baseline["ok"], baseline.get("error"))
        self.assertEqual(instance.history()["value"], {"undoDepth": 0, "redoDepth": 0})
        self.assertEqual(instance.undo()["error"]["code"], "NOT_FOUND")
        # The baseline is part of the document, not of the undo branch.
        self.assertEqual(instance.snapshot()["metadata"]["nodeNames"], {"call": "Base"})

    def test_j17b_initialisation_works_on_a_reopened_project(self):
        instance = self.create()
        document = instance.read_document()
        reopened = workspace.create_subgraph_workspace(
            document, {"modules": support.module_catalog()})
        self.assertTrue(reopened["ok"])
        fresh = reopened["value"]
        baseline = fresh.commit(self.names_edit("reopen-baseline", "Base", 0),
                                record_history=False)
        self.assertTrue(baseline["ok"], baseline.get("error"))
        self.assertEqual(fresh.history()["value"], {"undoDepth": 0, "redoDepth": 0})

    def test_default_and_explicit_true_record_history(self):
        instance = self.create()
        self.assertTrue(instance.commit(self.names_edit("default", "A", 0))["ok"])
        self.assertTrue(instance.commit(self.names_edit("explicit", "B", 1),
                                        record_history=True)["ok"])
        self.assertEqual(instance.history()["value"], {"undoDepth": 2, "redoDepth": 0})
        self.assertEqual(instance.apply_graph(
            self.add_node_command("graph-default", instance.revision()["graphRevision"]))["ok"], True)
        self.assertEqual(instance.history()["value"]["undoDepth"], 3)

    def test_consecutive_non_history_writes_are_allowed_while_empty(self):
        instance = self.create()
        self.assertTrue(instance.commit(self.names_edit("b1", "A", 0), record_history=False)["ok"])
        self.assertTrue(instance.commit(self.names_edit("b2", "B", 1), record_history=False)["ok"])
        self.assertEqual(instance.history()["value"], {"undoDepth": 0, "redoDepth": 0})

    def test_non_history_write_after_undo_history_is_rejected(self):
        instance = self.create()
        self.assertTrue(instance.commit(self.names_edit("first", "A", 0))["ok"])
        before = instance.snapshot()
        rejected = instance.commit(self.names_edit("late-baseline", "B", 1),
                                   record_history=False)
        self.assertFalse(rejected["ok"])
        self.assertEqual(rejected["error"]["code"], "INVALID_SCHEMA")
        self.assertEqual(rejected["error"]["path"], "recordHistory")
        self.assertEqual(instance.snapshot(), before)
        self.assertEqual(instance.history()["value"], {"undoDepth": 1, "redoDepth": 0})

    def test_non_history_write_after_undo_branch_is_rejected(self):
        instance = self.create()
        self.assertTrue(instance.commit(self.names_edit("first", "A", 0))["ok"])
        self.assertTrue(instance.undo()["ok"])
        self.assertEqual(instance.history()["value"], {"undoDepth": 0, "redoDepth": 1})
        before = instance.snapshot()
        rejected = instance.commit(self.names_edit("late-baseline", "B", 1),
                                   record_history=False)
        self.assertFalse(rejected["ok"])
        self.assertEqual(rejected["error"]["code"], "INVALID_SCHEMA")
        self.assertEqual(instance.snapshot(), before)
        self.assertEqual(instance.history()["value"], {"undoDepth": 0, "redoDepth": 1})
        # The redo branch still restores the old edit, not the rejected write.
        self.assertTrue(instance.redo()["ok"])
        self.assertEqual(instance.snapshot()["metadata"]["nodeNames"], {"call": "A"})

    def test_illegal_record_history_types_are_rejected(self):
        instance = self.create()
        for bad in ("false", 0, 1, None, [], {}):
            with self.subTest(value=bad):
                rejected = instance.commit(self.names_edit("bad", "A", 0),
                                           record_history=bad)  # type: ignore[arg-type]
                self.assertFalse(rejected["ok"])
                self.assertEqual(rejected["error"]["code"], "INVALID_SCHEMA")
                self.assertEqual(rejected["error"]["path"], "recordHistory")
        rejected_graph = instance.apply_graph(
            self.add_node_command("bad-graph", 0), record_history="false")  # type: ignore[arg-type]
        self.assertFalse(rejected_graph["ok"])
        self.assertEqual(rejected_graph["error"]["path"], "recordHistory")
        self.assertEqual(instance.history()["value"], {"undoDepth": 0, "redoDepth": 0})

    def test_failed_non_history_transaction_keeps_the_valid_history(self):
        instance = self.create()
        # A rejected baseline write leaves an empty history empty.
        failed_baseline = instance.commit(edit(
            "broken-baseline",
            [{"type": "metadata.set", "layout": {"missing": {"x": 1, "y": 2}}}],
            graph_revision=0, definition_revision=0), record_history=False)
        self.assertFalse(failed_baseline["ok"])
        self.assertNotEqual(failed_baseline["error"]["path"], "recordHistory")
        self.assertEqual(instance.history()["value"], {"undoDepth": 0, "redoDepth": 0})
        # A rejected normal write keeps the valid history untouched.
        self.assertTrue(instance.commit(self.names_edit("first", "A", 0))["ok"])
        failed = instance.commit(edit(
            "broken", [{"type": "metadata.set", "layout": {"missing": {"x": 1, "y": 2}}}],
            graph_revision=0, definition_revision=1))
        self.assertFalse(failed["ok"])
        self.assertEqual(instance.history()["value"], {"undoDepth": 1, "redoDepth": 0})

    def test_no_op_non_history_write_is_still_governed_by_the_same_rule(self):
        instance = self.create()
        # A no-op baseline write on an empty history is allowed and adds no step.
        self.assertTrue(instance.commit(self.names_edit("noop", "", 0),
                                        record_history=False)["ok"])
        self.assertEqual(instance.history()["value"], {"undoDepth": 0, "redoDepth": 0})
        self.assertTrue(instance.commit(self.names_edit("first", "A", 1))["ok"])
        # The same no-op request with the baseline flag is now rejected.
        rejected = instance.commit(self.names_edit("noop-late", "A", 2), record_history=False)
        self.assertFalse(rejected["ok"])
        self.assertEqual(rejected["error"]["code"], "INVALID_SCHEMA")

    def test_duplicate_receipts_do_not_change_the_history(self):
        instance = self.create()
        first = instance.commit(self.names_edit("replay-me", "A", 0))
        self.assertTrue(first["ok"])
        depth = instance.history()["value"]
        replay = instance.commit(self.names_edit("replay-me", "A", 0))
        self.assertTrue(replay["ok"])
        self.assertTrue(replay["value"]["replayed"])
        self.assertEqual(instance.history()["value"], depth)
        command = self.add_node_command("replay-command", instance.revision()["graphRevision"])
        self.assertTrue(instance.apply_graph(command)["ok"])
        depth = instance.history()["value"]
        again = instance.apply_graph(command)
        self.assertTrue(again["ok"])
        self.assertEqual(instance.history()["value"], depth)

    def test_revision_conflict_keeps_the_history(self):
        instance = self.create()
        self.assertTrue(instance.commit(self.names_edit("first", "A", 0))["ok"])
        rejected = instance.commit(self.names_edit("stale", "B", 0))
        self.assertFalse(rejected["ok"])
        self.assertEqual(rejected["error"]["code"], "REVISION_CONFLICT")
        self.assertEqual(instance.history()["value"], {"undoDepth": 1, "redoDepth": 0})
        # A baseline write with a stale revision is also a conflict, not a
        # recordHistory violation, while the history is still empty.
        fresh = self.create()
        conflict = fresh.commit(self.names_edit("stale-baseline", "B", 3),
                                record_history=False)
        self.assertFalse(conflict["ok"])
        self.assertEqual(conflict["error"]["code"], "REVISION_CONFLICT")
        self.assertEqual(fresh.history()["value"], {"undoDepth": 0, "redoDepth": 0})

    def test_history_cap_still_counts_only_recorded_transactions(self):
        instance = self.create()
        self.assertTrue(instance.commit(self.names_edit("baseline", "Base", 0),
                                        record_history=False)["ok"])
        for index in range(55):
            result = instance.commit(self.names_edit(f"names-{index}", f"N{index}", index + 1))
            self.assertTrue(result["ok"], result.get("error"))
        self.assertEqual(instance.history()["value"]["undoDepth"],
                         workspace.MAX_HISTORY_DEPTH)
        for _ in range(workspace.MAX_HISTORY_DEPTH):
            self.assertTrue(instance.undo()["ok"])
        self.assertEqual(instance.history()["value"]["undoDepth"], 0)
        self.assertEqual(instance.undo()["error"]["code"], "NOT_FOUND")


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
