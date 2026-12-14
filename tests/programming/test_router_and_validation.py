"""M3-02 repair: router prompt/parse, catalog fidelity and structured validation."""

from __future__ import annotations

import json
import unittest

from anae_agent import programming
from anae_sdk import create_sdk
from anae_sdk.module_catalog import load_module_catalog


def make_session():
    sdk = create_sdk(load_module_catalog())
    return sdk, sdk.create_project("repair-test")["value"]


class CatalogContextTest(unittest.TestCase):
    def test_catalog_has_type_unit_range(self) -> None:
        _sdk, session = make_session()
        catalog = programming.module_catalog(session)
        noise = next(item for item in catalog if item["id"] == "anae.noise-burst")
        param = noise["parameters"][0]
        self.assertEqual(param["id"], "duration")
        self.assertEqual(param["type"], "number")
        self.assertEqual(param["unit"], "s")
        self.assertEqual(param["minimum"], 0.005)
        self.assertEqual(param["maximum"], 0.08)
        self.assertEqual(param["default"], 0.018)
        self.assertIsInstance(param["automatable"], bool)
        sine = next(item for item in catalog if item["id"] == "anae.sine")
        self.assertTrue(sine["parameters"][0]["automatable"])

    def test_context_contains_real_graph_and_revision(self) -> None:
        _sdk, session = make_session()
        context = programming.build_context(session)
        self.assertIn("catalog", context)
        self.assertIn("graph", context)
        self.assertEqual(context["revision"], session.revision())
        self.assertTrue(any(item["id"] == "anae.modal-resonator"
                            for item in context["catalog"]))


class ValidationDiagnosticsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.sdk, self.session = make_session()
        self.catalog = programming.module_catalog(self.session)
        self.graph = self.session.read_graph()

    def validate(self, operations):
        return programming.validate_operations(
            self.session, self.catalog, self.graph, operations)

    def test_out_of_range_reports_node_value_range_unit_and_suggestion(self) -> None:
        diagnostics = self.validate([{
            "type": "node.add",
            "node": {"id": "burst-1", "moduleId": "anae.noise-burst",
                     "moduleVersion": "0.1.0", "layerId": "main",
                     "parameters": {"duration": 2.0}},
        }])
        self.assertEqual(len(diagnostics), 1)
        item = diagnostics[0]
        self.assertEqual(item["code"], "OUT_OF_RANGE")
        self.assertEqual(item["nodeId"], "burst-1")
        self.assertEqual(item["parameterId"], "duration")
        self.assertEqual(item["value"], 2.0)
        self.assertEqual(item["allowedRange"], {"minimum": 0.005, "maximum": 0.08})
        self.assertEqual(item["unit"], "s")
        self.assertIn("0.005", item["suggestion"])
        self.assertEqual(item["operationIndex"], 1)

    def test_unknown_parameter_lists_valid_ids(self) -> None:
        diagnostics = self.validate([{
            "type": "node.add",
            "node": {"id": "r-1", "moduleId": "anae.modal-resonator",
                     "moduleVersion": "0.1.0", "layerId": "main",
                     "parameters": {"resonance": 2}},
        }])
        self.assertEqual(diagnostics[0]["code"], "UNKNOWN_PARAMETER")
        self.assertIn("frequency", diagnostics[0]["suggestion"])

    def test_wrong_port_and_unknown_module(self) -> None:
        diagnostics = self.validate([
            {"type": "node.add", "node": {
                "id": "n-1", "moduleId": "anae.noise-burst", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {}}},
            {"type": "node.add", "node": {
                "id": "r-1", "moduleId": "anae.modal-resonator", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {}}},
            {"type": "connection.add", "connection": {
                "id": "c-1", "from": {"nodeId": "n-1", "portId": "audioOut"},
                "to": {"nodeId": "r-1", "portId": "missing"}}},
            {"type": "node.add", "node": {
                "id": "bad", "moduleId": "anae.fictional", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {}}},
        ])
        codes = [item["code"] for item in diagnostics]
        self.assertIn("UNKNOWN_PORT", codes)
        self.assertIn("UNKNOWN_MODULE", codes)
        port = next(item for item in diagnostics if item["code"] == "UNKNOWN_PORT")
        self.assertEqual(port["nodeId"], "r-1")
        self.assertIn("audioIn", port["suggestion"])

    def test_valid_metal_batch_passes(self) -> None:
        operations = [
            {"type": "node.add", "node": {
                "id": "burst", "moduleId": "anae.noise-burst",
                "moduleVersion": "0.1.0", "layerId": "main",
                "parameters": {"duration": 0.012}}},
            {"type": "node.add", "node": {
                "id": "metal", "moduleId": "anae.modal-resonator",
                "moduleVersion": "0.1.0", "layerId": "main",
                "parameters": {"frequency": 1800, "decay": 0.35, "gain": 0.8}}},
            {"type": "connection.add", "connection": {
                "id": "burst-metal", "from": {"nodeId": "burst", "portId": "audioOut"},
                "to": {"nodeId": "metal", "portId": "audioIn"}}},
            {"type": "output.set", "output": {"nodeId": "metal", "portId": "audioOut"}},
        ]
        self.assertEqual(self.validate(operations), [])


