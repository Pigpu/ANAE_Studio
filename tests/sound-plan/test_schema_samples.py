"""Agreement tests for the M3-04 SoundPlan v1 schema, samples and validator.

The authoritative acceptance test of a SoundPlan is the pure Python validator in
``services/anae-api/anae_agent/soundplan.py``. This file proves that the
standalone JSON Schema (``docs/contracts/sound-plan.v1.schema.json``) describes
the *same* persisted/transport object that ``validate_plan`` +
``bind_host_identity`` + ``apply_support_to_layers`` + ``map_plan_to_graph``
actually produce, and that the two agreements fail together where the schema can
see the defect.

Run from the repository root:

    .\\.venv\\Scripts\\python.exe -B -m unittest discover -s tests/sound-plan

No network access, no native library and no user-home data: the test only reads
repository files and calls the pure Python ``soundplan`` module.
"""

from __future__ import annotations

import copy
import json
import sys
import unittest
from pathlib import Path

import jsonschema

ROOT = Path(__file__).resolve().parents[2]
SCHEMA_PATH = ROOT / "docs" / "contracts" / "sound-plan.v1.schema.json"
METAL_PATH = ROOT / "docs" / "contracts" / "examples" / "sound-plan-metal.v1.json"
ENGINE_PATH = ROOT / "docs" / "contracts" / "examples" / "sound-plan-engine.v1.json"
CATALOG_PATH = (ROOT / "packages" / "anae-core" / "python" / "anae_sdk"
                / "module-catalog.json")

# The validator has no FastAPI/agent imports; import it directly from its
# service directory so the contract test does not need the service installed.
SERVICES_DIR = ROOT / "services" / "anae-api"
if str(SERVICES_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICES_DIR))

from anae_agent import soundplan  # noqa: E402


def read_json(path):
    """Read strict JSON: NaN/Infinity literals are not accepted in files."""

    def reject_non_json(value):
        raise ValueError(f"{value} is not a JSON number")

    return json.loads(path.read_text(encoding="utf-8"), parse_constant=reject_non_json)


SCHEMA = read_json(SCHEMA_PATH)
CATALOG = read_json(CATALOG_PATH)
SAMPLES = {
    "metal": read_json(METAL_PATH),
    "engine": read_json(ENGINE_PATH),
}
VALIDATOR = jsonschema.Draft202012Validator(SCHEMA)


def schema_errors(value):
    """All Draft 2020-12 errors, ordered by JSON path for stable reporting."""

    errors = list(VALIDATOR.iter_errors(value))
    errors.sort(key=lambda error: [str(part) for part in error.absolute_path])
    return errors


def schema_error_paths(value):
    return ["/".join(str(part) for part in error.absolute_path) or "$"
            for error in schema_errors(value)]


def validate(value):
    """Run the authoritative validator on a deep copy (it strips host fields)."""

    return soundplan.validate_plan(copy.deepcopy(value), catalog=CATALOG)


def validator_rejection(value):
    """The SoundPlanError raised by the authoritative validator (must raise)."""

    try:
        soundplan.validate_plan(copy.deepcopy(value), catalog=CATALOG)
    except soundplan.SoundPlanError as error:
        return error
    raise AssertionError("validate_plan accepted a plan it must reject")


def validation_codes(error):
    return {item.get("code") for item in error.diagnostics}


def host_identity(plan):
    """The identity fields a persisted plan carries, in bind_host_identity form."""

    project = plan["project"]
    return {
        "planId": plan["planId"],
        "createdAt": plan["createdAt"],
        "status": plan["status"],
        "sessionId": project["sessionId"],
        "graphId": project["graphId"],
        "fileName": project["fileName"],
        "conversationId": plan["conversationId"],
        "requestId": plan["requestId"],
        "taskId": plan["taskId"],
        "runId": plan["runId"],
        "baseGraphRevision": plan["baseGraphRevision"],
        "baseDefinitionRevision": plan["baseDefinitionRevision"],
        "draftId": plan["draftId"],
        "appliedRevision": plan["appliedRevision"],
        "appliedAt": plan["appliedAt"],
    }


