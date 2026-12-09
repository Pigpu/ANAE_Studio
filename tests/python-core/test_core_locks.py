"""Lock scopes, node locks and the same-batch unlock path."""

from __future__ import annotations

import unittest

import support


class LayerLockTests(unittest.TestCase):
    def test_locked_layer_blocks_a_valid_parameter_edit(self):
        graph = support.initial_graph()
        graph["layers"] = [{"id": support.LAYER, "name": "Tone", "locked": True}]
        core = support.create(graph)

        result = core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 0, "locked-edit"))

        self.assertEqual(support.error_code(result), "LOCKED_SCOPE")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), graph)
        self.assertIsNone(core.last_commit())

    def test_locked_layer_blocks_node_removal(self):
        graph = support.chained_graph()
        graph["layers"] = [{"id": support.LAYER, "name": "Tone", "locked": True}]
        core = support.create(graph)
        result = core.apply(support.remove_node(support.AMP, 0, "remove-locked"))
        self.assertEqual(support.error_code(result), "LOCKED_SCOPE")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), graph)

    def test_removing_a_source_whose_connection_ends_in_a_locked_layer_is_refused(self):
        graph = support.locked_target_graph()
        core = support.create(graph)
        result = core.apply(support.remove_node(support.OSC, 0, "remove-source-of-locked"))
        self.assertEqual(support.error_code(result), "LOCKED_SCOPE")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), graph)

    def test_removing_a_destination_whose_connection_starts_in_a_locked_layer_is_refused(self):
        graph = support.initial_graph()
        graph["layers"] = [
            {"id": support.LAYER, "name": "Tone", "locked": False},
            {"id": support.LOCKED_LAYER, "name": "Locked", "locked": True},
        ]
        graph["nodes"] = [
            {"id": support.OSC, "moduleId": "anae.sine", "moduleVersion": "0.1.0",
             "layerId": support.LOCKED_LAYER, "parameters": {support.FREQUENCY: 440}},
            support.gain_node(support.AMP, 0.5),
        ]
        graph["connections"] = [
            {"id": "locked-osc-amp", "from": {"nodeId": support.OSC, "portId": "audioOut"},
             "to": {"nodeId": support.AMP, "portId": "audioIn"}},
        ]
        graph["output"] = {"nodeId": support.AMP, "portId": "audioOut"}
        core = support.create(graph)

        result = core.apply(support.remove_node(support.AMP, 0, "remove-target-of-locked"))

        self.assertEqual(support.error_code(result), "LOCKED_SCOPE")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), graph)

    def test_locked_layer_blocks_connection_and_output_changes(self):
        graph = support.chained_graph()
        graph["layers"] = [{"id": support.LAYER, "name": "Tone", "locked": True}]
        core = support.create(graph)

        self.assertEqual(support.error_code(
            core.apply(support.remove_connection("osc-to-amp", 0, "cut-locked"))), "LOCKED_SCOPE")
        self.assertEqual(support.error_code(
            core.apply(support.set_output(None, expected_revision=0, command_id="clear-locked"))),
            "LOCKED_SCOPE")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), graph)


class NodeLockTests(unittest.TestCase):
    def test_locked_node_protects_parameters_removal_and_output(self):
        core = support.create(options={"allowNodeLock": True})
        locked = support.unwrap(core.apply(support.lock_node(support.OSC, True, 0, "lock-osc")))
        self.assertTrue(support.node_of(locked, support.OSC)["locked"])

        self.assertEqual(support.error_code(
            core.apply(support.set_parameter(support.OSC, support.FREQUENCY, 880, 1, "edit-locked"))),
            "LOCKED_SCOPE")
        self.assertEqual(support.error_code(
            core.apply(support.remove_node(support.OSC, 1, "remove-locked"))), "LOCKED_SCOPE")
        self.assertEqual(support.error_code(
            core.apply(support.set_output(None, expected_revision=1, command_id="clear-locked-output"))),
            "LOCKED_SCOPE")

        unlocked = support.unwrap(core.apply(support.lock_node(support.OSC, False, 1, "unlock-osc")))
        self.assertEqual(unlocked["revision"], 2)
        edited = support.unwrap(core.apply(
            support.set_parameter(support.OSC, support.FREQUENCY, 880, 2, "edit-unlocked")))
        self.assertEqual(support.frequency_of(edited), 880)

    def test_locked_node_protects_connections_and_adjacent_nodes(self):
        core = support.create(support.chained_graph(), options={"allowNodeLock": True})
        support.unwrap(core.apply(support.lock_node(support.OSC, True, 0, "lock-chain-osc")))

        self.assertEqual(support.error_code(
            core.apply(support.remove_connection("osc-to-amp", 1, "remove-locked-line"))),
            "LOCKED_SCOPE")
        self.assertEqual(support.error_code(
            core.apply(support.remove_node(support.AMP, 1, "remove-adjacent"))), "LOCKED_SCOPE")

    def test_locked_layer_still_protects_node_lock_changes(self):
        graph = support.chained_graph()
        graph["layers"] = [{"id": support.LAYER, "name": "Tone", "locked": True}]
        core = support.create(graph, options={"allowNodeLock": True})
        result = core.apply(support.lock_node(support.AMP, True, 0, "lock-in-locked-layer"))
        self.assertEqual(support.error_code(result), "LOCKED_SCOPE")

    def test_a_locked_node_added_with_the_batch_is_protected_from_the_start(self):
        core = support.create(options={"allowNodeLock": True})
        command = support.command([
            support.operation("node.add", node={
                **support.gain_node(), "locked": True,
            }),
            support.operation("parameter.set", nodeId=support.AMP, parameterId=support.GAIN, value=0.25),
        ], 0, "add-locked-then-edit")
        result = core.apply(command)
        self.assertEqual(support.error_code(result), "LOCKED_SCOPE")
        self.assertIsNone(core.last_commit())


