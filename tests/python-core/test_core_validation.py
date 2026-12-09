"""Unit coverage for the ported SoundGraph validator."""

from __future__ import annotations

import copy
import unittest

import support
from anae_core import error_code, validate_graph


def validate(graph: dict) -> dict:
    return validate_graph(graph, copy.deepcopy(support.DEFINITIONS))


class StructuralValidationTests(unittest.TestCase):
    def test_accepts_the_fixture_graphs(self):
        for name in ("initial", "chained", "lockedTarget", "trigger"):
            self.assertTrue(validate(support.graph(name))["ok"], name)

    def test_rejects_duplicate_node_ids(self):
        graph = support.initial_graph()
        graph["nodes"].append(copy.deepcopy(graph["nodes"][0]))
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_an_unknown_layer_reference(self):
        graph = support.initial_graph()
        graph["nodes"][0]["layerId"] = "ghost"
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_duplicate_layer_ids(self):
        graph = support.initial_graph()
        graph["layers"].append(copy.deepcopy(graph["layers"][0]))
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_a_non_boolean_node_lock(self):
        graph = support.initial_graph()
        graph["nodes"][0]["locked"] = "yes"
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_a_node_lock_in_schema_0_1_0(self):
        graph = support.initial_graph()
        graph["schemaVersion"] = "0.1.0"
        graph["nodes"][0]["locked"] = True
        self.assertEqual(error_code(validate(graph)), "INVALID_SCHEMA")

    def test_rejects_an_unknown_module_version(self):
        graph = support.initial_graph()
        graph["nodes"][0]["moduleVersion"] = "9.9.9"
        self.assertEqual(error_code(validate(graph)), "UNKNOWN_MODULE")

    def test_rejects_an_out_of_range_parameter(self):
        graph = support.initial_graph()
        graph["nodes"][0]["parameters"][support.FREQUENCY] = 19.9
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_a_non_numeric_parameter(self):
        graph = support.initial_graph()
        graph["nodes"][0]["parameters"][support.FREQUENCY] = "440"
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")


class EnvelopeValidationTests(unittest.TestCase):
    def test_rejects_envelope_points_that_do_not_increase(self):
        graph = support.initial_graph()
        graph["nodes"][0]["envelopes"] = {support.FREQUENCY: [
            {"timeSeconds": 1.0, "value": 440},
            {"timeSeconds": 0.5, "value": 880},
        ]}
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_equal_envelope_times(self):
        graph = support.initial_graph()
        graph["nodes"][0]["envelopes"] = {support.FREQUENCY: [
            {"timeSeconds": 0.5, "value": 440},
            {"timeSeconds": 0.5, "value": 880},
        ]}
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_envelope_values_outside_the_parameter_range(self):
        graph = support.initial_graph()
        graph["nodes"][0]["envelopes"] = {support.FREQUENCY: [
            {"timeSeconds": 0.0, "value": 9000},
        ]}
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_an_empty_envelope(self):
        graph = support.initial_graph()
        graph["nodes"][0]["envelopes"] = {support.FREQUENCY: []}
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_an_envelope_on_a_missing_parameter(self):
        graph = support.initial_graph()
        graph["nodes"][0]["envelopes"] = {"ghost": [{"timeSeconds": 0.0, "value": 1}]}
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_an_envelope_on_a_non_automatable_parameter(self):
        graph = support.initial_graph()
        graph["nodes"] = [{
            "id": "mix", "moduleId": "anae.mixer", "moduleVersion": "0.1.0",
            "layerId": support.LAYER, "parameters": {"inputs": 2},
        }]
        graph["output"] = {"nodeId": "mix", "portId": "audioOut"}
        graph["nodes"][0]["envelopes"] = {"inputs": [{"timeSeconds": 0.0, "value": 2}]}
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")


class ConnectionValidationTests(unittest.TestCase):
    def test_rejects_a_connection_to_an_unknown_port(self):
        graph = support.chained_graph()
        graph["connections"][0]["to"]["portId"] = "ghost"
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_a_connection_with_mismatched_port_kinds(self):
        graph = support.chained_graph()
        graph["connections"][0]["to"]["portId"] = "modulationIn"
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_two_sources_on_one_input(self):
        graph = support.chained_graph()
        graph["nodes"].append({
            "id": "osc2", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
            "layerId": support.LAYER, "parameters": {support.FREQUENCY: 660},
        })
        graph["connections"].append({
            "id": "osc2-to-amp", "from": {"nodeId": "osc2", "portId": "audioOut"},
            "to": {"nodeId": support.AMP, "portId": "audioIn"},
        })
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_duplicate_connection_ids(self):
        graph = support.chained_graph()
        graph["nodes"].append({
            "id": "osc2", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
            "layerId": support.LAYER, "parameters": {support.FREQUENCY: 660},
        })
        graph["connections"].append({
            "id": "osc-to-amp", "from": {"nodeId": "osc2", "portId": "audioOut"},
            "to": {"nodeId": support.AMP, "portId": "modulationIn"},
        })
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_a_cycle(self):
        graph = support.chained_graph()
        graph["nodes"].append({
            "id": "amp2", "moduleId": "anae.gain", "moduleVersion": "0.1.0",
            "layerId": support.LAYER, "parameters": {support.GAIN: 0.5},
        })
        graph["connections"].append({
            "id": "amp-amp2", "from": {"nodeId": support.AMP, "portId": "audioOut"},
            "to": {"nodeId": "amp2", "portId": "audioIn"},
        })
        graph["connections"].append({
            "id": "amp2-amp", "from": {"nodeId": "amp2", "portId": "audioOut"},
            "to": {"nodeId": support.AMP, "portId": "modulationIn"},
        })
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")


