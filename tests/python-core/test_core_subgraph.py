"""Subgraph validation and expansion (M2.5-04).

These are the Python-side unit tests for ``anae_core.subgraph``: definition
normalization, exact-version resolution, multi-port mapping, public parameters,
nesting and the expansion limits. The exhaustive replay against the accepted
TypeScript implementation lives in
``work/m2-5-soundgraph-migration/check-subgraph.py``; this module keeps the
acceptance-critical behaviours guarded by the normal test run.
"""

from __future__ import annotations

import copy
import unittest

import support

from anae_core import subgraph


def endpoint(node_id: str, port_id: str = "audioOut") -> dict:
    return {"nodeId": node_id, "portId": port_id}


def tone(node_id: str, frequency: float) -> dict:
    return {"id": node_id, "moduleId": "anae.sine", "moduleVersion": "0.1.0",
            "parameters": {"frequency": frequency}}


def gain(node_id: str, value: float = 0.5) -> dict:
    return {"id": node_id, "moduleId": "anae.gain", "moduleVersion": "0.1.0",
            "parameters": {"gain": value}}


def link(connection_id: str, source: str, target: str,
         source_port: str = "audioOut", target_port: str = "audioIn") -> dict:
    return {"id": connection_id, "from": endpoint(source, source_port),
            "to": endpoint(target, target_port)}


def source_definition(definition_id: str = "anae.subgraph.m04-source",
                      version: str = "0.1.0") -> dict:
    """A leaf definition: sine through a gain, one public pitch parameter."""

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
        "nodes": [tone("osc", 330), gain("level", 0.5)],
        "connections": [link("osc-level", "osc", "level")],
    }


def wrapper_definition(inner: dict, definition_id: str = "anae.subgraph.m04-wrapper",
                       version: str = "0.1.0") -> dict:
    """A definition that calls another definition once and re-exposes its output."""

    return {
        "schemaVersion": "0.2.0",
        "id": definition_id,
        "version": version,
        "description": "Wrapper",
        "inputs": [],
        "outputs": [{"id": "audioOut", "kind": "audio", "source": endpoint("child")}],
        "parameters": [],
        "nodes": [{"id": "child", "moduleId": inner["id"],
                   "moduleVersion": inner["version"], "parameters": {}}],
        "connections": [],
    }


def graph_with_call(definition: dict, node_id: str = "call",
                    parameters: dict | None = None, graph_id: str = "m04-graph") -> dict:
    node = {"id": node_id, "moduleId": definition["id"],
            "moduleVersion": definition["version"],
            "layerId": "main", "parameters": parameters or {}}
    return {
        "schemaVersion": "0.2.0", "graphId": graph_id, "revision": 0, "seed": 42,
        "layers": [{"id": "main", "name": "Main", "locked": False}],
        "nodes": [node], "connections": [], "timeline": [],
        "output": endpoint(node_id),
    }


class NormalizationTests(unittest.TestCase):
    def test_legacy_0_1_0_gains_the_unified_port_model(self):
        legacy = source_definition()
        legacy["schemaVersion"] = "0.1.0"
        legacy["outputs"] = [{"id": "audioOut", "kind": "audio"}]
        legacy = {key: value for key, value in legacy.items() if key != "output"}
        legacy["output"] = endpoint("level")

        normalized = subgraph.normalize_subgraph_definition(legacy)

        self.assertEqual(normalized["schemaVersion"], "0.2.0")
        self.assertEqual(normalized["outputs"][0]["source"], endpoint("level"))
        self.assertNotIn("output", normalized)

    def test_0_3_0_keeps_its_sample_slots(self):
        definition = source_definition()
        definition["schemaVersion"] = "0.3.0"
        definition["samples"] = [{"localNodeId": "player", "assetId": "content-1"}]

        normalized = subgraph.normalize_subgraph_definition(definition)

        self.assertEqual(normalized["schemaVersion"], "0.2.0")
        self.assertEqual(normalized["samples"], [{"localNodeId": "player", "assetId": "content-1"}])

    def test_a_call_definition_exposes_the_public_surface(self):
        definition = subgraph.subgraph_call_definition(source_definition())

        self.assertEqual(definition["id"], "anae.subgraph.m04-source")
        self.assertEqual(definition["version"], "0.1.0")
        self.assertEqual([port["id"] for port in definition["outputs"]], ["audioOut"])
        self.assertEqual([parameter["id"] for parameter in definition["parameters"]], ["pitch"])

    def test_call_definitions_are_built_for_the_whole_catalog(self):
        definitions = subgraph.subgraph_call_definitions(
            [source_definition(), wrapper_definition(source_definition())])
        self.assertEqual([item["id"] for item in definitions],
                         ["anae.subgraph.m04-source", "anae.subgraph.m04-wrapper"])