def candidate_graph(plan, revision):
    """The graph a conforming build would produce for this plan.

    Every declared node/connection/output is built as planned, so the mapping
    proves the *structure*: it is not an audio-quality claim.
    """

    nodes = []
    declared = [node for layer in plan["layers"] for node in layer.get("nodes") or []]
    declared.extend(plan.get("sharedNodes") or [])
    for node in declared:
        nodes.append({
            "id": node["nodeId"],
            "moduleId": node["moduleId"],
            "moduleVersion": node["moduleVersion"],
            "parameters": dict(node.get("parameters") or {}),
            "envelopes": {
                parameter_id: [dict(point) for point in points]
                for parameter_id, points in (node.get("envelopes") or {}).items()
            },
        })
    connections = [{
        "id": connection["connectionId"],
        "from": dict(connection["from"]),
        "to": dict(connection["to"]),
    } for connection in plan.get("connections") or []]
    return {
        "graphId": plan["project"]["graphId"],
        "revision": revision,
        "nodes": nodes,
        "connections": connections,
        "output": dict(plan["output"]) if plan.get("output") else None,
    }


def persisted_plan(sample):
    """Rebuild exactly the persisted shape from a sample through the real host code.

    This is the third leg of the agreement test: a persisted plan is not the
    canonical validator body, it is that body *plus* the fields only the host
    may write (identity, capability support, candidate-graph mapping).
    """

    canonical = validate(sample)
    bound = soundplan.bind_host_identity(
        canonical,
        identity=host_identity(sample),
        model=sample["model"],
        plan_revision=sample["planRevision"],
    )
    # The host writes the capability statement, then degrades the plan's own
    # claims with it. apply_support_to_layers() recomputes the same support, so
    # calling capability_support() explicitly documents the published contract
    # triple the persisted shape is built from.
    bound["support"] = soundplan.capability_support(bound)
    soundplan.apply_support_to_layers(bound)
    mapping = sample["mapping"]
    bound["mapping"] = soundplan.map_plan_to_graph(
        bound,
        candidate_graph(bound, mapping["graphRevision"]),
        catalog=CATALOG,
        checked_at=mapping["checkedAt"],
        draft_id=mapping["draftId"],
    )
    return bound


