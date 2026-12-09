"""Read-only Core queries and starting-graph validation."""

from __future__ import annotations

import copy
import unittest

import support


class ReadGraphTests(unittest.TestCase):
    def test_reads_the_starting_graph_by_id(self):
        core = support.create()
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)),
                         support.initial_graph())

    def test_unknown_graph_id_is_not_found(self):
        core = support.create()
        result = core.read_graph("some-other-graph")
        self.assertEqual(support.error_code(result), "NOT_FOUND")
        self.assertNotIn("value", result)

    def test_read_graph_detaches_the_snapshot_from_core_state(self):
        core = support.create()
        snapshot = support.unwrap(core.read_graph(support.GRAPH_ID))
        snapshot["revision"] = 99
        snapshot["nodes"][0]["parameters"][support.FREQUENCY] = 1

        again = support.unwrap(core.read_graph(support.GRAPH_ID))
        self.assertEqual(again["revision"], 0)
        self.assertEqual(support.frequency_of(again), 440)

    def test_initial_graph_is_not_aliased_by_the_constructor(self):
        source = support.initial_graph()
        core = support.create(source)
        source["nodes"][0]["parameters"][support.FREQUENCY] = 1234

        self.assertEqual(support.frequency_of(support.unwrap(core.read_graph(support.GRAPH_ID))), 440)


class ModuleQueryTests(unittest.TestCase):
    def test_lists_the_registered_definitions(self):
        core = support.create()
        self.assertEqual(support.unwrap(core.list_modules()), support.DEFINITIONS)

    def test_module_list_is_a_detached_copy(self):
        core = support.create()
        modules = support.unwrap(core.list_modules())
        modules[0]["parameters"][0]["maximum"] = 1

        again = support.unwrap(core.list_modules())
        self.assertEqual(again[0]["parameters"][0]["maximum"], 8000)

    def test_describes_a_module_by_exact_id_and_version(self):
        core = support.create()
        definition = support.unwrap(core.describe_module("anae.sine", "0.1.0"))
        self.assertEqual(definition["id"], "anae.sine")
        self.assertEqual(definition["version"], "0.1.0")

    def test_describe_requires_the_exact_version(self):
        core = support.create()
        self.assertEqual(support.error_code(core.describe_module("anae.sine", "9.9.9")),
                         "UNKNOWN_MODULE")

    def test_last_commit_is_undefined_before_any_edit(self):
        self.assertIsNone(support.create().last_commit())


class CreationValidationTests(unittest.TestCase):
    def test_create_rejects_an_unknown_module(self):
        graph = support.initial_graph()
        graph["nodes"][0]["moduleId"] = "anae.missing"
        result = support.create_result(graph)
        self.assertEqual(support.error_code(result), "UNKNOWN_MODULE")
        self.assertNotIn("value", result)

    def test_create_rejects_a_parameter_outside_its_range(self):
        graph = support.initial_graph()
        graph["nodes"][0]["parameters"][support.FREQUENCY] = 9000
        self.assertEqual(support.error_code(support.create_result(graph)), "INVALID_GRAPH")

    def test_create_rejects_a_cycle(self):
        graph = support.chained_graph()
        graph["nodes"].append({
            "id": "amp2", "moduleId": "anae.gain", "moduleVersion": "0.1.0",
            "layerId": support.LAYER, "parameters": {"gain": 0.5},
        })
        graph["connections"] = [
            {"id": "osc-amp", "from": {"nodeId": "osc", "portId": "audioOut"},
             "to": {"nodeId": "amp", "portId": "audioIn"}},
            {"id": "amp-amp2", "from": {"nodeId": "amp", "portId": "audioOut"},
             "to": {"nodeId": "amp2", "portId": "audioIn"}},
            {"id": "amp2-amp", "from": {"nodeId": "amp2", "portId": "audioOut"},
             "to": {"nodeId": "amp", "portId": "modulationIn"}},
        ]
        self.assertEqual(support.error_code(support.create_result(graph)), "INVALID_GRAPH")

    def test_create_rejects_the_wrong_schema_version(self):
        graph = support.initial_graph()
        graph["schemaVersion"] = "9.0.0"
        self.assertEqual(support.error_code(support.create_result(graph)), "INVALID_SCHEMA")

    def test_legacy_0_1_0_graph_is_migrated_to_0_2_0(self):
        graph = support.initial_graph()
        graph["schemaVersion"] = "0.1.0"
        core = support.create(graph)
        migrated = support.unwrap(core.read_graph(support.GRAPH_ID))
        self.assertEqual(migrated["schemaVersion"], "0.2.0")
        self.assertEqual(migrated["revision"], 0)

    def test_constructor_copies_the_module_definitions(self):
        definitions = copy.deepcopy(support.DEFINITIONS)
        from anae_core import create_anae_core, unwrap

        core = unwrap(create_anae_core(support.initial_graph(), definitions))
        definitions[0]["parameters"][0]["maximum"] = 1
        self.assertEqual(unwrap(core.describe_module("anae.sine", "0.1.0"))["parameters"][0]["maximum"],
                         8000)


if __name__ == "__main__":
    unittest.main()
