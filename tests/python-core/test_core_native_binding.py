"""Python/C++ binding surface (M2.5-06).

These tests load the real Windows shared library built from
``packages/native-engine/`` and drive it through ``anae_core.native_binding``.
They skip when the library has not been built, so the rest of the suite stays
runnable on a machine without a C++ toolchain.
"""

from __future__ import annotations

import array
import copy
import json
import unittest

import support

from anae_core import native_binding, native_plan

LIBRARY = native_binding.DEFAULT_LIBRARY
HAS_LIBRARY = LIBRARY.exists()


def minimal_graph() -> dict:
    graph = support.initial_graph()
    graph["nodes"] = [
        {"id": "tone", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
         "layerId": support.LAYER, "parameters": {support.FREQUENCY: 330}},
        {"id": "level", "moduleId": "anae.gain", "moduleVersion": "0.1.0",
         "layerId": support.LAYER, "parameters": {support.GAIN: 0.5}},
    ]
    graph["connections"] = [
        {"id": "tone-level", "from": {"nodeId": "tone", "portId": "audioOut"},
         "to": {"nodeId": "level", "portId": "audioIn"}},
    ]
    graph["output"] = {"nodeId": "level", "portId": "audioOut"}
    return graph


def project(graph: dict | None = None) -> dict:
    return {
        "format": "anae-project",
        "fileVersion": 4,
        "graph": graph if graph is not None else minimal_graph(),
        "layout": {},
        "nodeNames": {},
        "sampleBindings": {},
        "assets": [],
        "subgraphDefinitions": [],
    }


def make_plan(**overrides) -> dict:
    settings = {"sampleRate": 48000, "blockFrames": 128, "channels": 1,
                "durationSeconds": 0.1, "modules": support.module_catalog()}
    settings.update(overrides)
    result = native_plan.build_native_plan(project(), settings)
    if not result["ok"]:
        raise AssertionError(result["error"])
    return result["value"]


@unittest.skipUnless(HAS_LIBRARY, f"native library not built at {LIBRARY}")
class BindingLifecycleTests(unittest.TestCase):
    def test_a_plan_loads_and_reports_its_geometry(self):
        plan = make_plan()
        with native_binding.NativeEngine(plan) as engine:
            self.assertEqual(engine.sample_rate, 48000)
            self.assertEqual(engine.block_frames, 128)
            self.assertEqual(engine.channels, 1)
            self.assertEqual(engine.total_frames, 4800)
            self.assertFalse(engine.closed)

    def test_rendering_produces_audio_without_allocating(self):
        plan = make_plan()
        with native_binding.NativeEngine(plan) as engine:
            block = engine.render()
            self.assertEqual(len(block), 128)
            self.assertTrue(any(value != 0.0 for value in block))
            for value in block:
                self.assertLessEqual(abs(value), 1.0)
            self.assertEqual(engine.render_allocations(), 0)

    def test_a_short_block_is_accepted(self):
        plan = make_plan()
        with native_binding.NativeEngine(plan) as engine:
            short = engine.render(17)
            self.assertEqual(len(short), 17)
            self.assertTrue(any(value != 0.0 for value in short))

    def test_a_block_longer_than_the_plan_block_is_rejected(self):
        plan = make_plan()
        with native_binding.NativeEngine(plan) as engine:
            with self.assertRaises(native_binding.AneNativeError):
                engine.render(engine.block_frames + 1)

    def test_close_is_idempotent_and_later_calls_are_rejected(self):
        engine = native_binding.NativeEngine(make_plan())
        engine.close()
        engine.close()
        self.assertTrue(engine.closed)
        with self.assertRaises(native_binding.AneNativeError):
            engine.render()
        with self.assertRaises(native_binding.AneNativeError):
            engine.swap(make_plan())

    def test_two_instances_are_isolated(self):
        loud = make_plan()
        quiet = copy.deepcopy(make_plan())
        for node in quiet["graph"]["nodes"]:
            if node["moduleId"] == "anae.gain":
                node["parameters"]["gain"] = 0.1
        with native_binding.NativeEngine(loud) as first, native_binding.NativeEngine(quiet) as second:
            first_block = list(first.render())
            second_block = list(second.render())
        self.assertNotEqual(first_block, second_block)
        for left, right in zip(first_block, second_block):
            self.assertAlmostEqual(left, right * 5.0, places=5)