class SchemaDocumentTests(unittest.TestCase):
    """The schema is the documented v1 shape, key-for-key and limit-for-limit."""

    def test_schema_is_a_valid_draft_2020_12_document(self):
        jsonschema.Draft202012Validator.check_schema(SCHEMA)
        self.assertEqual(SCHEMA["$schema"],
                         "https://json-schema.org/draft/2020-12/schema")
        self.assertTrue(str(SCHEMA["$id"]).startswith("urn:anae:contract:"))
        self.assertIs(SCHEMA["additionalProperties"], False)
        self.assertEqual(SCHEMA["properties"]["schemaVersion"]["const"], "1.0")

    def test_top_level_keys_and_required_set_match_the_validator(self):
        # _TOP_KEYS is the validator's own whitelist: it drops unknown top-level
        # keys, so the schema must enumerate exactly the same set.
        self.assertEqual(set(SCHEMA["properties"]), set(soundplan._TOP_KEYS))
        self.assertEqual(set(SCHEMA["required"]), set(soundplan._TOP_KEYS))
        self.assertEqual(len(SCHEMA["properties"]), 29)
        self.assertIs(SCHEMA["additionalProperties"], False)

    def test_nested_object_keys_match_the_validator_frozensets(self):
        definitions = SCHEMA["$defs"]
        expected = {
            "project": soundplan._PROJECT_KEYS,
            "model": soundplan._MODEL_KEYS,
            "modelUsage": soundplan._USAGE_KEYS,
            "intent": soundplan._INTENT_KEYS,
            "constraint": soundplan._CONSTRAINT_KEYS,
            "assumption": soundplan._ASSUMPTION_KEYS,
            "targets": soundplan._TARGET_KEYS,
            "spectrum": soundplan._SPECTRUM_KEYS,
            "space": soundplan._SPACE_KEYS,
            "randomness": soundplan._RANDOM_KEYS,
            "layer": soundplan._LAYER_KEYS,
            "pitch": soundplan._PITCH_KEYS,
            "band": soundplan._BAND_KEYS,
            "transient": soundplan._TRANSIENT_KEYS,
            "amplitude": soundplan._AMPLITUDE_KEYS,
            "timeWindow": soundplan._TIME_KEYS,
            "relation": soundplan._RELATION_KEYS,
            "node": soundplan._NODE_KEYS,
            "endpoint": soundplan._ENDPOINT_KEYS,
            "nullableEndpoint": soundplan._ENDPOINT_KEYS,
            "connection": soundplan._CONNECTION_KEYS,
            "timelineStage": soundplan._STAGE_KEYS,
            "control": soundplan._CONTROL_KEYS,
            "constraintBuckets": soundplan._CONSTRAINTS_KEYS,
            "procedural": soundplan._PROCEDURAL_KEYS,
            "proceduralState": soundplan._STATE_KEYS,
            "proceduralTransition": soundplan._TRANSITION_KEYS,
            "proceduralEvent": soundplan._EVENT_KEYS,
            "support": soundplan._SUPPORT_KEYS,
            "mappingLayer": soundplan._MAPPING_LAYER_KEYS,
            "mapping": soundplan._MAPPING_KEYS,
            "mappingShared": soundplan._MAPPING_SHARED_KEYS,
            "mappingControl": soundplan._MAPPING_CONTROL_KEYS,
            "mappingSummary": soundplan._MAPPING_SUMMARY_KEYS,
        }
        for name, keys in expected.items():
            with self.subTest(definition=name):
                self.assertEqual(set(definitions[name]["properties"]), set(keys))
                self.assertIs(definitions[name]["additionalProperties"], False)
        # The capability matrix is driven by FEATURES, not by a frozenset.
        self.assertEqual(set(definitions["featureSet"]["properties"]),
                         set(soundplan.FEATURES))
        # The mapping object is fully described by _MAPPING_KEYS. Two members are
        # intentionally optional: `unmappedNodeIds` (only present when the build
        # added nodes the plan never declared) and `output` (added in M3-04a, so
        # plans saved before it stay valid and read as "not reported").
        self.assertEqual(set(definitions["mapping"]["properties"]),
                         set(soundplan._MAPPING_KEYS))
        optional = {"unmappedNodeIds", "output"}
        self.assertEqual(set(definitions["mapping"]["required"]),
                         set(soundplan._MAPPING_KEYS) - optional)
        for name in optional:
            self.assertNotIn(name, definitions["mapping"]["required"])
        self.assertIn("parameterTargets",
                      definitions["mappingShared"]["properties"])
        self.assertNotIn("reason", definitions["mappingShared"]["required"])
        self.assertEqual(set(definitions["parameterTarget"]["properties"]),
                         {"nodeId", "parameterId", "plannedValue", "actualValue",
                          "status"})

    def test_array_limits_match_the_validator_budgets(self):
        definitions = SCHEMA["$defs"]
        layer = definitions["layer"]["properties"]
        control = definitions["control"]["properties"]
        procedural = definitions["procedural"]["properties"]

        self.assertEqual(SCHEMA["properties"]["layers"]["maxItems"],
                         soundplan.MAX_LAYERS)
        self.assertEqual(SCHEMA["properties"]["sharedNodes"]["maxItems"],
                         soundplan.MAX_SHARED_NODES)
        self.assertEqual(SCHEMA["properties"]["connections"]["maxItems"],
                         soundplan.MAX_CONNECTIONS)
        self.assertEqual(SCHEMA["properties"]["timeline"]["maxItems"],
                         soundplan.MAX_TIMELINE_STAGES)
        self.assertEqual(SCHEMA["properties"]["controls"]["maxItems"],
                         soundplan.MAX_CONTROLS)
        self.assertEqual(layer["nodes"]["maxItems"],
                         soundplan.MAX_NODES_PER_LAYER)
        self.assertEqual(layer["sharedNodeIds"]["maxItems"],
                         soundplan.MAX_SHARED_NODES)
        self.assertEqual(layer["relations"]["maxItems"],
                         soundplan.MAX_RELATIONS)
        self.assertEqual(layer["candidateModules"]["maxItems"],
                         soundplan.MAX_CANDIDATE_MODULES)
        self.assertEqual(control["affectsLayerIds"]["maxItems"],
                         soundplan.MAX_CONTROL_LINKS)
        self.assertEqual(definitions["intent"]["properties"]["constraints"]["maxItems"],
                         soundplan.MAX_CONSTRAINTS)
        self.assertEqual(definitions["intent"]["properties"]["assumptions"]["maxItems"],
                         soundplan.MAX_ASSUMPTIONS)
        self.assertEqual(definitions["constraintBuckets"]["properties"]["hard"]["maxItems"],
                         soundplan.MAX_CONSTRAINTS)
        self.assertEqual(definitions["constraintBuckets"]["properties"]["soft"]["maxItems"],
                         soundplan.MAX_CONSTRAINTS)
        self.assertEqual(definitions["envelope"]["maxItems"],
                         soundplan.MAX_ENVELOPE_POINTS)
        self.assertEqual(procedural["previewConditions"]["maxItems"], 8)
        self.assertEqual(procedural["states"]["maxItems"], 6)
        self.assertEqual(procedural["transitions"]["maxItems"], 8)
        self.assertEqual(procedural["events"]["maxItems"], 8)
        # MAX_NODES_TOTAL=40 and MAX_ENVELOPES=24 are cross-array sums and
        # MAX_PLAN_BYTES/MAX_PROJECTED_OPERATIONS are whole-document budgets:
        # JSON Schema has no data-dependent arithmetic, so validate_plan owns them
        # (this is stated in the schema's top-level description).
        self.assertGreater(soundplan.MAX_NODES_TOTAL, soundplan.MAX_SHARED_NODES)

    def test_scalar_bounds_match_the_validator(self):
        targets = SCHEMA["$defs"]["targets"]["properties"]
        definitions = SCHEMA["$defs"]
        expectations = [
            (targets["fundamentalHz"], 20, 8000),
            (targets["pitchRangeSemitones"], 0, 48),
            (targets["noiseRatio"], 0, 1),
            (targets["inharmonicity"], 0, 1),
            (targets["attackMs"], 0, 30000),
            (targets["releaseMs"], 0, 30000),
            (targets["peakDbfs"], -60, 0),
            (targets["distanceMeters"], 0, 200),
            (definitions["intent"]["properties"]["durationSeconds"], 0.02, 60),
            (definitions["pitch"]["properties"]["fundamentalHz"], 20, 8000),
            (definitions["band"]["properties"]["lowHz"], 20, 20000),
            (definitions["spectrum"]["properties"]["centroidStartHz"], 20, 20000),
            (definitions["randomness"]["properties"]["seed"], 0, 2147483647),
            (definitions["randomness"]["properties"]["timingJitterMs"], 0, 200),
            (definitions["randomness"]["properties"]["levelJitterDb"], 0, 24),
            (definitions["randomness"]["properties"]["pitchJitterSemitones"], 0, 12),
            (definitions["timeWindow"]["properties"]["durationSeconds"], 0.005, 60),
            (definitions["envelopePoint"]["properties"]["timeSeconds"], 0, 60),
            (definitions["control"]["properties"]["minimum"], -1000000, 1000000),
            (definitions["control"]["properties"]["smoothingMs"], 0, 10000),
            (definitions["procedural"]["properties"]["previewSeconds"], 0.5, 10),
        ]
        for node, low, high in expectations:
            with self.subTest(low=low, high=high):
                self.assertEqual(node["minimum"], low)
                self.assertEqual(node["maximum"], high)
        self.assertEqual(SCHEMA["properties"]["planRevision"]["minimum"],
                         soundplan.PLAN_REVISION_MIN)
        self.assertEqual(set(SCHEMA["properties"]["status"]["enum"]),
                         set(soundplan.PLAN_STATUSES))
        self.assertEqual(set(SCHEMA["$defs"]["intent"]["properties"]["designType"]["enum"]),
                         set(soundplan.DESIGN_TYPES))


