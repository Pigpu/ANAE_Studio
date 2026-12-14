"""M3-02c SDK-programming skill tests (no model network calls)."""

from __future__ import annotations

import json
import unittest

from anae_agent import programming
from anae_sdk import create_sdk
from anae_sdk.module_catalog import load_module_catalog


def make_sdk():
    return create_sdk(load_module_catalog())


def make_base(sdk):
    session = sdk.create_project("metal-hit")["value"]
    document = session.read_document()
    return session, document


class PromptTest(unittest.TestCase):
    def test_prompt_uses_the_real_catalog_and_graph(self) -> None:
        sdk = make_sdk()
        session, _document = make_base(sdk)
        catalog = programming.module_catalog(session)
        messages = programming.build_prompt("做一声清脆的金属碰撞", catalog,
                                            session.read_graph())
        self.assertEqual([item["role"] for item in messages], ["system", "user"])
        self.assertIn("anae.sine", messages[1]["content"])
        self.assertIn("minimum", messages[1]["content"])
        self.assertIn("做一声清脆的金属碰撞", messages[1]["content"])
        ids = {entry["id"] for entry in catalog}
        self.assertIn("anae.sine", ids)
        self.assertTrue(all("parameters" in entry for entry in catalog))

    def test_prompt_rejects_empty_and_oversized_instructions(self) -> None:
        sdk = make_sdk()
        session, _ = make_base(sdk)
        with self.assertRaises(programming.ProgrammingError):
            programming.build_prompt("", [], session.read_graph())
        with self.assertRaises(programming.ProgrammingError):
            programming.build_prompt("x" * (programming.MAX_INSTRUCTION_CHARS + 1), [],
                                     session.read_graph())

    def test_graph_summary_is_compact(self) -> None:
        sdk = make_sdk()
        session, _ = make_base(sdk)
        graph = session.read_graph()
        summary = programming.graph_summary(graph)
        self.assertEqual(summary["graphId"], graph["graphId"])
        self.assertEqual(summary["nodes"], [])
        self.assertNotIn("definitions", summary)


class ParseTest(unittest.TestCase):
    def test_valid_envelope(self) -> None:
        summary, operations = programming.parse_envelope(json.dumps({
            "summary": "金属碰撞",
            "operations": [{"type": "node.add", "node": {"id": "n1"}}],
        }))
        self.assertEqual(summary, "金属碰撞")
        self.assertEqual(operations[0]["type"], "node.add")

    def test_code_fence_is_accepted(self) -> None:
        text = "```json\n" + json.dumps({
            "summary": "s", "operations": [{"type": "output.set", "output": None}]}) + "\n```"
        summary, operations = programming.parse_envelope(text)
        self.assertEqual(summary, "s")
        self.assertEqual(operations[0]["type"], "output.set")

    def test_unknown_operation_rejects_the_whole_batch(self) -> None:
        text = json.dumps({"summary": "s", "operations": [
            {"type": "node.add", "node": {"id": "n1"}},
            {"type": "run.python", "source": "print(1)"},
        ]})
        with self.assertRaises(programming.ProgrammingError) as caught:
            programming.parse_envelope(text)
        self.assertEqual(caught.exception.code, "DRAFT_INVALID")
        self.assertTrue(caught.exception.diagnostics)

    def test_invalid_json_and_shapes(self) -> None:
        for text in ("not json", "[]", json.dumps({"summary": 1, "operations": []}),
                     json.dumps({"summary": "s", "operations": {}})):
            with self.assertRaises(programming.ProgrammingError):
                programming.parse_envelope(text)

    def test_empty_operations_are_reported(self) -> None:
        with self.assertRaises(programming.ProgrammingError) as caught:
            programming.parse_envelope(json.dumps({"summary": "没有可用模块", "operations": []}))
        self.assertEqual(caught.exception.code, "DRAFT_EMPTY")

    def test_operation_budget(self) -> None:
        operations = [{"type": "parameter.set", "nodeId": "n", "parameterId": "p",
                       "value": 1}
                      for _ in range(programming.MAX_OPERATIONS + 1)]
        with self.assertRaises(programming.ProgrammingError) as caught:
            programming.parse_envelope(json.dumps({"summary": "s", "operations": operations}))
        self.assertEqual(caught.exception.code, "DRAFT_OVER_BUDGET")


