"""SoundGraph validation and execution planning over the accepted fixtures.

The unit tests in ``test_core_validation.py`` use small hand-written module
definitions. These use the accepted 28-entry catalog and the accepted M2-R
project fixtures, so the Python Core is exercised on the same documents the
TypeScript baseline renders.
"""

from __future__ import annotations

import copy
import unittest

import support

from anae_core.execution_plan import build_execution_plan
from anae_core.validation import validate_graph


def validate(graph) -> dict:
    return validate_graph(graph, support.module_catalog())


def every_node_id(graph: dict) -> list[str]:
    return [node["id"] for node in graph["nodes"]]


class AcceptedFixtureTests(unittest.TestCase):
    def test_the_accepted_expanded_graphs_validate(self):
        fixture = support.project_fixture("plan-render/subgraph-expanded-0.2.0.json")
        for name in ("directGraph", "mixerGraph"):
            result = validate(copy.deepcopy(fixture[name]))
            self.assertTrue(result["ok"], f"{name}: {result.get('error')}")

    def test_a_project_graph_with_subgraph_calls_needs_the_call_catalog(self):
        # A project graph names its calls as `anae.subgraph.*` modules. Those are
        # not base modules; the caller composes them from the document's
        # definitions, so the base catalog alone reports them as unknown.
        project = support.project_fixture("handoff/v4-pilot.soundgraph.json")
        result = validate(copy.deepcopy(project["graph"]))
        self.assertEqual(support.error_code(result), "UNKNOWN_MODULE")
        self.assertIn("anae.subgraph.", result["error"]["message"])

    def test_the_catalog_has_the_accepted_module_versions(self):
        catalog = support.module_catalog()
        self.assertEqual(len(catalog), 28)
        keys = {f"{item['id']}@{item['version']}" for item in catalog}
        self.assertIn("anae.sine@0.1.0", keys)
        self.assertIn("anae.sample-player@0.2.0", keys)
        self.assertNotIn("anae.sine@0.2.0", keys)


class ValidationOrderTests(unittest.TestCase):
    def test_validation_returns_a_topological_order(self):
        graph = support.initial_graph()
        result = validate(graph)
        self.assertTrue(result["ok"])
        self.assertEqual(result["value"], ["osc"])

    def test_every_node_appears_once_in_the_order(self):
        # The expanded fixtures are plain graphs: they need no subgraph call
        # definitions, so this exercises node order on its own.
        fixture = support.project_fixture("plan-render/subgraph-expanded-0.2.0.json")
        for name in ("directGraph", "mixerGraph"):
            graph = copy.deepcopy(fixture[name])
            result = validate(graph)
            self.assertTrue(result["ok"], f"{name}: {result.get('error')}")
            self.assertEqual(sorted(result["value"]), sorted(every_node_id(graph)))

    def test_a_source_precedes_its_destination(self):
        graph = support.chained_graph()
        result = validate(graph)
        self.assertTrue(result["ok"])
        self.assertLess(result["value"].index("osc"), result["value"].index("amp"))

    def test_a_cycle_is_rejected(self):
        # Two mixers fed from each other: audio out to audio in on both sides.
        graph = support.initial_graph()
        graph["nodes"] = [
            {"id": "mix1", "moduleId": "anae.mixer", "moduleVersion": "0.1.0",
             "layerId": support.LAYER, "parameters": {"inputs": 1}},
            {"id": "mix2", "moduleId": "anae.mixer", "moduleVersion": "0.1.0",
             "layerId": support.LAYER, "parameters": {"inputs": 1}},
        ]
        graph["connections"] = [
            {"id": "one-two", "from": {"nodeId": "mix1", "portId": "audioOut"},
             "to": {"nodeId": "mix2", "portId": "in1"}},
            {"id": "two-one", "from": {"nodeId": "mix2", "portId": "audioOut"},
             "to": {"nodeId": "mix1", "portId": "in1"}},
        ]
        graph["output"] = {"nodeId": "mix2", "portId": "audioOut"}
        result = validate(graph)
        self.assertEqual(support.error_code(result), "INVALID_GRAPH")
        self.assertIn("cycle", result["error"]["message"])


