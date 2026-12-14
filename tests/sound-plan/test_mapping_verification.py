"""M3-04a · plan→graph structural verification regression.

The mapping must prove the *built structure*, not the presence of ids: node ids,
module versions, parameter values, envelope points, connection endpoints, the
output endpoint and the audio path. These tests drive `map_plan_to_graph` with a
conforming candidate graph and then break exactly one thing at a time, so each
failure mode has a named expectation.

They also cover the equivalence side: an implementation that keeps every planned
element but adds helpers, tolerates floating-point rounding and uses equivalent
values must stay `implemented`.
"""

from __future__ import annotations

import copy
import json
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SERVICE_DIR = REPO_ROOT / "services" / "anae-api"
CORE_PYTHON = REPO_ROOT / "packages" / "anae-core" / "python"
for entry in (str(SERVICE_DIR), str(CORE_PYTHON)):
    if entry not in sys.path:
        sys.path.insert(0, entry)

from anae_agent import soundplan  # noqa: E402

CATALOG_PATH = CORE_PYTHON / "anae_sdk" / "module-catalog.json"


def load_catalog() -> list:
    raw = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    modules = raw["modules"] if isinstance(raw, dict) and "modules" in raw else raw
    return [{"id": module["id"], "version": module["version"],
             "description": module.get("description", ""),
             "inputs": module.get("inputs", []),
             "outputs": module.get("outputs", []),
             "parameters": module.get("parameters", [])}
            for module in modules]


CATALOG = load_catalog()


# ---------------------------------------------------------------------------
# Plans
# ---------------------------------------------------------------------------


def metal_plan() -> dict:
    """A crisp metal collision: excitation, two inharmonic modes, shared bus."""

    return {
        "schemaVersion": "1.0",
        "intent": {"summary": "清脆的金属碰撞", "designType": "oneshot",
                   "durationSeconds": 1.4, "sources": ["metal"]},
        "targets": {"attackMs": 2, "decayMs": 700},
        "layers": [
            {"layerId": "impact", "name": "冲击瞬态", "role": "短促宽频能量",
             "nodes": [{"nodeId": "impact-burst", "moduleId": "anae.noise-burst",
                        "moduleVersion": "0.1.0",
                        "parameters": {"duration": 0.012}}],
             "relations": [{"layerId": "ring", "kind": "feeds"}]},
            {"layerId": "ring", "name": "金属共振", "role": "非谐波模态共振",
             "nodes": [{"nodeId": "metal-low", "moduleId": "anae.modal-resonator",
                        "moduleVersion": "0.1.0",
                        "parameters": {"frequency": 420, "decay": 0.55,
                                       "gain": 0.7}},
                       {"nodeId": "metal-high", "moduleId": "anae.modal-resonator",
                        "moduleVersion": "0.1.0",
                        "parameters": {"frequency": 1900, "decay": 0.18,
                                       "gain": 0.45}}],
             "sharedNodeIds": ["metal-mix", "metal-out"]},
        ],
        "sharedNodes": [
            {"nodeId": "metal-mix", "moduleId": "anae.mixer",
             "moduleVersion": "0.1.0", "parameters": {"inputs": 2}},
            {"nodeId": "metal-out", "moduleId": "anae.gain",
             "moduleVersion": "0.1.0", "parameters": {"gain": 0.6},
             "envelopes": {"gain": [
                 {"timeSeconds": 0.0, "value": 0.9},
                 {"timeSeconds": 0.08, "value": 0.6},
                 {"timeSeconds": 1.3, "value": 0.0}]}},
        ],
        "connections": [
            {"connectionId": "burst-low",
             "from": {"nodeId": "impact-burst", "portId": "audioOut"},
             "to": {"nodeId": "metal-low", "portId": "audioIn"}},
            {"connectionId": "burst-high",
             "from": {"nodeId": "impact-burst", "portId": "audioOut"},
             "to": {"nodeId": "metal-high", "portId": "audioIn"}},
            {"connectionId": "low-mix",
             "from": {"nodeId": "metal-low", "portId": "audioOut"},
             "to": {"nodeId": "metal-mix", "portId": "in1"}},
            {"connectionId": "high-mix",
             "from": {"nodeId": "metal-high", "portId": "audioOut"},
             "to": {"nodeId": "metal-mix", "portId": "in2"}},
            {"connectionId": "mix-out",
             "from": {"nodeId": "metal-mix", "portId": "audioOut"},
             "to": {"nodeId": "metal-out", "portId": "audioIn"}},
        ],
        "output": {"nodeId": "metal-out", "portId": "audioOut"},
    }