class SameBatchLockTests(unittest.TestCase):
    def test_a_node_lock_taken_in_the_batch_protects_the_rest_of_that_batch(self):
        core = support.create(support.chained_graph(), options={"allowNodeLock": True})
        command = support.command([
            support.operation("parameter.set", nodeId=support.OSC, parameterId=support.FREQUENCY, value=880),
            support.operation("node.lock.set", nodeId=support.OSC, locked=True),
            support.operation("connection.remove", connectionId="osc-to-amp"),
        ], 0, "lock-then-break")

        result = core.apply(command)

        self.assertEqual(support.error_code(result), "LOCKED_SCOPE")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), support.chained_graph())
        self.assertIsNone(core.last_commit())

    def test_unlocking_a_node_in_the_batch_reopens_the_rest_of_that_batch(self):
        graph = support.initial_graph()
        graph["nodes"][0]["locked"] = True
        core = support.create(graph, options={"allowNodeLock": True})
        command = support.command([
            support.operation("node.lock.set", nodeId=support.OSC, locked=False),
            support.operation("parameter.set", nodeId=support.OSC, parameterId=support.FREQUENCY, value=880),
        ], 0, "unlock-then-edit")

        saved = support.unwrap(core.apply(command))

        self.assertEqual(support.frequency_of(saved), 880)
        self.assertFalse(support.node_of(saved, support.OSC)["locked"])
        self.assertEqual(saved["revision"], 1)

    def test_unlocking_a_layer_in_the_batch_does_not_reopen_that_batch(self):
        # A layer that was locked when the batch started keeps protecting its
        # nodes for the whole batch, even after a layer.lock.set(false) op.
        graph = support.chained_graph()
        graph["layers"] = [{"id": support.LAYER, "name": "Tone", "locked": True}]
        core = support.create(graph, options={"allowLayerLock": True})
        command = support.command([
            support.operation("layer.lock.set", layerId=support.LAYER, locked=False),
            support.operation("parameter.set", nodeId=support.AMP, parameterId=support.GAIN, value=0.25),
        ], 0, "unlock-layer-then-edit")

        result = core.apply(command)

        self.assertEqual(support.error_code(result), "LOCKED_SCOPE")
        self.assertEqual(support.unwrap(core.read_graph(support.GRAPH_ID)), graph)
        self.assertIsNone(core.last_commit())

    def test_locking_a_layer_in_the_batch_protects_its_nodes_for_the_rest_of_the_batch(self):
        core = support.create(support.chained_graph(), options={"allowLayerLock": True})
        command = support.command([
            support.operation("layer.lock.set", layerId=support.LAYER, locked=True),
            support.operation("parameter.set", nodeId=support.AMP, parameterId=support.GAIN, value=0.25),
        ], 0, "lock-layer-then-edit")

        result = core.apply(command)

        self.assertEqual(support.error_code(result), "LOCKED_SCOPE")
        self.assertIsNone(core.last_commit())

    def test_a_node_added_into_a_layer_locked_in_the_batch_is_refused(self):
        core = support.create(options={"allowLayerLock": True, "allowNodeLock": True})
        command = support.command([
            support.operation("layer.lock.set", layerId=support.LAYER, locked=True),
            support.operation("node.add", node=support.gain_node()),
        ], 0, "lock-layer-then-add")
        result = core.apply(command)
        self.assertEqual(support.error_code(result), "LOCKED_SCOPE")


if __name__ == "__main__":
    unittest.main()