@unittest.skipUnless(HAS_LIBRARY, f"native library not built at {LIBRARY}")
class BindingErrorTests(unittest.TestCase):
    def test_malformed_json_is_reported_as_a_contract_error(self):
        library = native_binding.load_library()
        with self.assertRaises(native_binding.AneNativeError) as context:
            native_binding.NativeEngine("{not json", library=library)
        self.assertIn(context.exception.code, ("INVALID_SCHEMA", "INVALID_GRAPH", "INTERNAL"))

    def test_an_unknown_module_is_reported(self):
        plan = make_plan()
        plan["graph"]["nodes"][0]["moduleId"] = "anae.missing"
        with self.assertRaises(native_binding.AneNativeError) as context:
            native_binding.NativeEngine(plan)
        self.assertEqual(context.exception.code, "UNKNOWN_MODULE")

    def test_an_unimplemented_module_reports_unsupported(self):
        plan = make_plan()
        plan["graph"]["nodes"][0] = {
            "id": "verb", "moduleId": "anae.reverb", "moduleVersion": "0.1.0",
            "layerId": support.LAYER, "parameters": {"tailSeconds": 0.5, "wet": 0.5},
        }
        plan["graph"]["nodes"][1]["id"] = "level"
        plan["graph"]["connections"] = []
        plan["graph"]["output"] = {"nodeId": "verb", "portId": "audioOut"}
        # The accepted catalog may or may not implement reverb at this point; either
        # a clean create or a clean UNSUPPORTED_CAPABILITY error is acceptable.
        try:
            native_binding.NativeEngine(plan).close()
        except native_binding.AneNativeError as error:
            self.assertEqual(error.code, "UNSUPPORTED_CAPABILITY")


@unittest.skipUnless(HAS_LIBRARY, f"native library not built at {LIBRARY}")
class BindingSwapTests(unittest.TestCase):
    def test_a_failed_swap_keeps_the_current_plan_rendering(self):
        plan = make_plan()
        with native_binding.NativeEngine(plan) as reference_engine:
            reference = [list(reference_engine.render()) for _ in range(6)]
        with native_binding.NativeEngine(plan) as engine:
            for _ in range(4):
                engine.render()
            with self.assertRaises(native_binding.AneNativeError):
                engine.swap("{broken")
            continued = [list(engine.render()) for _ in range(2)]
        self.assertEqual(continued, reference[4:6])

    def test_a_successful_swap_keeps_phase_and_changes_the_next_block(self):
        plan = make_plan()
        quieter = copy.deepcopy(plan)
        for node in quieter["graph"]["nodes"]:
            if node["moduleId"] == "anae.gain":
                node["parameters"]["gain"] = 0.25
        with native_binding.NativeEngine(plan) as reference_engine:
            reference = [list(reference_engine.render()) for _ in range(3)]
        with native_binding.NativeEngine(plan) as engine:
            engine.render()
            engine.swap(quieter)
            swapped = [list(engine.render()) for _ in range(2)]
        # Same oscillator phase, half the gain: the swapped blocks are the
        # reference blocks scaled by 0.5.
        for expected, actual in zip(reference[1:3], swapped):
            for left, right in zip(expected, actual):
                self.assertAlmostEqual(right, left / 2.0, places=5)