def footstep_plan() -> dict:
    """A game footstep: material / speed / weight drive a step event."""

    return {
        "schemaVersion": "1.0",
        "intent": {"summary": "可按材质、速度和重量变化的脚步",
                   "designType": "procedural",
                   "sources": ["footstep"]},
        "targets": {"attackMs": 3, "decayMs": 180},
        "layers": [
            {"layerId": "step-transient", "name": "落步瞬态",
             "role": "鞋底接触地面的短促噪声",
             "nodes": [{"nodeId": "step-burst", "moduleId": "anae.noise-burst",
                        "moduleVersion": "0.1.0",
                        "parameters": {"duration": 0.02}}]},
            {"layerId": "step-body", "name": "脚步主体",
             "role": "地面材质决定的共振体",
             "nodes": [{"nodeId": "step-band", "moduleId": "anae.bandpass",
                        "moduleVersion": "0.1.0",
                        "parameters": {"frequency": 900, "q": 1.0}}],
             "sharedNodeIds": ["step-out"]},
            {"layerId": "step-tail", "name": "环境尾音",
             "role": "场地反射形成的短尾",
             "nodes": [{"nodeId": "step-room", "moduleId": "anae.reverb",
                        "moduleVersion": "0.1.0",
                        "parameters": {"tailSeconds": 0.4, "wet": 0.25}}],
             "sharedNodeIds": ["step-out"]},
        ],
        "sharedNodes": [
            {"nodeId": "step-mix", "moduleId": "anae.mixer",
             "moduleVersion": "0.1.0", "parameters": {"inputs": 2}},
            {"nodeId": "step-out", "moduleId": "anae.gain",
             "moduleVersion": "0.1.0", "parameters": {"gain": 0.55}},
        ],
        "connections": [
            {"connectionId": "burst-band",
             "from": {"nodeId": "step-burst", "portId": "audioOut"},
             "to": {"nodeId": "step-band", "portId": "audioIn"}},
            {"connectionId": "burst-room",
             "from": {"nodeId": "step-burst", "portId": "audioOut"},
             "to": {"nodeId": "step-room", "portId": "audioIn"}},
            {"connectionId": "band-mix",
             "from": {"nodeId": "step-band", "portId": "audioOut"},
             "to": {"nodeId": "step-mix", "portId": "in1"}},
            {"connectionId": "room-mix",
             "from": {"nodeId": "step-room", "portId": "audioOut"},
             "to": {"nodeId": "step-mix", "portId": "in2"}},
            {"connectionId": "mix-out",
             "from": {"nodeId": "step-mix", "portId": "audioOut"},
             "to": {"nodeId": "step-out", "portId": "audioIn"}},
        ],
        "output": {"nodeId": "step-out", "portId": "audioOut"},
        "controls": [
            {"controlId": "material", "label": "Material", "kind": "continuous",
             "unit": "index", "minimum": 0, "maximum": 3, "default": 0,
             "smoothingMs": 0, "mappingText": "材质选择共振中心频率",
             "affectsLayerIds": ["step-body"]},
            {"controlId": "speed", "label": "Speed", "kind": "continuous",
             "unit": "m/s", "minimum": 0.5, "maximum": 8, "default": 1.4,
             "smoothingMs": 60, "mappingText": "速度影响瞬态时长与亮度",
             "affectsLayerIds": ["step-transient"]},
            {"controlId": "weight", "label": "Weight", "kind": "continuous",
             "unit": "kg", "minimum": 20, "maximum": 160, "default": 70,
             "smoothingMs": 40, "mappingText": "重量影响低频与整体电平",
             "affectsLayerIds": ["step-body", "step-tail"]},
        ],
        "procedural": {
            "continuous": True, "previewSeconds": 2.0,
            "previewConditions": [{"controlId": "speed", "value": 1.4}],
            "events": [{"eventId": "step", "label": "Step 事件",
                        "controlId": "speed",
                        "description": "每次触发脚步时发声一次"}],
            "random": {"kind": "seeded", "seed": 21},
        },
    }


