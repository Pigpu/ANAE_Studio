"""Valid edits for every ordinary graph operation, and the commit event."""

from __future__ import annotations

import unittest

import support


class ParameterEditTests(unittest.TestCase):
    def test_parameter_edit_saves_the_next_revision_and_publishes_one_commit(self):
        core = support.create()
        before = support.unwrap(core.read_graph(support.GRAPH_ID))
        command = support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "raise-pitch")

        saved = support.unwrap(core.apply(command))

        self.assertEqual(support.frequency_of(before), 440)
        self.assertEqual(support.frequency_of(saved), 880)
        self.assertEqual(saved["revision"], 1)
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), saved)
        self.assertEqual(core.last_commit(), {
            "schemaVersion": "0.2.0",
            "taskId": "raise-pitch",
            "sequence": 1,
            "type": "graph.committed",
            "payload": {
                "graphId": support.GRAPH_ID,
                "revision": 1,
                "commandId": "raise-pitch",
                "operations": command["operations"],
            },
        })

    def test_parameter_values_arrive_as_int_when_they_are_integral(self):
        # JavaScript has one number type; 659.0 and 659 are the same value there.
        core = support.create()
        saved = support.unwrap(core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 659.0, 0, "float-value")))
        self.assertEqual(support.frequency_of(saved), 659)
        self.assertIsInstance(support.frequency_of(saved), int)

    def test_commit_operations_are_recorded_in_batch_order(self):
        core = support.create()
        command = support.command([
            support.operation("parameter.set", nodeId=support.OSC, parameterId=support.FREQUENCY, value=550),
            support.operation("parameter.set", nodeId=support.OSC, parameterId=support.FREQUENCY, value=660),
        ], 0, "two-steps")
        saved = support.unwrap(core.apply(command))

        self.assertEqual(support.frequency_of(saved), 660)
        self.assertEqual(saved["revision"], 1)
        self.assertEqual(core.last_commit()["payload"]["operations"], command["operations"])


class EnvelopeEditTests(unittest.TestCase):
    def test_envelope_set_writes_points_and_removes_them_with_null(self):
        core = support.create()
        points = [{"timeSeconds": 0.0, "value": 220}, {"timeSeconds": 0.5, "value": 880}]

        saved = support.unwrap(core.apply(
            support.set_envelope(support.OSC, support.FREQUENCY, points, 0, "envelope-on")))
        self.assertEqual(support.node_of(saved, support.OSC)["envelopes"][support.FREQUENCY], points)
        self.assertEqual(saved["revision"], 1)

        cleared = support.unwrap(core.apply(
            support.set_envelope(support.OSC, support.FREQUENCY, None, 1, "envelope-off")))
        self.assertEqual(support.node_of(cleared, support.OSC)["envelopes"], {})
        self.assertEqual(cleared["revision"], 2)

    def test_envelope_set_requires_the_parameter_to_be_automatable(self):
        graph = support.initial_graph()
        graph["nodes"][0]["parameters"][support.FREQUENCY] = 440
        core = support.create(graph)
        result = core.apply(support.set_envelope(support.OSC, "missing", [{"timeSeconds": 0, "value": 1}],
                                                0, "bad-envelope"))
        self.assertEqual(support.error_code(result), "INVALID_GRAPH")


class NodeEditTests(unittest.TestCase):
    def test_adds_a_node_and_connects_it_in_one_batch(self):
        core = support.create()
        command = support.command([
            support.operation("node.add", node=support.gain_node()),
            support.operation("connection.add", connection={
                "id": "osc-to-amp",
                "from": {"nodeId": support.OSC, "portId": "audioOut"},
                "to": {"nodeId": support.AMP, "portId": "audioIn"},
            }),
            support.operation("output.set", output={"nodeId": support.AMP, "portId": "audioOut"}),
        ], 0, "build-chain")

        saved = support.unwrap(core.apply(command))

        self.assertEqual([node["id"] for node in saved["nodes"]], [support.OSC, support.AMP])
        self.assertEqual([connection["id"] for connection in saved["connections"]], ["osc-to-amp"])
        self.assertEqual(saved["output"], {"nodeId": support.AMP, "portId": "audioOut"})
        self.assertEqual(saved["revision"], 1)

    def test_removing_a_node_cascades_to_connections_timeline_and_output(self):
        graph = support.trigger_graph()
        graph["nodes"].append(support.gain_node())
        graph["connections"] = [
            {"id": "pluck-amp", "from": {"nodeId": support.PLUCK, "portId": "audioOut"},
             "to": {"nodeId": support.AMP, "portId": "audioIn"}},
        ]
        graph["output"] = {"nodeId": support.AMP, "portId": "audioOut"}
        core = support.create(graph)
        support.unwrap(core.apply(support.add_trigger("hit", time_seconds=0.25, expected_revision=0,
                                                      command_id="add-event")))

        saved = support.unwrap(core.apply(support.remove_node(support.AMP, 1, "remove-amp")))

        self.assertEqual([node["id"] for node in saved["nodes"]], [support.PLUCK])
        self.assertEqual(saved["connections"], [])
        self.assertIsNone(saved["output"])
        self.assertEqual([event["id"] for event in saved["timeline"]], ["hit"])
        self.assertEqual(saved["revision"], 2)