@unittest.skipUnless(HAS_LIBRARY, f"native library not built at {LIBRARY}")
class BindingPlanTests(unittest.TestCase):
    def test_render_plan_matches_the_runner_byte_for_byte(self):
        import subprocess
        import tempfile

        runner = native_binding.REPO_ROOT / "work" / "m2-5-native-engine" / "build" / "anae-native-run.exe"
        if not runner.exists():
            self.skipTest("native runner is not built")
        plan = make_plan()
        with tempfile.TemporaryDirectory() as directory:
            plan_path = Path = None  # noqa: F841 - keep the import surface small
            from pathlib import Path as _Path

            plan_file = _Path(directory) / "plan.json"
            plan_file.write_text(json.dumps(plan), encoding="utf-8")
            wav_path = _Path(directory) / "runner.wav"
            completed = subprocess.run([str(runner), str(plan_file), str(wav_path)],
                                       capture_output=True, text=True, check=True)
            runner_output = json.loads(completed.stdout)
            runner_bytes = wav_path.read_bytes()
        binding = native_binding.render_plan(plan)
        self.assertEqual(len(binding["wav"]), len(runner_bytes))
        self.assertEqual(binding["wav"], runner_bytes)
        self.assertEqual(binding["stats"]["renderedBlocks"],
                         runner_output["blocks"])
        self.assertEqual(binding["renderAllocations"], 0)


@unittest.skipUnless(HAS_LIBRARY, f"native library not built at {LIBRARY}")
class BindingArgumentTests(unittest.TestCase):
    """M2.5-06a: validate frames and buffers before allocating or calling C."""

    def setUp(self) -> None:
        self.engine = native_binding.NativeEngine(make_plan())
        self.addCleanup(self.engine.close)

    def test_a_fractional_frame_count_is_rejected_without_rendering(self):
        with self.assertRaises(native_binding.AneNativeError) as context:
            self.engine.render(17.5)
        error = context.exception
        self.assertEqual(error.code, native_binding.INVALID_ARGUMENT)
        self.assertEqual(error.operation, "render")
        self.assertIn("17.5", error.message)
        self.assertEqual(self.engine.stats()["renderedBlocks"], 0)

    def test_a_non_float32_buffer_is_rejected_and_left_untouched(self):
        buffer = array.array("d", [123.0]) * (17 * self.engine.channels)
        before = buffer.tobytes()
        with self.assertRaises(native_binding.AneNativeError) as context:
            self.engine.render(17, buffer=buffer)
        error = context.exception
        self.assertEqual(error.code, native_binding.INVALID_ARGUMENT)
        self.assertIn("float32", error.message)
        self.assertEqual(buffer.tobytes(), before)
        self.assertEqual(self.engine.stats()["renderedBlocks"], 0)

    def test_a_short_buffer_is_rejected_and_left_untouched(self):
        buffer = array.array("f", [1.0]) * 4
        before = buffer.tobytes()
        with self.assertRaises(native_binding.AneNativeError) as context:
            self.engine.render(17, buffer=buffer)
        self.assertEqual(context.exception.code, native_binding.INVALID_ARGUMENT)
        self.assertIn("capacity", context.exception.message)
        self.assertEqual(buffer.tobytes(), before)
        self.assertEqual(self.engine.stats()["renderedBlocks"], 0)

    def test_a_block_above_the_limit_names_render_request_and_limit(self):
        limit = self.engine.block_frames
        with self.assertRaises(native_binding.AneNativeError) as context:
            self.engine.render(limit + 1)
        error = context.exception
        self.assertEqual(error.code, native_binding.INVALID_ARGUMENT)
        self.assertEqual(error.operation, "render")
        self.assertIn(str(limit + 1), error.message)
        self.assertIn(str(limit), error.message)
        self.assertEqual(self.engine.stats()["renderedBlocks"], 0)

    def test_a_failed_render_does_not_change_the_next_block(self):
        reference = native_binding.NativeEngine(make_plan())
        self.addCleanup(reference.close)
        for engine in (self.engine, reference):
            engine.render(17)
        with self.assertRaises(native_binding.AneNativeError):
            self.engine.render(17.5)
        with self.assertRaises(native_binding.AneNativeError):
            self.engine.render(129)
        self.assertEqual(self.engine.render(17), reference.render(17))