def engine_plan() -> dict:
    """A car engine that responds to rpm / throttle / load."""

    return {
        "schemaVersion": "1.0",
        "intent": {"summary": "随转速变化的汽车引擎",
                   "designType": "procedural",
                   "sources": ["engine"]},
        "targets": {"fundamentalHz": 60, "pitchMotion": "rising"},
        "layers": [
            {"layerId": "engine-base", "name": "动力基音",
             "role": "转速决定基频",
             "nodes": [{"nodeId": "engine-saw", "moduleId": "anae.sawtooth",
                        "moduleVersion": "0.1.0",
                        "parameters": {"frequency": 60}},
                       {"nodeId": "engine-low", "moduleId": "anae.lowpass",
                        "moduleVersion": "0.1.0",
                        "parameters": {"frequency": 900, "resonance": 2}}],
             "sharedNodeIds": ["engine-out"]},
            {"layerId": "engine-mech", "name": "机械振动",
             "role": "负载决定的机械噪声",
             "nodes": [{"nodeId": "engine-noise", "moduleId": "anae.pink-noise",
                        "moduleVersion": "0.1.0", "parameters": {}},
                       {"nodeId": "engine-hiss", "moduleId": "anae.highpass",
                        "moduleVersion": "0.1.0",
                        "parameters": {"frequency": 2400, "resonance": 1}}],
             "sharedNodeIds": ["engine-out"]},
        ],
        "sharedNodes": [
            {"nodeId": "engine-mix", "moduleId": "anae.mixer",
             "moduleVersion": "0.1.0", "parameters": {"inputs": 2}},
            {"nodeId": "engine-out", "moduleId": "anae.gain",
             "moduleVersion": "0.1.0", "parameters": {"gain": 0.5}},
        ],
        "connections": [
            {"connectionId": "saw-low",
             "from": {"nodeId": "engine-saw", "portId": "audioOut"},
             "to": {"nodeId": "engine-low", "portId": "audioIn"}},
            {"connectionId": "noise-hiss",
             "from": {"nodeId": "engine-noise", "portId": "audioOut"},
             "to": {"nodeId": "engine-hiss", "portId": "audioIn"}},
            {"connectionId": "low-mix",
             "from": {"nodeId": "engine-low", "portId": "audioOut"},
             "to": {"nodeId": "engine-mix", "portId": "in1"}},
            {"connectionId": "hiss-mix",
             "from": {"nodeId": "engine-hiss", "portId": "audioOut"},
             "to": {"nodeId": "engine-mix", "portId": "in2"}},
            {"connectionId": "mix-out",
             "from": {"nodeId": "engine-mix", "portId": "audioOut"},
             "to": {"nodeId": "engine-out", "portId": "audioIn"}},
        ],
        "output": {"nodeId": "engine-out", "portId": "audioOut"},
        "controls": [
            {"controlId": "rpm", "label": "RPM", "kind": "continuous",
             "unit": "rpm", "minimum": 700, "maximum": 7000, "default": 900,
             "smoothingMs": 120, "mappingText": "基频随转速上升",
             "affectsLayerIds": ["engine-base"]},
            {"controlId": "throttle", "label": "Throttle", "kind": "continuous",
             "unit": "ratio", "minimum": 0, "maximum": 1, "default": 0,
             "smoothingMs": 80, "mappingText": "油门影响高频与亮度",
             "affectsLayerIds": ["engine-mech"]},
            {"controlId": "load", "label": "Load", "kind": "continuous",
             "unit": "ratio", "minimum": 0, "maximum": 1, "default": 0.2,
             "smoothingMs": 60, "mappingText": "负载影响整体电平",
             "affectsLayerIds": ["engine-base", "engine-mech"]},
        ],
        "procedural": {
            "continuous": True, "previewSeconds": 5.0,
            "previewConditions": [{"controlId": "rpm", "value": 3000}],
            "states": [{"stateId": "idle", "label": "怠速"},
                       {"stateId": "accel", "label": "加速"}],
            "transitions": [{"from": "idle", "to": "accel", "seconds": 0.8}],
        },
    }