class SampleAgreementTests(unittest.TestCase):
    """Both sample documents are valid under the schema *and* under the validator."""

    def test_samples_are_schema_valid(self):
        for name, sample in SAMPLES.items():
            with self.subTest(sample=name):
                errors = schema_errors(sample)
                self.assertEqual(
                    errors, [],
                    msg=f"{name} sample schema errors: {schema_error_paths(sample)}")
                self.assertEqual(sample["schemaVersion"], soundplan.SCHEMA_VERSION)

    def test_samples_are_accepted_by_the_validator(self):
        for name, sample in SAMPLES.items():
            with self.subTest(sample=name):
                canonical = validate(sample)
                self.assertEqual(canonical["schemaVersion"],
                                 soundplan.SCHEMA_VERSION)
                self.assertEqual(len(canonical["layers"]), 3)
                self.assertEqual(canonical["intent"]["designType"],
                                 sample["intent"]["designType"])
        metal = validate(SAMPLES["metal"])
        self.assertEqual(metal["intent"]["designType"], "oneshot")
        self.assertEqual(metal["controls"], [])
        engine = validate(SAMPLES["engine"])
        self.assertEqual(engine["intent"]["designType"], "procedural")
        self.assertEqual(len(engine["controls"]), 3)
        self.assertEqual(engine["procedural"]["previewSeconds"], 5)

    def test_samples_are_host_canonical(self):
        # Rebuilding the persisted plan through the real host functions must give
        # exactly the checked-in sample; otherwise the sample is not canonical.
        for name, sample in SAMPLES.items():
            with self.subTest(sample=name):
                self.assertEqual(persisted_plan(sample), sample)

    def test_persisted_host_added_shape_is_schema_valid(self):
        # The canonical validator body is not the persisted shape: support,
        # diagnostics, mapping and the identity tailwind are host-added. This is
        # the agreement leg that proves the schema covers them.
        for name, sample in SAMPLES.items():
            with self.subTest(sample=name):
                persisted = persisted_plan(sample)
                self.assertEqual(schema_errors(persisted), [],
                                 msg=f"{name} persisted schema errors: "
                                     f"{schema_error_paths(persisted)}")
                self.assertEqual(set(persisted), set(soundplan._TOP_KEYS))
                self.assertEqual(set(persisted["support"]), soundplan._SUPPORT_KEYS)
                self.assertEqual(set(persisted["mapping"]),
                                 set(soundplan._MAPPING_KEYS) | {"unmappedNodeIds"})
                mapping = persisted["mapping"]
                self.assertIsNotNone(mapping["checkedAt"])
                self.assertEqual(mapping["summary"]["total"],
                                 len(persisted["layers"]))
                self.assertEqual(
                    sum(mapping["summary"][status] for status in
                        ("implemented", "partial", "missing", "unsupported")),
                    mapping["summary"]["total"])
                for layer_mapping in mapping["layers"]:
                    self.assertIn(layer_mapping["layerId"],
                                  [layer["layerId"] for layer in persisted["layers"]])

        metal = SAMPLES["metal"]
        self.assertEqual(metal["status"], "validated")
        self.assertEqual(
            {item["feature"] for item in metal["support"]["unsupported"]},
            {"deterministicSeed"})
        self.assertEqual(metal["mapping"]["shared"]["status"], "implemented")

        engine = persisted_plan(SAMPLES["engine"])
        self.assertEqual({control["controlId"] for control in engine["controls"]},
                         {"rpm", "throttle", "load"})
        self.assertEqual({control["support"] for control in engine["controls"]},
                         {"unsupported"})
        self.assertIn("externalContinuousControls",
                      {item["feature"] for item in engine["support"]["unsupported"]})
        self.assertEqual([item["status"] for item in engine["mapping"]["controls"]],
                         ["unsupported"] * 3)
        self.assertEqual([item["layerId"] for item in engine["mapping"]["layers"]],
                         [layer["layerId"] for layer in engine["layers"]])
        self.assertTrue(all(layer["support"] == "wired"
                            for layer in engine["layers"]))

    def test_persisted_shape_allows_the_nullable_host_fields(self):
        # The schema is the persisted shape, not only one happy path: a plan
        # persisted before any draft exists has mapping=null, a model call that
        # reported nothing has model=null, an unsaved project has no fileName,
        # and the base revisions can be unreported (bind_host_identity uses
        # identity.get(...)). All of those must stay schema-valid.
        persisted = persisted_plan(SAMPLES["metal"])
        persisted["mapping"] = None
        persisted["model"] = None
        persisted["project"] = dict(persisted["project"], fileName=None)
        persisted["baseGraphRevision"] = None
        persisted["baseDefinitionRevision"] = None
        persisted["conversationId"] = None
        persisted["taskId"] = None
        self.assertEqual(schema_errors(persisted), [],
                         msg=f"nullable persisted shape schema errors: "
                             f"{schema_error_paths(persisted)}")

    def test_model_authored_body_is_validator_valid_but_not_schema_valid(self):
        # The schema describes the *persisted/transport* form. A model-authored
        # body (before the host adds identity/support/mapping) is accepted by
        # validate_plan because the host rebuilds those fields, but it must not
        # validate against the schema: the schema is the persisted contract.
        model_body = copy.deepcopy(SAMPLES["metal"])
        for key in ("planId", "planRevision", "createdAt", "status", "project",
                    "conversationId", "requestId", "taskId", "runId",
                    "baseGraphRevision", "baseDefinitionRevision", "draftId",
                    "appliedRevision", "appliedAt", "model", "support",
                    "diagnostics", "mapping"):
            model_body.pop(key, None)
        validate(model_body)  # host rebuilds all of the above
        self.assertNotEqual(schema_errors(model_body), [])
        self.assertTrue(
            any("'planId' is a required property" in error.message
                for error in schema_errors(model_body)),
            msg=f"model body must be missing required host fields: "
                f"{[error.message for error in schema_errors(model_body)]}")