class RepairPromptTest(unittest.TestCase):
    def test_repair_prompt_contains_diagnostics_and_previous_operations(self) -> None:
        _sdk, session = make_session()
        catalog = programming.module_catalog(session)
        graph = session.read_graph()
        diagnostics = [{"code": "OUT_OF_RANGE", "nodeId": "n1",
                        "parameterId": "duration", "allowedRange": {"minimum": 0.005,
                                                                    "maximum": 0.08},
                        "message": "too big", "suggestion": "use 0.02"}]
        previous = [{"type": "node.add", "node": {"id": "n1"}}]
        messages = programming.build_prompt("做金属碰撞", catalog, graph,
                                            diagnostics=diagnostics,
                                            previous_operations=previous)
        self.assertIn("上一版草稿没有通过宿主校验", messages[1]["content"])
        self.assertIn("OUT_OF_RANGE", messages[1]["content"])
        self.assertIn("use 0.02", messages[1]["content"])
        self.assertIn("node.add", messages[1]["content"])


class RouterTest(unittest.TestCase):
    def test_parse_actions_and_invalid_output(self) -> None:
        for action in ("chat", "project", "draft"):
            result = programming.parse_router(json.dumps({
                "action": action, "instruction": "做一声金属碰撞", "reason": "语义"}))
            self.assertEqual(result["action"], action)
            self.assertEqual(result["instruction"], "做一声金属碰撞")
        for text in ("not json", json.dumps({"action": "run-python"}),
                     json.dumps({"action": "chat", "instruction": 3})):
            if text == json.dumps({"action": "chat", "instruction": 3}):
                result = programming.parse_router(text)
                self.assertEqual(result["instruction"], "")
                continue
            with self.assertRaises(programming.ProgrammingError):
                programming.parse_router(text)

    def test_router_prompt_has_conversation_project_and_model_choice_rules(self) -> None:
        _sdk, session = make_session()
        messages = programming.build_router_prompt(
            "这个工程现在有哪些节点？",
            [{"role": "user", "text": "先做一个正弦"}, {"role": "assistant", "text": "好"}],
            programming.router_project_summary(session))
        self.assertIn("普通对话", messages[0]["content"])
        self.assertIn("不要依赖关键词", messages[0]["content"])
        self.assertIn("先做一个正弦", messages[1]["content"])
        self.assertIn("anae.sine", messages[1]["content"])

    def test_context_for_chat_and_project(self) -> None:
        _sdk, session = make_session()
        chat = json.loads(programming.context_for_action(session, "chat"))
        project = json.loads(programming.context_for_action(session, "project"))
        self.assertNotIn("modules", chat)
        self.assertIn("nodeCount", chat)
        self.assertIn("modules", project)
        self.assertTrue(any(item["id"] == "anae.sine" for item in project["modules"]))


if __name__ == "__main__":
    unittest.main()