def weather_plan() -> dict:
    """Wind and rain beds that cross-fade from breeze to storm."""

    return {
        "schemaVersion": "1.0",
        "intent": {"summary": "从微风到暴雨的环境声",
                   "designType": "procedural",
                   "sources": ["weather"]},
        "targets": {"noiseRatio": 0.9, "spectrum": {"lowHz": 80, "highHz": 12000}},
        "layers": [
            {"layerId": "wind", "name": "风声",
             "role": "低频起伏的风体",
             "nodes": [{"nodeId": "wind-pink", "moduleId": "anae.pink-noise",
                        "moduleVersion": "0.1.0", "parameters": {}},
                       {"nodeId": "wind-low", "moduleId": "anae.lowpass",
                        "moduleVersion": "0.1.0",
                        "parameters": {"frequency": 600, "resonance": 1.5}}],
             "sharedNodeIds": ["weather-out"]},
            {"layerId": "rain", "name": "雨声",
             "role": "高频雨幕与雨滴细节",
             "nodes": [{"nodeId": "rain-white", "moduleId": "anae.white-noise",
                        "moduleVersion": "0.1.0", "parameters": {}},
                       {"nodeId": "rain-high", "moduleId": "anae.highpass",
                        "moduleVersion": "0.1.0",
                        "parameters": {"frequency": 3200, "resonance": 0.5}}],
             "sharedNodeIds": ["weather-out"]},
        ],
        "sharedNodes": [
            {"nodeId": "weather-mix", "moduleId": "anae.mixer",
             "moduleVersion": "0.1.0", "parameters": {"inputs": 2}},
            {"nodeId": "weather-out", "moduleId": "anae.gain",
             "moduleVersion": "0.1.0", "parameters": {"gain": 0.45}},
        ],
        "connections": [
            {"connectionId": "pink-low",
             "from": {"nodeId": "wind-pink", "portId": "audioOut"},
             "to": {"nodeId": "wind-low", "portId": "audioIn"}},
            {"connectionId": "white-high",
             "from": {"nodeId": "rain-white", "portId": "audioOut"},
             "to": {"nodeId": "rain-high", "portId": "audioIn"}},
            {"connectionId": "low-mix",
             "from": {"nodeId": "wind-low", "portId": "audioOut"},
             "to": {"nodeId": "weather-mix", "portId": "in1"}},
            {"connectionId": "high-mix",
             "from": {"nodeId": "rain-high", "portId": "audioOut"},
             "to": {"nodeId": "weather-mix", "portId": "in2"}},
            {"connectionId": "mix-out",
             "from": {"nodeId": "weather-mix", "portId": "audioOut"},
             "to": {"nodeId": "weather-out", "portId": "audioIn"}},
        ],
        "output": {"nodeId": "weather-out", "portId": "audioOut"},
        "controls": [
            {"controlId": "wind-speed", "label": "WindSpeed", "kind": "continuous",
             "unit": "m/s", "minimum": 0, "maximum": 30, "default": 3,
             "smoothingMs": 400, "mappingText": "风速提高风体电平与亮度",
             "affectsLayerIds": ["wind"]},
            {"controlId": "rain-intensity", "label": "RainIntensity",
             "kind": "continuous", "unit": "mm/h", "minimum": 0, "maximum": 60,
             "default": 0.5, "smoothingMs": 600,
             "mappingText": "雨强提高雨幕电平", "affectsLayerIds": ["rain"]},
        ],
        "procedural": {
            "continuous": True, "previewSeconds": 6.0,
            "previewConditions": [{"controlId": "wind-speed", "value": 12},
                                  {"controlId": "rain-intensity", "value": 30}],
            "states": [{"stateId": "calm", "label": "微风"},
                       {"stateId": "storm", "label": "暴雨"}],
            "transitions": [{"from": "calm", "to": "storm", "seconds": 4.0}],
        },
    }


PLANS = {"metal": metal_plan, "footstep": footstep_plan,
         "engine": engine_plan, "weather": weather_plan}


# ---------------------------------------------------------------------------
# Candidate graphs
# ---------------------------------------------------------------------------