BOTH = "both"
VALIDATOR_ONLY = "validator-only"


def negative_cases():
    """Negative samples: ``(label, plan, kind, expected validator codes)``."""

    metal = SAMPLES["metal"]
    cases = []

    # --- structural defects the JSON Schema itself can detect ---------------
    plan = copy.deepcopy(metal)
    plan["targets"]["fundamentalHz"] = 9000  # validator: 20–8000
    cases.append(("targets.fundamentalHz out of range", plan, BOTH, None))

    plan = copy.deepcopy(metal)
    plan["schemaVersion"] = "2.0"
    cases.append(("wrong schemaVersion", plan, BOTH,
                  {"PLAN_UNSUPPORTED_VERSION"}))

    plan = copy.deepcopy(metal)
    plan.pop("layers")
    cases.append(("missing layers", plan, BOTH, None))

    plan = copy.deepcopy(metal)
    plan["unknownTopLevelField"] = "not part of the contract"
    cases.append(("unknown top-level field", plan, BOTH, None))

    plan = copy.deepcopy(metal)
    plan["intent"]["unknownIntentField"] = True
    cases.append(("unknown nested field", plan, BOTH, None))

    plan = copy.deepcopy(metal)
    while len(plan["layers"]) < 9:
        extra = copy.deepcopy(plan["layers"][0])
        extra["layerId"] = f"extra-layer-{len(plan['layers'])}"
        plan["layers"].append(extra)
    cases.append(("more than MAX_LAYERS layers", plan, BOTH, None))

    # --- cross-field rules only the Python validator can express ------------
    plan = copy.deepcopy(metal)
    plan["layers"][1]["layerId"] = plan["layers"][0]["layerId"]
    cases.append(("duplicate layerId", plan, VALIDATOR_ONLY,
                  {"PLAN_DUPLICATE_LAYER"}))

    plan = copy.deepcopy(metal)
    plan["layers"][0]["nodes"][0]["moduleId"] = "anae.not-a-module"
    cases.append(("unknown module id", plan, VALIDATOR_ONLY,
                  {"PLAN_UNKNOWN_MODULE"}))

    plan = copy.deepcopy(metal)
    plan["layers"][1]["relations"][0]["layerId"] = "ghost-layer"
    cases.append(("dangling relations[].layerId", plan, VALIDATOR_ONLY,
                  {"PLAN_UNKNOWN_REFERENCE"}))

    plan = copy.deepcopy(metal)
    # float("inf") is what the JSON text 1e400 decodes to in Python and JS;
    # JSON Schema (Draft 2020-12) has no "finite number" keyword, and the
    # envelope value has no static bound, so only validate_plan can reject it.
    plan["layers"][2]["nodes"][0]["envelopes"]["frequency"][1]["value"] = float("inf")
    cases.append(("non-finite envelope value", plan, VALIDATOR_ONLY,
                  {"PLAN_INVALID"}))
    return cases