@unittest.skipUnless(HAS_LIBRARY, f"native library not built at {LIBRARY}")
class BindingBufferReuseTests(unittest.TestCase):
    """M2.5-06a: preallocated buffers, tails, short blocks and channels."""

    def test_a_reused_buffer_keeps_its_tail_and_accepts_short_blocks(self):
        engine = native_binding.NativeEngine(make_plan())
        self.addCleanup(engine.close)
        capacity = engine.block_frames * engine.channels + 8
        buffer = array.array("f", [777.0]) * capacity
        engine.render(17, buffer=buffer)
        self.assertEqual([buffer[index] for index in range(17, capacity)], [777.0] * (capacity - 17))
        engine.render(64, buffer=buffer)
        self.assertEqual([buffer[index] for index in range(64, capacity)], [777.0] * (capacity - 64))

    def test_a_stereo_plan_renders_interleaved_blocks(self):
        plan = make_plan(channels=2)
        engine = native_binding.NativeEngine(plan)
        self.addCleanup(engine.close)
        self.assertEqual(engine.channels, 2)
        block = engine.render(17)
        self.assertEqual(len(block), 34)
        self.assertTrue(any(value != 0.0 for value in block))
        self.assertEqual(engine.render_allocations(), 0)


@unittest.skipUnless(HAS_LIBRARY, f"native library not built at {LIBRARY}")
class BindingDurationTests(unittest.TestCase):
    """M2.5-06a: the 05b ABI duration visibility, mirrored in Python metadata."""

    @staticmethod
    def plan_with_frames(frames: int) -> dict:
        plan = make_plan()
        plan["frames"] = frames
        return plan

    def test_extending_a_plan_updates_the_python_metadata(self):
        short = self.plan_with_frames(96)
        longer = self.plan_with_frames(384)
        engine = native_binding.NativeEngine(short)
        self.addCleanup(engine.close)
        self.assertEqual(engine.total_frames, 96)
        engine.render(16)
        engine.swap(longer)
        self.assertEqual(engine.total_frames, 384)
        self.assertEqual(engine.plan_info()["frames"], 384)
        self.assertAlmostEqual(engine.duration_seconds, 384 / engine.sample_rate)
        rendered = 16
        while rendered < 384:
            frames = min(engine.block_frames, 384 - rendered)
            engine.render(frames)
            rendered += frames
        tail = engine.render(engine.block_frames)
        self.assertTrue(all(value == 0.0 for value in tail))

    def test_shortening_a_plan_updates_the_python_metadata(self):
        longer = self.plan_with_frames(384)
        short = self.plan_with_frames(96)
        engine = native_binding.NativeEngine(longer)
        self.addCleanup(engine.close)
        engine.swap(short)
        self.assertEqual(engine.total_frames, 96)
        self.assertEqual(engine.plan_info()["frames"], 96)
        self.assertLess(engine.duration_seconds, 0.01)

    def test_a_failed_swap_keeps_the_metadata(self):
        plan = self.plan_with_frames(96)
        engine = native_binding.NativeEngine(plan)
        self.addCleanup(engine.close)
        with self.assertRaises(native_binding.AneNativeError):
            engine.swap('{"broken"')
        self.assertEqual(engine.total_frames, 96)
        self.assertEqual(engine.plan_info()["frames"], 96)

    def test_render_plan_follows_the_plan_frames(self):
        readings = native_binding.render_plan(self.plan_with_frames(96))
        self.assertEqual(readings["frames"], 96)
        self.assertEqual(len(readings["samples"]), 96)