def declared_nodes(plan: dict) -> list:
    nodes = [node for layer in plan["layers"] for node in layer.get("nodes") or []]
    nodes.extend(plan.get("sharedNodes") or [])
    return nodes


def candidate_graph(plan: dict, *, revision: int = 3) -> dict:
    """The graph a conforming build produces for this plan."""

    nodes = [{
        "id": node["nodeId"],
        "moduleId": node["moduleId"],
        "moduleVersion": node["moduleVersion"],
        "parameters": dict(node.get("parameters") or {}),
        "envelopes": {parameter_id: [dict(point) for point in points]
                      for parameter_id, points in (node.get("envelopes") or {}).items()},
    } for node in declared_nodes(plan)]
    connections = [{
        "id": connection["connectionId"],
        "from": dict(connection["from"]),
        "to": dict(connection["to"]),
    } for connection in plan.get("connections") or []]
    return {
        "graphId": "g",
        "revision": revision,
        "nodes": nodes,
        "connections": connections,
        "output": dict(plan["output"]),
    }


class MappingCase(unittest.TestCase):
    def plan(self, name: str = "metal") -> dict:
        return soundplan.validate_plan(PLANS[name](), catalog=CATALOG)

    def graph(self, plan: dict) -> dict:
        return candidate_graph(plan)

    def mapping(self, plan: dict, graph: dict) -> dict:
        return soundplan.map_plan_to_graph(plan, graph, catalog=CATALOG)

    def statuses(self, mapping: dict) -> dict:
        return {layer["layerId"]: layer["status"] for layer in mapping["layers"]}

    def assert_all_implemented(self, mapping: dict) -> None:
        self.assertEqual(set(self.statuses(mapping).values()), {"implemented"},
                         mapping["layers"])
        self.assertEqual(mapping["shared"]["status"], "implemented",
                         mapping["shared"])
        self.assertEqual(soundplan.mapping_differences(mapping), [])


# ---------------------------------------------------------------------------
# 1. The normal build
# ---------------------------------------------------------------------------


class ConformingBuildTests(MappingCase):
    def test_metal_collision_is_implemented(self) -> None:
        plan = self.plan("metal")
        mapping = self.mapping(plan, self.graph(plan))
        self.assert_all_implemented(mapping)
        self.assertEqual(mapping["summary"],
                         {"implemented": 2, "partial": 0, "missing": 0,
                          "unsupported": 0, "total": 2})
        self.assertTrue(mapping["output"]["matches"])
        # Every planned parameter is reported with planned and actual values.
        targets = [target for layer in mapping["layers"]
                   for target in layer["parameterTargets"]]
        self.assertTrue(any(target["parameterId"] == "frequency" for target in targets))
        self.assertTrue(all(target["status"] == "matched" for target in targets))

    def test_all_four_plans_are_implemented_when_faithfully_built(self) -> None:
        for name in PLANS:
            with self.subTest(plan=name):
                plan = self.plan(name)
                mapping = self.mapping(plan, self.graph(plan))
                self.assert_all_implemented(mapping)


# ---------------------------------------------------------------------------
# 2-3. Shared output broken (gain zeroed / envelope zeroed)
# ---------------------------------------------------------------------------