class NegativeCaseTests(unittest.TestCase):
    """Negative cases: schema and validator must agree where the schema can see it."""

    def test_negative_cases_are_rejected_by_the_validator(self):
        seen = 0
        for label, plan, _kind, codes in negative_cases():
            with self.subTest(case=label):
                error = validator_rejection(plan)
                if codes is not None:
                    self.assertTrue(
                        codes & validation_codes(error),
                        msg=f"{label}: expected one of {codes}, got "
                            f"{sorted(validation_codes(error))}")
                seen += 1
        self.assertEqual(seen, 10)

    def test_negative_cases_agree_with_the_schema(self):
        both = validator_only = 0
        for label, plan, kind, _codes in negative_cases():
            with self.subTest(case=label):
                paths = schema_error_paths(plan)
                if kind == BOTH:
                    self.assertNotEqual(paths, [],
                                        msg=f"{label}: schema must reject this plan")
                    both += 1
                else:
                    # The schema cannot see duplicate ids, catalog membership,
                    # referential integrity or non-finite numbers; it must stay
                    # silent and the validator must reject (checked above).
                    self.assertEqual(paths, [],
                                     msg=f"{label}: schema unexpectedly rejects "
                                         f"a validator-only rule at {paths}")
                    validator_only += 1
        self.assertEqual(both, 6)
        self.assertEqual(validator_only, 4)

    def test_shared_node_budget_agrees_between_schema_and_validator(self):
        """The shared-node budget is one number everywhere.

        An earlier run of this test exposed a real divergence: the schema, the
        TypeScript client and ``MAX_SHARED_NODES`` said 8, while the validator
        reused the per-layer node limit (12) for ``sharedNodes``. The validator
        was fixed (``_node_entries(..., limit=MAX_SHARED_NODES)``); both sides
        now reject the ninth shared node, so the numbers cannot drift again
        without this test failing.
        """

        self.assertEqual(SCHEMA["properties"]["sharedNodes"]["maxItems"],
                         soundplan.MAX_SHARED_NODES)

        plan = copy.deepcopy(SAMPLES["metal"])
        while len(plan["sharedNodes"]) < 9:
            index = len(plan["sharedNodes"])
            plan["sharedNodes"].append({
                "nodeId": f"aux-gain-{index}",
                "moduleId": "anae.gain",
                "moduleVersion": "0.1.0",
                "parameters": {"gain": 0.5},
                "envelopes": {},
            })
        self.assertNotEqual(schema_errors(plan), [],
                            "schema must enforce MAX_SHARED_NODES=8")
        with self.assertRaises(soundplan.SoundPlanError) as caught:
            validate(plan)
        self.assertIn("PLAN_OVER_BUDGET",
                      {item["code"] for item in caught.exception.diagnostics})