class OutputAndTimelineValidationTests(unittest.TestCase):
    def test_rejects_an_output_that_is_not_an_audio_port(self):
        graph = support.chained_graph()
        graph["output"] = {"nodeId": support.AMP, "portId": "modulationIn"}
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_an_output_on_an_unknown_node(self):
        graph = support.chained_graph()
        graph["output"] = {"nodeId": "ghost", "portId": "audioOut"}
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_accepts_a_null_output(self):
        graph = support.chained_graph()
        graph["output"] = None
        self.assertTrue(validate(graph)["ok"])

    def test_rejects_duplicate_timeline_event_ids(self):
        graph = support.trigger_graph()
        event = {"id": "hit", "type": "trigger", "timeSeconds": 0.0,
                 "target": {"nodeId": support.PLUCK, "portId": "triggerIn"}}
        graph["timeline"] = [event, copy.deepcopy(event)]
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_a_timeline_trigger_that_is_not_an_event_input(self):
        graph = support.initial_graph()
        graph["timeline"] = [{"id": "hit", "type": "trigger", "timeSeconds": 0.0,
                              "target": {"nodeId": support.OSC, "portId": "audioOut"}}]
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_a_parameter_timeline_event_as_unsupported(self):
        graph = support.initial_graph()
        graph["timeline"] = [{"id": "auto", "type": "parameter.set", "timeSeconds": 0.0,
                              "nodeId": support.OSC, "parameterId": support.FREQUENCY, "value": 660}]
        self.assertEqual(error_code(validate(graph)), "UNSUPPORTED_CAPABILITY")

    def test_rejects_a_negative_timeline_time(self):
        graph = support.trigger_graph()
        graph["timeline"] = [{"id": "hit", "type": "trigger", "timeSeconds": -1.0,
                              "target": {"nodeId": support.PLUCK, "portId": "triggerIn"}}]
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_rejects_event_payload_data(self):
        graph = support.trigger_graph()
        graph["timeline"] = [{"id": "hit", "type": "trigger", "timeSeconds": 0.0,
                              "target": {"nodeId": support.PLUCK, "portId": "triggerIn"},
                              "payload": {"velocity": 0.8}}]
        self.assertEqual(error_code(validate(graph)), "UNSUPPORTED_CAPABILITY")


class MixerPortValidationTests(unittest.TestCase):
    @staticmethod
    def mixer_graph(inputs_value) -> dict:
        return {
            "schemaVersion": "0.2.0", "graphId": support.GRAPH_ID, "revision": 0, "seed": 1,
            "layers": [{"id": support.LAYER, "name": "Tone", "locked": False}],
            "nodes": [
                {"id": "mix", "moduleId": "anae.mixer", "moduleVersion": "0.1.0",
                 "layerId": support.LAYER, "parameters": {"inputs": inputs_value}},
                {"id": support.OSC, "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                 "layerId": support.LAYER, "parameters": {support.FREQUENCY: 440}},
            ],
            "connections": [{"id": "osc-mix", "from": {"nodeId": support.OSC, "portId": "audioOut"},
                             "to": {"nodeId": "mix", "portId": "in1"}}],
            "timeline": [],
            "output": {"nodeId": "mix", "portId": "audioOut"},
        }

    def test_two_lanes_is_the_mixer_default(self):
        graph = self.mixer_graph(2)
        graph["nodes"][0]["parameters"] = {}
        self.assertTrue(validate(graph)["ok"])

    def test_lane_count_can_be_reduced(self):
        self.assertTrue(validate(self.mixer_graph(1))["ok"])

    def test_a_port_beyond_the_declared_lane_count_is_unknown(self):
        graph = self.mixer_graph(1)
        graph["connections"][0]["to"]["portId"] = "in2"
        self.assertEqual(error_code(validate(graph)), "INVALID_GRAPH")

    def test_lane_count_outside_one_to_eight_is_rejected(self):
        self.assertEqual(error_code(validate(self.mixer_graph(0))), "INVALID_GRAPH")
        self.assertEqual(error_code(validate(self.mixer_graph(9))), "INVALID_GRAPH")

    def test_fractional_lane_count_is_rejected(self):
        self.assertEqual(error_code(validate(self.mixer_graph(1.5))), "INVALID_GRAPH")


if __name__ == "__main__":
    unittest.main()