class ConnectionAndOutputTests(unittest.TestCase):
    def test_removes_one_connection_and_keeps_an_unrelated_output(self):
        core = support.create(support.chained_graph())
        saved = support.unwrap(core.apply(support.remove_connection("osc-to-amp", 0, "cut-line")))

        self.assertEqual(saved["connections"], [])
        self.assertEqual(saved["output"], {"nodeId": support.AMP, "portId": "audioOut"})
        self.assertEqual(saved["revision"], 1)

    def test_output_can_be_cleared(self):
        core = support.create(support.chained_graph())
        saved = support.unwrap(core.apply(support.set_output(None, expected_revision=0, command_id="clear-output")))
        self.assertIsNone(saved["output"])
        self.assertEqual(saved["revision"], 1)


class LayerEditTests(unittest.TestCase):
    def test_adds_a_layer_and_locks_it_through_the_trusted_host_path(self):
        core = support.create(options={"allowLayerLock": True})
        added = support.unwrap(core.apply(support.add_layer("fx", "Effects", False, 0, "add-fx")))

        self.assertEqual([layer["id"] for layer in added["layers"]], [support.LAYER, "fx"])
        self.assertEqual(added["revision"], 1)

        locked = support.unwrap(core.apply(support.lock_layer("fx", True, 1, "lock-fx")))
        self.assertTrue(next(layer for layer in locked["layers"] if layer["id"] == "fx")["locked"])
        self.assertEqual(locked["revision"], 2)

        unlocked = support.unwrap(core.apply(support.lock_layer("fx", False, 2, "unlock-fx")))
        self.assertFalse(next(layer for layer in unlocked["layers"] if layer["id"] == "fx")["locked"])
        self.assertEqual(unlocked["revision"], 3)

    def test_layer_add_needs_host_permission_only_when_the_layer_starts_locked(self):
        core = support.create()
        result = core.apply(support.add_layer("fx", "Effects", True, 0, "add-locked-layer"))
        self.assertEqual(support.error_code(result), "LOCKED_SCOPE")
        self.assertIsNone(core.last_commit())


class TimelineEditTests(unittest.TestCase):
    def test_adds_and_removes_a_trigger_event(self):
        core = support.create(support.trigger_graph())
        added = support.unwrap(core.apply(support.add_trigger("hit", time_seconds=1.5, expected_revision=0,
                                                              command_id="add-hit")))
        self.assertEqual(added["timeline"], [{
            "id": "hit", "type": "trigger", "timeSeconds": 1.5,
            "target": {"nodeId": support.PLUCK, "portId": "triggerIn"},
        }])
        self.assertEqual(added["revision"], 1)

        removed = support.unwrap(core.apply(support.remove_timeline_event("hit", 1, "remove-hit")))
        self.assertEqual(removed["timeline"], [])
        self.assertEqual(removed["revision"], 2)

    def test_trigger_must_target_an_event_input(self):
        core = support.create()
        result = core.apply(support.add_trigger("hit", node_id=support.OSC, port_id="audioOut",
                                                expected_revision=0, command_id="bad-target"))
        self.assertEqual(support.error_code(result), "INVALID_GRAPH")


class NodeLockEditTests(unittest.TestCase):
    def test_locks_and_unlocks_a_node_when_the_host_allows_it(self):
        core = support.create(options={"allowNodeLock": True})
        locked = support.unwrap(core.apply(support.lock_node(support.OSC, True, 0, "lock-osc")))
        self.assertTrue(support.node_of(locked, support.OSC)["locked"])
        self.assertEqual(locked["revision"], 1)

        unlocked = support.unwrap(core.apply(support.lock_node(support.OSC, False, 1, "unlock-osc")))
        self.assertFalse(support.node_of(unlocked, support.OSC)["locked"])
        self.assertEqual(unlocked["revision"], 2)

    def test_node_locking_is_refused_without_host_permission(self):
        core = support.create()
        result = core.apply(support.lock_node(support.OSC, True, 0, "lock-denied"))
        self.assertEqual(support.error_code(result), "LOCKED_SCOPE")
        self.assertIsNone(core.last_commit())


if __name__ == "__main__":
    unittest.main()