class ValidationTests(unittest.TestCase):
    def test_a_valid_definition_is_accepted(self):
        result = subgraph.validate_subgraph_definition(source_definition(), support.module_catalog())
        self.assertTrue(result["ok"], result.get("error"))

    def test_an_unknown_nested_version_is_rejected(self):
        catalog = [source_definition()]
        wrapper = wrapper_definition(source_definition())
        wrapper["nodes"][0]["moduleVersion"] = "9.9.9"
        result = subgraph.validate_subgraph_definition(wrapper, support.module_catalog(), catalog)
        self.assertFalse(result["ok"])
        self.assertEqual(result["error"]["code"], "UNKNOWN_MODULE")

    def test_a_required_audio_input_must_have_a_target(self):
        definition = source_definition()
        definition["inputs"] = [{"id": "audioIn", "kind": "audio", "targets": []}]
        result = subgraph.validate_subgraph_definition(definition, support.module_catalog())
        self.assertFalse(result["ok"])

    def test_an_optional_audio_input_must_target_a_port_that_accepts_absence(self):
        # A gain input has no verified absent-source behaviour, so a required:false
        # audio input targeting it cannot execute and is rejected.
        definition = source_definition()
        definition["inputs"] = [{
            "id": "audioIn", "kind": "audio", "required": False,
            "targets": [endpoint("level", "audioIn")],
        }]
        result = subgraph.validate_subgraph_definition(definition, support.module_catalog())
        self.assertFalse(result["ok"])

    def test_an_optional_audio_input_targeting_a_mixer_lane_is_accepted(self):
        definition = source_definition()
        definition["nodes"] = [tone("osc", 330),
                               {"id": "mix", "moduleId": "anae.mixer",
                                "moduleVersion": "0.1.0", "parameters": {"inputs": 2}}]
        definition["connections"] = [link("osc-mix", "osc", "mix", "audioOut", "in1")]
        definition["outputs"] = [{"id": "audioOut", "kind": "audio",
                                  "source": endpoint("mix")}]
        definition["inputs"] = [{
            "id": "audioIn", "kind": "audio", "required": False,
            "targets": [endpoint("mix", "in2")],
        }]
        result = subgraph.validate_subgraph_definition(definition, support.module_catalog())
        self.assertTrue(result["ok"], result.get("error"))

    def test_an_empty_mixer_definition_is_valid_but_cannot_expand(self):
        # The definition shape is valid; expansion is where the reachable-output
        # rule applies, because a mixer with no connected lane cannot execute.
        definition = source_definition()
        definition["nodes"] = [{"id": "mix", "moduleId": "anae.mixer",
                                "moduleVersion": "0.1.0", "parameters": {"inputs": 2}}]
        definition["connections"] = []
        definition["outputs"] = [{"id": "audioOut", "kind": "audio",
                                  "source": endpoint("mix")}]
        definition["parameters"] = []
        result = subgraph.validate_subgraph_definition(definition, support.module_catalog())
        self.assertTrue(result["ok"], result.get("error"))

        expanded = subgraph.expand_subgraphs_with_sources(
            graph_with_call(definition), [definition], support.module_catalog())
        self.assertFalse(expanded["ok"])
        self.assertEqual(expanded["error"]["code"], "INVALID_GRAPH")
        self.assertIn("no connected audio source", expanded["error"]["message"])

    def test_a_definition_cycle_is_reported_by_the_document_layer(self):
        # Definition validation checks a single definition; the cycle is a
        # property of the catalog, so the document layer reports it.
        from anae_core.subgraph_document import definition_cycle_diagnostics

        first = source_definition("anae.subgraph.m04-cycle-a")
        second = source_definition("anae.subgraph.m04-cycle-b")
        first["nodes"].append({"id": "nested", "moduleId": second["id"],
                               "moduleVersion": second["version"], "parameters": {}})
        second["nodes"].append({"id": "nested", "moduleId": first["id"],
                                "moduleVersion": first["version"], "parameters": {}})

        diagnostics = definition_cycle_diagnostics([first, second])

        self.assertTrue(diagnostics)
        self.assertEqual(diagnostics[0]["code"], "INVALID_GRAPH")
        self.assertIn("cycle", diagnostics[0]["message"])
        self.assertTrue(diagnostics[0]["path"].startswith("subgraphDefinitions."))