class SharedPathTests(MappingCase):
    def test_zeroed_shared_gain_degrades_the_shared_path_and_every_layer(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        for node in graph["nodes"]:
            if node["id"] == "metal-out":
                node["parameters"]["gain"] = 0.0
        mapping = self.mapping(plan, graph)
        self.assertEqual(mapping["shared"]["status"], "partial")
        self.assertIn("gain", mapping["shared"]["reason"])
        self.assertIn("0.6", mapping["shared"]["reason"])
        # The shared bus feeds every layer, so every layer degrades too.
        self.assertEqual(set(self.statuses(mapping).values()), {"partial"})
        differences = soundplan.mapping_differences(mapping)
        self.assertTrue(any(item["id"] == "shared" for item in differences))

    def test_zeroed_envelope_is_a_difference(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        for node in graph["nodes"]:
            if node["id"] == "metal-out":
                for point in node["envelopes"]["gain"]:
                    point["value"] = 0.0
        mapping = self.mapping(plan, graph)
        self.assertEqual(mapping["shared"]["status"], "partial")
        self.assertIn("包络", mapping["shared"]["reason"])
        envelope_target = next(
            target for target in mapping["shared"]["parameterTargets"]
            if target["plannedValue"] == "envelope")
        self.assertEqual(envelope_target["status"], "mismatched")

    def test_shortened_envelope_is_a_difference(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        for node in graph["nodes"]:
            if node["id"] == "metal-out":
                node["envelopes"]["gain"] = node["envelopes"]["gain"][:1]
        mapping = self.mapping(plan, graph)
        self.assertEqual(mapping["shared"]["status"], "partial")
        self.assertIn("包络点数", mapping["shared"]["reason"])

    def test_missing_shared_node_is_reported(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        graph["nodes"] = [node for node in graph["nodes"] if node["id"] != "metal-mix"]
        mapping = self.mapping(plan, graph)
        self.assertEqual(mapping["shared"]["status"], "partial")
        self.assertIn("metal-mix", mapping["shared"]["reason"])
        self.assertEqual(set(self.statuses(mapping).values()), {"partial"})


# ---------------------------------------------------------------------------
# 4. Connection ids kept, endpoints changed
# ---------------------------------------------------------------------------


class ConnectionEndpointTests(MappingCase):
    def test_swapped_mixer_targets_are_a_difference(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        low = next(item for item in graph["connections"] if item["id"] == "low-mix")
        high = next(item for item in graph["connections"] if item["id"] == "high-mix")
        low["to"], high["to"] = high["to"], low["to"]
        mapping = self.mapping(plan, graph)
        statuses = self.statuses(mapping)
        self.assertEqual(statuses["ring"], "partial")
        ring = next(layer for layer in mapping["layers"] if layer["layerId"] == "ring")
        self.assertIn("in1", ring["reason"])
        self.assertIn("in2", ring["reason"])
        self.assertIn("low-mix", ring["missingConnectionIds"])

    def test_wrong_source_node_is_a_difference(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        connection = next(item for item in graph["connections"]
                          if item["id"] == "burst-low")
        connection["from"] = {"nodeId": "metal-high", "portId": "audioOut"}
        mapping = self.mapping(plan, graph)
        impact = next(layer for layer in mapping["layers"]
                      if layer["layerId"] == "impact")
        self.assertEqual(impact["status"], "partial")
        self.assertIn("起点计划", impact["reason"])

    def test_missing_connection_breaks_the_path(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        graph["connections"] = [item for item in graph["connections"]
                                if item["id"] != "mix-out"]
        mapping = self.mapping(plan, graph)
        self.assertEqual(set(self.statuses(mapping).values()), {"partial"})
        self.assertFalse(any(layer["outputPath"] for layer in mapping["layers"]))


# ---------------------------------------------------------------------------
# 5. Node id kept, module changed
# ---------------------------------------------------------------------------


class ModuleIdentityTests(MappingCase):
    def test_wrong_module_version_is_a_difference(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        for node in graph["nodes"]:
            if node["id"] == "metal-low":
                node["moduleId"] = "anae.sine"
                node["parameters"] = {"frequency": 420}
        mapping = self.mapping(plan, graph)
        ring = next(layer for layer in mapping["layers"] if layer["layerId"] == "ring")
        self.assertEqual(ring["status"], "partial")
        self.assertIn("模块计划", ring["reason"])

    def test_wrong_module_version_string_is_a_difference(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        for node in graph["nodes"]:
            if node["id"] == "impact-burst":
                node["moduleVersion"] = "0.2.0"
        mapping = self.mapping(plan, graph)
        impact = next(layer for layer in mapping["layers"]
                      if layer["layerId"] == "impact")
        self.assertEqual(impact["status"], "partial")


# ---------------------------------------------------------------------------
# 6. Planned parameter not applied
# ---------------------------------------------------------------------------


class ParameterVerificationTests(MappingCase):
    def test_changed_parameter_is_reported_with_planned_and_actual(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        for node in graph["nodes"]:
            if node["id"] == "metal-high":
                node["parameters"]["frequency"] = 1200
        mapping = self.mapping(plan, graph)
        ring = next(layer for layer in mapping["layers"] if layer["layerId"] == "ring")
        self.assertEqual(ring["status"], "partial")
        target = next(item for item in ring["parameterTargets"]
                      if item["parameterId"] == "frequency"
                      and item["nodeId"] == "metal-high")
        self.assertEqual(target["plannedValue"], 1900)
        self.assertEqual(target["actualValue"], 1200)
        self.assertEqual(target["status"], "mismatched")

    def test_missing_parameter_is_reported(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        for node in graph["nodes"]:
            if node["id"] == "metal-low":
                node["parameters"].pop("gain", None)
        mapping = self.mapping(plan, graph)
        ring = next(layer for layer in mapping["layers"] if layer["layerId"] == "ring")
        self.assertEqual(ring["status"], "partial")
        target = next(item for item in ring["parameterTargets"]
                      if item["parameterId"] == "gain")
        self.assertIsNone(target["actualValue"])
        self.assertEqual(target["status"], "mismatched")


# ---------------------------------------------------------------------------
# 7. Layer disconnected from the output
# ---------------------------------------------------------------------------


class OutputPathTests(MappingCase):
    def test_disconnected_layer_is_partial_not_implemented(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        # Keep the node and its upstream connection, drop its connection to the bus.
        graph["connections"] = [item for item in graph["connections"]
                                if item["id"] != "high-mix"]
        mapping = self.mapping(plan, graph)
        ring = next(layer for layer in mapping["layers"] if layer["layerId"] == "ring")
        self.assertEqual(ring["status"], "partial")
        self.assertIn("没有接到输出", ring["reason"])
        self.assertFalse(ring["outputPath"])

    def test_changed_output_endpoint_degrades_everything(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        graph["output"] = {"nodeId": "metal-mix", "portId": "audioOut"}
        mapping = self.mapping(plan, graph)
        self.assertFalse(mapping["output"]["matches"])
        self.assertEqual(set(self.statuses(mapping).values()), {"partial"})
        self.assertEqual(mapping["shared"]["status"], "partial")

    def test_missing_layer_nodes_are_missing(self) -> None:
        plan = self.plan("footstep")
        graph = self.graph(plan)
        graph["nodes"] = [node for node in graph["nodes"]
                          if not node["id"].startswith("step-room")]
        graph["connections"] = [item for item in graph["connections"]
                                if item["id"] not in ("burst-room", "room-mix")]
        mapping = self.mapping(plan, graph)
        statuses = self.statuses(mapping)
        self.assertEqual(statuses["step-tail"], "missing")
        # The transient layer keeps its own node and path, but one of its two
        # declared connections fed the missing room layer, so it is honestly
        # partial rather than "fully implemented".
        self.assertEqual(statuses["step-transient"], "partial")
        self.assertEqual(statuses["step-body"], "implemented")
        tail = next(layer for layer in mapping["layers"]
                    if layer["layerId"] == "step-tail")
        self.assertEqual(tail["missingNodeIds"], ["step-room"])


# ---------------------------------------------------------------------------
# 10. Equivalent implementations are not rejected
# ---------------------------------------------------------------------------


class EquivalenceTests(MappingCase):
    def test_extra_helper_nodes_and_connections_are_allowed(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        graph["nodes"].append({"id": "helper-gain", "moduleId": "anae.gain",
                               "moduleVersion": "0.1.0",
                               "parameters": {"gain": 0.5}})
        graph["connections"].append({
            "id": "helper-link",
            "from": {"nodeId": "metal-mix", "portId": "audioOut"},
            "to": {"nodeId": "helper-gain", "portId": "audioIn"}})
        mapping = self.mapping(plan, graph)
        self.assert_all_implemented(mapping)
        self.assertIn("helper-gain", mapping["unmappedNodeIds"])

    def test_floating_point_rounding_within_tolerance_is_allowed(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        for node in graph["nodes"]:
            if node["id"] == "metal-out":
                node["parameters"]["gain"] = 0.6 + 1e-12
        mapping = self.mapping(plan, graph)
        self.assert_all_implemented(mapping)

    def test_extra_parameters_do_not_fail_the_plan_check(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        for node in graph["nodes"]:
            if node["id"] == "metal-low":
                node["parameters"]["decay"] = 0.55
        mapping = self.mapping(plan, graph)
        self.assert_all_implemented(mapping)

    def test_reordered_nodes_and_connections_do_not_matter(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        graph["nodes"].reverse()
        graph["connections"].reverse()
        mapping = self.mapping(plan, graph)
        self.assert_all_implemented(mapping)


# ---------------------------------------------------------------------------
# 11. Footstep / engine / weather: plan → structure
# ---------------------------------------------------------------------------


class DirectionalPlanTests(MappingCase):
    def test_footstep_maps_layers_shared_bus_and_controls(self) -> None:
        plan = self.plan("footstep")
        mapping = self.mapping(plan, self.graph(plan))
        self.assert_all_implemented(mapping)
        self.assertEqual(set(self.statuses(mapping)),
                         {"step-transient", "step-body", "step-tail"})
        self.assertEqual(mapping["shared"]["nodeIds"], ["step-mix", "step-out"])
        # External controls are design targets, never claimed as wired.
        self.assertEqual([control["status"] for control in mapping["controls"]],
                         ["unsupported"] * 3)
        self.assertTrue(all(control["reason"] for control in mapping["controls"]))

    def test_engine_maps_layers_and_keeps_controls_unsupported(self) -> None:
        plan = self.plan("engine")
        mapping = self.mapping(plan, self.graph(plan))
        self.assert_all_implemented(mapping)
        self.assertEqual(set(self.statuses(mapping)),
                         {"engine-base", "engine-mech"})
        self.assertEqual(len(mapping["controls"]), 3)
        self.assertEqual({control["status"] for control in mapping["controls"]},
                         {"unsupported"})

    def test_weather_maps_layers_and_degrades_when_rain_is_missing(self) -> None:
        plan = self.plan("weather")
        mapping = self.mapping(plan, self.graph(plan))
        self.assert_all_implemented(mapping)
        graph = self.graph(plan)
        graph["nodes"] = [node for node in graph["nodes"]
                          if not node["id"].startswith("rain-")]
        graph["connections"] = [item for item in graph["connections"]
                                if item["id"] not in ("white-high", "high-mix")]
        degraded = self.mapping(plan, graph)
        statuses = self.statuses(degraded)
        self.assertEqual(statuses["rain"], "missing")
        self.assertEqual(statuses["wind"], "implemented")
        self.assertEqual(degraded["shared"]["status"], "implemented")

    def test_directional_plans_reject_a_module_swap(self) -> None:
        for name in ("footstep", "engine", "weather"):
            with self.subTest(plan=name):
                plan = self.plan(name)
                graph = self.graph(plan)
                graph["nodes"][0]["moduleId"] = "anae.sine"
                mapping = self.mapping(plan, graph)
                self.assertIn("partial", set(self.statuses(mapping).values()))


# ---------------------------------------------------------------------------
# Diagnostics produced for the repair step
# ---------------------------------------------------------------------------


class MappingDiagnosticsTests(MappingCase):
    def test_diagnostics_name_the_object_and_both_values(self) -> None:
        plan = self.plan("metal")
        graph = self.graph(plan)
        for node in graph["nodes"]:
            if node["id"] == "metal-out":
                node["parameters"]["gain"] = 0.0
        mapping = self.mapping(plan, graph)
        diagnostics = soundplan.mapping_diagnostics(mapping)
        self.assertTrue(diagnostics)
        shared = next(item for item in diagnostics
                      if item["code"] == "PLAN_SHARED_PATH_MISMATCH")
        self.assertIn("0.6", shared["message"])
        self.assertIn("0", shared["message"])
        self.assertTrue(shared["suggestion"])
        self.assertTrue(all(item["repairable"] for item in diagnostics))

    def test_unsupported_layers_are_not_repair_targets(self) -> None:
        plan = self.plan("metal")
        plan["layers"][0]["support"] = "unsupported"
        plan["layers"][0]["supportReason"] = "当前 SDK 无法实现该声层。"
        graph = self.graph(plan)
        graph["nodes"] = [node for node in graph["nodes"]
                          if node["id"] != "impact-burst"]
        mapping = self.mapping(plan, graph)
        differences = soundplan.mapping_differences(mapping)
        self.assertNotIn("impact", [item["id"] for item in differences])


if __name__ == "__main__":
    unittest.main()