class ReportTests(unittest.TestCase):
    def test_print_agreement_counts(self):
        definitions = len(SCHEMA["$defs"])
        required = len(SCHEMA["required"])
        cases = negative_cases()
        both = sum(1 for _label, _plan, kind, _codes in cases
                   if kind == BOTH)
        validator_only = len(cases) - both
        samples_ok = sum(1 for sample in SAMPLES.values()
                         if schema_errors(sample) == [])
        persisted_ok = sum(1 for sample in SAMPLES.values()
                           if schema_errors(persisted_plan(sample)) == [])
        counts = {
            "schema_defs": definitions,
            "schema_required_keys": required,
            "samples": len(SAMPLES),
            "samples_schema_valid": samples_ok,
            "persisted_forms_schema_valid": persisted_ok,
            "negative_cases": len(cases),
            "negative_both_reject": both,
            "negative_validator_only": validator_only,
        }
        print("SoundPlan v1 agreement counts: "
              + ", ".join(f"{key}={value}" for key, value in counts.items()))
        self.assertEqual(samples_ok, 2)
        self.assertEqual(persisted_ok, 2)
        self.assertEqual(both + validator_only, len(cases))
        self.assertGreater(definitions, 0)
        self.assertEqual(required, 29)


if __name__ == "__main__":
    unittest.main()