class DraftBuildTest(unittest.TestCase):
    def _operations(self) -> list:
        return [
            {"type": "node.add", "node": {
                "id": "metal-1", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {"frequency": 2400}}},
            {"type": "output.set", "output": {"nodeId": "metal-1", "portId": "audioOut"}},
        ]

    def test_valid_operations_build_an_isolated_draft(self) -> None:
        sdk = make_sdk()
        session, document = make_base(sdk)
        base_graph = session.read_graph()
        operations = [
            {"type": "node.add", "node": {
                "id": "metal-1", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {"frequency": 2400}}},
            {"type": "parameter.set", "nodeId": "metal-1",
             "parameterId": "frequency", "value": 3200},
            {"type": "output.set", "output": {"nodeId": "metal-1", "portId": "audioOut"}},
        ]
        drafts_before = len(sdk.sessions()["value"])
        draft = programming.apply_operations(sdk, document, operations)
        self.assertEqual([node["id"] for node in draft["graph"]["nodes"]], ["metal-1"])
        self.assertEqual(draft["graph"]["nodes"][0]["parameters"]["frequency"], 3200)
        self.assertEqual(draft["graph"]["output"], {"nodeId": "metal-1",
                                                    "portId": "audioOut"})
        # The base session and document are untouched, and the temp session is closed.
        self.assertEqual(session.read_graph()["nodes"], base_graph["nodes"])
        self.assertEqual(len(sdk.sessions()["value"]), drafts_before)

    def test_unknown_module_is_rejected_with_diagnostics(self) -> None:
        sdk = make_sdk()
        _session, document = make_base(sdk)
        with self.assertRaises(programming.ProgrammingError) as caught:
            programming.apply_operations(sdk, document, [{
                "type": "node.add", "node": {
                    "id": "n", "moduleId": "anae.not_a_module", "moduleVersion": "9.9.9",
                    "layerId": "main", "parameters": {}}}])
        self.assertEqual(caught.exception.code, "DRAFT_INVALID")
        self.assertTrue(caught.exception.message)

    def test_wrong_port_is_rejected(self) -> None:
        sdk = make_sdk()
        _session, document = make_base(sdk)
        with self.assertRaises(programming.ProgrammingError) as caught:
            programming.apply_operations(sdk, document, [
                {"type": "node.add", "node": {
                    "id": "n1", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                    "layerId": "main", "parameters": {}}},
                {"type": "connection.add", "connection": {
                    "id": "bad", "from": {"nodeId": "n1", "portId": "audioOut"},
                    "to": {"nodeId": "n1", "portId": "noPort"}}},
            ])
        self.assertEqual(caught.exception.code, "DRAFT_INVALID")

    def test_out_of_range_parameter_is_rejected(self) -> None:
        sdk = make_sdk()
        _session, document = make_base(sdk)
        with self.assertRaises(programming.ProgrammingError):
            programming.apply_operations(sdk, document, [
                {"type": "node.add", "node": {
                    "id": "n1", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                    "layerId": "main", "parameters": {"frequency": 999_999}}},
                {"type": "output.set", "output": {"nodeId": "n1", "portId": "audioOut"}},
            ])

    def test_diff_reports_nodes_parameters_and_output(self) -> None:
        base = {"nodes": [{"id": "a", "moduleId": "anae.sine",
                           "parameters": {"frequency": 220}}],
                "connections": [], "output": None}
        draft = {"nodes": [
                     {"id": "a", "moduleId": "anae.sine",
                      "parameters": {"frequency": 440}},
                     {"id": "b", "moduleId": "anae.gain", "parameters": {}}],
                 "connections": [{"id": "c", "from": {"nodeId": "a", "portId": "audioOut"},
                                  "to": {"nodeId": "b", "portId": "audioIn"}}],
                 "output": {"nodeId": "b", "portId": "audioOut"}}
        diff = programming.graph_diff(base, draft)
        self.assertEqual([node["id"] for node in diff["addedNodes"]], ["b"])
        self.assertEqual(diff["addedConnections"][0]["id"], "c")
        self.assertEqual(diff["changedParameters"][0]["before"], 220)
        self.assertEqual(diff["changedParameters"][0]["after"], 440)
        self.assertTrue(diff["outputChanged"])
        self.assertTrue(programming.check_code_size("project = anae.open()"))

    def test_code_size_limit(self) -> None:
        with self.assertRaises(programming.ProgrammingError):
            programming.check_code_size("x" * (programming.MAX_CODE_BYTES + 1))


if __name__ == "__main__":
    unittest.main()