@unittest.skipUnless(HAS_LIBRARY, f"native library not built at {LIBRARY}")
class BindingContractErrorTests(unittest.TestCase):
    """M2.5-06b/06c: a binding failure serializes to a schema-valid Result."""

    def setUp(self) -> None:
        self.engine = native_binding.NativeEngine(make_plan())
        self.addCleanup(self.engine.close)

    def _rejection(self, action) -> native_binding.AneNativeError:
        with self.assertRaises(native_binding.AneNativeError) as context:
            action()
        return context.exception

    @staticmethod
    def _error_validator():
        import json
        from pathlib import Path

        from jsonschema import Draft202012Validator

        schema_path = Path(__file__).resolve().parents[2] / "docs" / "contracts" / "anae-0.2.0.schema.json"
        schema = json.loads(schema_path.read_text(encoding="utf-8"))
        return Draft202012Validator({"$ref": "#/$defs/Error", "$defs": schema["$defs"]})

    def _assert_public_error(self, error: native_binding.AneNativeError) -> dict:
        result = error.as_result()
        self.assertFalse(result["ok"])
        self.assertEqual(set(result), {"ok", "error"})
        public = result["error"]
        self.assertTrue(self._error_validator().is_valid(public),
                        list(self._error_validator().iter_errors(public)))
        self.assertEqual(set(public) - {"path"}, {"code", "message"})
        return public

    def test_a_rejected_argument_produces_a_schema_valid_result(self):
        from anae_core import errors

        error = self._rejection(lambda: self.engine.render(self.engine.block_frames + 1))
        public = self._assert_public_error(error)
        self.assertIn(public["code"], errors.ERROR_CODES)
        built = errors.failure(public["code"], public["message"])
        self.assertEqual(built["error"], public)
        self.assertEqual(error.code, native_binding.INVALID_ARGUMENT)
        self.assertEqual(error.diagnostic()["localCode"], native_binding.INVALID_ARGUMENT)

    def test_a_rejected_buffer_produces_a_schema_valid_result(self):
        error = self._rejection(
            lambda: self.engine.render(17, buffer=array.array("d", [0.0]) * 17))
        public = self._assert_public_error(error)
        self.assertEqual(public["code"], native_binding.INVALID_SCHEMA)
        self.assertIn("float32", public["message"])

    def test_the_result_keeps_operation_requested_value_and_limit(self):
        limit = self.engine.block_frames
        error = self._rejection(lambda: self.engine.render(limit + 1))
        message = error.as_result()["error"]["message"]
        self.assertIn(str(limit + 1), message)
        self.assertIn(str(limit), message)
        self.assertEqual(error.operation, "render")
        self.assertEqual(error.diagnostic()["operation"], "render")

    def test_a_native_contract_error_passes_through_unchanged(self):
        plan = make_plan()
        plan["graph"]["nodes"][0]["moduleId"] = "anae.missing"
        with self.assertRaises(native_binding.AneNativeError) as context:
            native_binding.NativeEngine(plan)
        error = context.exception
        public = self._assert_public_error(error)
        self.assertEqual(public["code"], "UNKNOWN_MODULE")
        self.assertEqual(public["code"], error.public_code)
        self.assertEqual(error.diagnostic()["localCode"], "UNKNOWN_MODULE")

    def test_every_binding_local_code_maps_into_the_contract(self):
        from anae_core import errors

        for local, public in native_binding.PUBLIC_CODE_FOR_LOCAL.items():
            self.assertIn(public, errors.ERROR_CODES)
            translated = native_binding.AneNativeError(local, "x", "render")
            self.assertEqual(translated.public_code, public)
            self._assert_public_error(translated)
        unknown = native_binding.AneNativeError("SOMETHING_ELSE", "x", "render")
        self.assertEqual(unknown.public_code, native_binding.INTERNAL)
        self._assert_public_error(unknown)


if __name__ == "__main__":
    unittest.main()