class ExpansionTests(unittest.TestCase):
    def test_a_leaf_call_expands_into_its_internal_nodes(self):
        definition = source_definition()
        expanded = subgraph.expand_subgraphs_with_sources(
            graph_with_call(definition), [definition], support.module_catalog())
        self.assertTrue(expanded["ok"], expanded.get("error"))
        graph = expanded["value"]["graph"]
        self.assertEqual(len(graph["nodes"]), 2)
        self.assertEqual(len(graph["connections"]), 1)
        self.assertEqual(graph["output"]["portId"], "audioOut")
        for node in graph["nodes"]:
            self.assertFalse(node["moduleId"].startswith("anae.subgraph."))

    def test_expansion_reports_the_definition_source_of_every_node(self):
        definition = source_definition()
        expanded = subgraph.expand_subgraphs_with_sources(
            graph_with_call(definition), [definition], support.module_catalog())
        sources = expanded["value"]["sources"]
        self.assertEqual(len(sources), 2)
        for source in sources:
            self.assertEqual(source["definitionId"], definition["id"])
            self.assertEqual(source["definitionVersion"], definition["version"])
            self.assertEqual(source["instancePath"], ["call"])
            self.assertIn(source["localNodeId"], {"osc", "level"})

    def test_nested_calls_expand_to_the_full_instance_path(self):
        inner = source_definition()
        outer = wrapper_definition(inner)
        expanded = subgraph.expand_subgraphs_with_sources(
            graph_with_call(outer), [inner, outer], support.module_catalog())
        self.assertTrue(expanded["ok"], expanded.get("error"))
        graph = expanded["value"]["graph"]
        self.assertEqual(len(graph["nodes"]), 2)
        paths = [frozenset(source["instancePath"]) for source in expanded["value"]["sources"]]
        self.assertEqual(set(paths), {frozenset({"call", "child"})})

    def test_two_calls_are_isolated_instances(self):
        definition = source_definition()
        graph = graph_with_call(definition)
        graph["nodes"].append({"id": "call2", "moduleId": definition["id"],
                               "moduleVersion": definition["version"],
                               "layerId": "main", "parameters": {"pitch": 550}})
        expanded = subgraph.expand_subgraphs_with_sources(
            graph, [definition], support.module_catalog())
        self.assertTrue(expanded["ok"], expanded.get("error"))
        expanded_graph = expanded["value"]["graph"]
        self.assertEqual(len(expanded_graph["nodes"]), 4)
        ids = {node["id"] for node in expanded_graph["nodes"]}
        self.assertEqual(len(ids), 4)
        # Each instance keeps its own pitch.
        pitches = sorted(node["parameters"]["frequency"] for node in expanded_graph["nodes"]
                         if node["moduleId"] == "anae.sine")
        self.assertEqual(pitches, [330, 550])

    def test_a_public_parameter_maps_onto_the_internal_target(self):
        definition = source_definition()
        expanded = subgraph.expand_subgraphs_with_sources(
            graph_with_call(definition, parameters={"pitch": 550}),
            [definition], support.module_catalog())
        self.assertTrue(expanded["ok"], expanded.get("error"))
        frequencies = [node["parameters"]["frequency"]
                       for node in expanded["value"]["graph"]["nodes"]
                       if node["moduleId"] == "anae.sine"]
        self.assertEqual(frequencies, [550])

    def test_expanding_an_empty_catalog_changes_nothing(self):
        graph = support.initial_graph()
        expanded = subgraph.expand_subgraphs_with_sources(
            graph, [], support.module_catalog())
        self.assertTrue(expanded["ok"], expanded.get("error"))
        self.assertEqual(expanded["value"]["graph"]["nodes"], graph["nodes"])

    def test_a_call_to_an_unknown_definition_is_rejected(self):
        definition = source_definition()
        graph = graph_with_call(definition)
        graph["nodes"][0]["moduleVersion"] = "9.9.9"
        expanded = subgraph.expand_subgraphs_with_sources(
            graph, [definition], support.module_catalog())
        self.assertFalse(expanded["ok"])


class ExpansionLimitTests(unittest.TestCase):
    def chain_catalog(self, levels: int) -> list[dict]:
        catalog: list[dict] = []
        for index in range(levels):
            leaf = index == 0
            catalog.append({
                "schemaVersion": "0.2.0",
                "id": f"anae.subgraph.m04-depth-{index}",
                "version": "0.1.0",
                "description": "Depth chain",
                "inputs": [],
                "outputs": [{"id": "audioOut", "kind": "audio",
                             "source": endpoint("source")}],
                "parameters": [],
                "connections": [],
                "nodes": [{
                    "id": "source",
                    "moduleId": "anae.sine" if leaf else f"anae.subgraph.m04-depth-{index - 1}",
                    "moduleVersion": "0.1.0",
                    "parameters": {"frequency": 330} if leaf else {},
                }],
            })
        return catalog

    def test_a_chain_within_the_depth_limit_expands(self):
        catalog = self.chain_catalog(4)
        graph = graph_with_call(catalog[-1])
        expanded = subgraph.expand_subgraphs_with_sources(
            graph, catalog, support.module_catalog())
        self.assertTrue(expanded["ok"], expanded.get("error"))
        self.assertEqual(len(expanded["value"]["graph"]["nodes"]), 1)

    def test_a_chain_beyond_the_depth_limit_is_rejected(self):
        catalog = self.chain_catalog(12)
        graph = graph_with_call(catalog[-1])
        expanded = subgraph.expand_subgraphs_with_sources(
            graph, catalog, support.module_catalog())
        self.assertFalse(expanded["ok"])

    def test_the_verdict_does_not_depend_on_catalog_order(self):
        catalog = self.chain_catalog(12)
        graph = graph_with_call(catalog[-1])
        forward = subgraph.expand_subgraphs_with_sources(
            graph, catalog, support.module_catalog())
        backward = subgraph.expand_subgraphs_with_sources(
            graph, list(reversed(catalog)), support.module_catalog())
        self.assertFalse(forward["ok"])
        self.assertFalse(backward["ok"])
        self.assertEqual(forward["error"]["code"], backward["error"]["code"])


if __name__ == "__main__":
    unittest.main()