class ExecutionPlanTests(unittest.TestCase):
    def test_plan_carries_the_validation_order(self):
        fixture = support.project_fixture("plan-render/subgraph-expanded-0.2.0.json")
        graph = copy.deepcopy(fixture["mixerGraph"])
        plan = build_execution_plan(graph, support.module_catalog())
        self.assertTrue(plan["ok"], plan.get("error"))
        self.assertEqual([entry["id"] for entry in plan["value"]["order"]],
                         validate(graph)["value"])
        for entry in plan["value"]["order"]:
            self.assertEqual(sorted(entry), ["id", "moduleId", "moduleVersion"])

    def test_plan_snapshot_is_a_detached_copy(self):
        graph = support.initial_graph()
        plan = build_execution_plan(graph, support.module_catalog())
        self.assertTrue(plan["ok"])
        graph["nodes"][0]["parameters"]["frequency"] = 1
        self.assertEqual(plan["value"]["snapshot"]["nodes"][0]["parameters"]["frequency"], 440)

    def test_a_graph_without_an_output_has_no_plan(self):
        graph = support.initial_graph()
        graph["output"] = None
        plan = build_execution_plan(graph, support.module_catalog())
        self.assertEqual(support.error_code(plan), "INVALID_GRAPH")
        self.assertIn("no output", plan["error"]["message"])

    def test_an_invalid_graph_reports_the_validation_error(self):
        graph = support.initial_graph()
        graph["nodes"][0]["parameters"]["frequency"] = 99999
        plan = build_execution_plan(graph, support.module_catalog())
        self.assertEqual(support.error_code(plan), "INVALID_GRAPH")

    def test_an_empty_editable_graph_validates_but_has_no_plan(self):
        graph = support.initial_graph()
        graph["nodes"] = []
        graph["connections"] = []
        graph["output"] = None
        self.assertTrue(validate(graph)["ok"])
        self.assertEqual(support.error_code(build_execution_plan(graph, support.module_catalog())),
                         "INVALID_GRAPH")


class ModuleBehaviourEdgeTests(unittest.TestCase):
    def test_missing_module_version_is_unknown(self):
        graph = support.initial_graph()
        graph["nodes"][0]["moduleVersion"] = "9.9.9"
        graph["output"] = {"nodeId": "osc", "portId": "audioOut"}
        graph["connections"] = []
        result = validate(graph)
        self.assertEqual(support.error_code(result), "UNKNOWN_MODULE")

    def test_mixer_lane_count_uses_the_declared_ports(self):
        graph = support.initial_graph()
        graph["nodes"] = [{"id": "mix", "moduleId": "anae.mixer", "moduleVersion": "0.1.0",
                           "layerId": support.LAYER, "parameters": {"inputs": 1}}]
        graph["connections"] = []
        graph["output"] = {"nodeId": "mix", "portId": "audioOut"}
        self.assertTrue(validate(graph)["ok"])

        graph["nodes"][0]["parameters"]["inputs"] = 9
        self.assertEqual(support.error_code(validate(graph)), "INVALID_GRAPH")


class InputCapabilitiesTests(unittest.TestCase):
    def test_mixer_lanes_accept_an_absent_source(self):
        from anae_core.input_capabilities import input_absent_behavior, input_accepts_absent_source

        self.assertTrue(input_accepts_absent_source("anae.mixer", "0.1.0", "in1"))
        self.assertTrue(input_accepts_absent_source("anae.mixer", "0.1.0", "in8"))
        self.assertEqual(input_absent_behavior("anae.mixer", "0.1.0", "in1")["kind"], "silence")
        self.assertIn("silence", input_absent_behavior("anae.mixer", "0.1.0", "in1")["note"])

    def test_other_ports_require_a_source(self):
        from anae_core.input_capabilities import input_accepts_absent_source

        self.assertFalse(input_accepts_absent_source("anae.gain", "0.1.0", "audioIn"))
        self.assertFalse(input_accepts_absent_source("anae.mixer", "0.1.0", "audioOut"))
        self.assertFalse(input_accepts_absent_source("anae.mixer", "9.9.9", "in1"))


if __name__ == "__main__":
    unittest.main()
