"""Offline render, parity, reference tolerance, preview, export and analysis.

The SDK is a façade, so the strongest sound-identity checks are:

* the SDK render of the combined v4 project (subgraph + timeline events +
  embedded sample) is **byte-identical** to the existing Core path
  (``anae_core.native_plan.build_native_plan`` on the saved project text +
  ``anae_core.native_binding.render_plan``);
* the SDK render of the accepted v4-pilot project is within the frozen
  native/Web-Audio tolerance owned by ``work/m2-5-native-engine/compare-wav.py``
  (max 1 LSB, RMS 1.0 LSB), and reproduces the accepted dossier reading
  (517 / 48000 samples, max 1 LSB, RMS 0.103783 LSB).

Render tests skip cleanly when the native DLL is missing; preview/export
revision-guard and export-atomicity tests that need a render are skipped in the
same way.
"""

from __future__ import annotations

import json
import unittest

import support

from anae_core import native_binding, native_plan
from anae_sdk import unwrap

V4_RENDER = {"duration_seconds": 0.5, "sample_rate": 48000,
             "block_frames": 128, "channels": 2, "seed": 42}
PLAIN_RENDER = {"duration_seconds": 0.25, "sample_rate": 48000,
                "block_frames": 128, "channels": 1, "seed": 42}


def plain_session(sdk) -> support.ProjectSession:
    session = unwrap(sdk.create_project("sdk-render"))
    unwrap(session.apply_operations(support.plain_operations(), command_id="render-build"))
    unwrap(session.apply_operations(
        [{"type": "parameter.set", "nodeId": "amp", "parameterId": "gain", "value": 0.5}],
        command_id="render-gain"))
    return session


@unittest.skipUnless(support.HAS_LIBRARY, f"native library not built at {support.LIBRARY}")
class CorePathParityTests(unittest.TestCase):
    def test_combined_project_sdk_wav_equals_core_path(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = support.open_combined_project(sdk)
        workspace = support.temp_dir(self)
        project_path = workspace / "combined.soundgraph.json"
        unwrap(session.save(project_path))
        text = project_path.read_text(encoding="utf-8")
        sdk_render = support.assert_ok(self, session.render(
            duration_seconds=0.5, sample_rate=48000, block_frames=128,
            channels=2, seed=42), "sdk render combined")
        options = {"modules": support.modules(), "durationSeconds": 0.5,
                   "sampleRate": 48000, "blockFrames": 128, "channels": 2,
                   "seed": 42}
        plan = support.assert_ok(self, native_plan.build_native_plan(text, options),
                                 "core native plan")
        core_render = native_binding.render_plan(plan)
        self.assertEqual(sdk_render["wav"], core_render["wav"],
                         "the SDK render must be byte-identical to the Core path")
        self.assertEqual(sdk_render["wavSha256"],
                         support.sha256_bytes(core_render["wav"]))
        self.assertEqual(sdk_render["frames"], core_render["frames"])
        self.assertEqual(sdk_render["sampleRate"], core_render["sampleRate"])
        self.assertEqual(sdk_render["channels"], core_render["channels"])
        self.assertEqual(sdk_render["renderAllocations"], 0)
        self.assertEqual(core_render["renderAllocations"], 0)

    def test_plain_project_sdk_wav_equals_core_path(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = plain_session(sdk)
        workspace = support.temp_dir(self)
        project_path = workspace / "plain.soundgraph.json"
        unwrap(session.save(project_path))
        text = project_path.read_text(encoding="utf-8")
        sdk_render = support.assert_ok(self, session.render(**PLAIN_RENDER),
                                       "sdk render plain")
        options = {"modules": support.modules(), "durationSeconds": 0.25,
                   "sampleRate": 48000, "blockFrames": 128, "channels": 1, "seed": 42}
        plan = support.assert_ok(self, native_plan.build_native_plan(text, options),
                                 "core native plan")
        core_render = native_binding.render_plan(plan)
        self.assertEqual(sdk_render["wav"], core_render["wav"])
        self.assertEqual(sdk_render["renderAllocations"], 0)


@unittest.skipUnless(support.HAS_LIBRARY, f"native library not built at {support.LIBRARY}")
class ReferenceToleranceTests(unittest.TestCase):
    def test_v4_pilot_against_web_audio_reference(self):
        """The SDK render reproduces the accepted M2.5-05e native reading."""

        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = support.assert_ok(self, sdk.open_project(support.V4_PILOT_PATH),
                                    "open v4-pilot")
        rendered = support.assert_ok(self, session.render(**V4_RENDER), "render v4-pilot")
        rate, channels, frames, actual = support.decode_pcm16_wav_bytes(rendered["wav"])
        reference_rate, reference_channels, reference_frames, reference = \
            support.read_pcm16_file(support.V4_REFERENCE_PATH)
        self.assertEqual((rate, channels, frames), (48000, 2, 24000))
        self.assertEqual((reference_rate, reference_channels, reference_frames),
                         (48000, 2, 24000))
        metrics = support.wav_metrics(reference, actual)
        self.assertEqual(metrics["samples"], 48000)
        self.assertLessEqual(metrics["maxAbsDiffLsb"],
                             support.REFERENCE_TOLERANCE["maxAbsDiffLsb"],
                             f"v4-pilot vs v4-reference: {metrics}")
        self.assertLessEqual(metrics["rmsDiffLsb"],
                             support.REFERENCE_TOLERANCE["rmsDiffLsb"],
                             f"v4-pilot vs v4-reference: {metrics}")
        # Pin the accepted dossier reading, so a change to the SDK render path
        # cannot silently drift outside the accepted evidence.
        accepted = support.V4_PILOT_REFERENCE_READING
        self.assertEqual(metrics["differentSamples"], accepted["differentSamples"],
                         f"accepted reading was {accepted}, measured {metrics}")
        self.assertEqual(metrics["maxAbsDiffLsb"], accepted["maxAbsDiffLsb"])
        self.assertAlmostEqual(metrics["rmsDiffLsb"], accepted["rmsDiffLsb"], places=6)
        self.assertEqual(rendered["wavSha256"], support.V4_PILOT_WAV_SHA256,
                         "the accepted v4-pilot SDK render digest changed")


@unittest.skipUnless(support.HAS_LIBRARY, f"native library not built at {support.LIBRARY}")
class RenderGeometryTests(unittest.TestCase):
    def test_render_and_preview_geometry(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = plain_session(sdk)
        rendered = support.assert_ok(self, session.render(**PLAIN_RENDER), "render")
        self.assertEqual(rendered["frames"], 12000)
        self.assertEqual(rendered["durationSeconds"], 0.25)
        self.assertEqual(rendered["wavBytes"], 44 + 12000 * 2)
        self.assertEqual(len(rendered["wav"]), rendered["wavBytes"])
        self.assertEqual(support.wav_header(rendered["wav"])["audioFormat"], 1)
        self.assertEqual(support.wav_header(rendered["wav"])["channels"], 1)
        self.assertEqual(rendered["stats"]["renderedBlocks"], 94)
        self.assertEqual(rendered["stats"]["overBudget"], 0.0)

        preview = support.assert_ok(self, session.preview(duration_seconds=0.25),
                                    "preview")
        self.assertEqual(preview["frames"], 12000)
        self.assertEqual(preview["durationSeconds"], 0.25)
        self.assertEqual(preview["channels"], 1)
        self.assertEqual(preview["wavBytes"], 44 + preview["frames"] * 2)
        self.assertEqual(len(preview["wav"]), preview["wavBytes"])
        self.assertEqual(support.wav_header(preview["wav"])["channels"], 1)

    def test_revision_guard_render_and_preview(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = plain_session(sdk)
        current = session.revision()
        stale = current["graphRevision"] + 3
        refused = session.render(expected_revision=stale, duration_seconds=0.05)
        error = support.assert_public_error(self, refused, "REVISION_CONFLICT")
        self.assertIn("expectedRevision", error.get("path", ""))
        refused_preview = session.preview(duration_seconds=0.05,
                                          expected_revision=stale)
        support.assert_public_error(self, refused_preview, "REVISION_CONFLICT")
        accepted = support.assert_ok(
            self, session.render(expected_revision=current["graphRevision"],
                                 duration_seconds=0.05),
            "render at the current revision")
        self.assertEqual(accepted["revision"], current)
        self.assertEqual(accepted["revisionAfter"], session.revision())

    def test_repeated_render_is_byte_identical(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = plain_session(sdk)
        first = support.assert_ok(self, session.render(**PLAIN_RENDER), "first render")
        second = support.assert_ok(self, session.render(**PLAIN_RENDER), "second render")
        self.assertEqual(first["wav"], second["wav"])
        self.assertEqual(first["wavSha256"], second["wavSha256"])
        self.assertEqual(first["renderAllocations"], 0)
        self.assertEqual(second["renderAllocations"], 0)


@unittest.skipUnless(support.HAS_LIBRARY, f"native library not built at {support.LIBRARY}")
class ExportTests(unittest.TestCase):
    def test_export_is_atomic_and_matches_render_bytes(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = plain_session(sdk)
        rendered = support.assert_ok(self, session.render(**PLAIN_RENDER), "render")
        workspace = support.temp_dir(self)
        target = workspace / "nested" / "out.wav"
        exported = support.assert_ok(self, session.export(target, **PLAIN_RENDER),
                                     "export")
        self.assertTrue(target.exists())
        self.assertEqual(target.read_bytes(), rendered["wav"])
        self.assertEqual(exported["path"], str(target))
        self.assertEqual(exported["sha256"], rendered["wavSha256"])
        self.assertEqual(exported["bytes"], rendered["wavBytes"])
        self.assertEqual(exported["frames"], rendered["frames"])
        self.assertEqual(exported["renderAllocations"], 0)
        leftovers = [path.name for path in target.parent.iterdir()
                     if path.name != target.name]
        self.assertEqual(leftovers, [])

    def test_failed_export_leaves_the_previous_file_untouched(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = plain_session(sdk)
        workspace = support.temp_dir(self)
        target = workspace / "keep.wav"
        sentinel = b"previous contents"
        target.write_bytes(sentinel)
        stale = session.revision()["graphRevision"] + 7
        refused = session.export(target, expected_revision=stale,
                                 duration_seconds=0.05)
        support.assert_public_error(self, refused, "REVISION_CONFLICT")
        self.assertEqual(target.read_bytes(), sentinel,
                         "a failed export must leave the previous file untouched")
        support.assert_ok(self, session.export(target, **PLAIN_RENDER), "export")
        self.assertNotEqual(target.read_bytes(), sentinel)
        self.assertTrue(target.read_bytes().startswith(b"RIFF"))


@unittest.skipUnless(support.HAS_LIBRARY, f"native library not built at {support.LIBRARY}")
class InstanceIsolationTests(unittest.TestCase):
    def test_interleaved_sessions_render_like_isolated_sessions(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        loud = unwrap(sdk.create_project("isolation-loud"))
        unwrap(loud.apply_operations(support.sine_gain_operations(gain=0.8),
                                     command_id="loud-build"))
        quiet = unwrap(sdk.create_project("isolation-quiet"))
        unwrap(quiet.apply_operations(support.sine_gain_operations(gain=0.2),
                                      command_id="quiet-build"))
        # Interleave the two engine instances.
        loud_first = support.assert_ok(self, loud.render(duration_seconds=0.1),
                                       "first loud render")
        quiet_first = support.assert_ok(self, quiet.render(duration_seconds=0.1),
                                        "first quiet render")
        loud_second = support.assert_ok(self, loud.render(duration_seconds=0.1),
                                        "second loud render")
        quiet_second = support.assert_ok(self, quiet.render(duration_seconds=0.1),
                                         "second quiet render")
        self.assertEqual(loud_first["wav"], loud_second["wav"])
        self.assertEqual(quiet_first["wav"], quiet_second["wav"])
        self.assertNotEqual(loud_first["wavSha256"], quiet_first["wavSha256"])
        self.assertNotEqual(loud.read_graph(), quiet.read_graph())
        # Two independent Sdk instances producing the same graph render the same
        # bytes as the interleaved session (no shared engine state).
        other_sdk = support.new_sdk()
        self.addCleanup(other_sdk.close)
        isolated = unwrap(other_sdk.create_project("isolation-loud"))
        unwrap(isolated.apply_operations(support.sine_gain_operations(gain=0.8),
                                         command_id="loud-build"))
        isolated_render = support.assert_ok(self, isolated.render(duration_seconds=0.1),
                                            "isolated loud render")
        self.assertEqual(isolated_render["wav"], loud_first["wav"])
        self.assertEqual(isolated.render(duration_seconds=0.1)["value"]["renderAllocations"], 0)


@unittest.skipUnless(support.HAS_LIBRARY, f"native library not built at {support.LIBRARY}")
class AnalysisTests(unittest.TestCase):
    def test_objective_analysis_readings(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = unwrap(sdk.create_project("analysis"))
        unwrap(session.apply_operations(
            support.sine_gain_operations(frequency=440, gain=0.5),
            command_id="analysis-build"))
        rendered = support.assert_ok(
            self, session.render(duration_seconds=0.5, sample_rate=48000,
                                 channels=1, block_frames=128, seed=42),
            "render for analysis")
        analysis = support.assert_ok(self, session.analyze(render_result=rendered),
                                     "analyze")
        self.assertEqual(analysis["frames"], 24000)
        self.assertEqual(analysis["sampleRate"], 48000)
        self.assertEqual(analysis["channels"], 1)
        self.assertEqual(analysis["durationSeconds"], 0.5)
        self.assertAlmostEqual(analysis["peak"], 0.5, places=6)
        self.assertAlmostEqual(analysis["rms"], 0.34975619, places=6)
        self.assertAlmostEqual(float(analysis["frequencyEstimateHz"]), 440.0, places=1)
        self.assertEqual(analysis["zeroCrossings"], 220)
        self.assertEqual(analysis["wavSha256"], rendered["wavSha256"])
        self.assertEqual(analysis["renderAllocations"], 0)
        self.assertEqual(analysis["revision"], rendered["revision"])
        self.assertEqual(len(analysis["channelsDetail"]), 1)

    def test_analyze_pcm_roundtrip(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = plain_session(sdk)
        rendered = support.assert_ok(self, session.render(**PLAIN_RENDER), "render")
        decoded = support.assert_ok(self, session.analyze_pcm(rendered["wav"]),
                                    "analyze_pcm")
        self.assertEqual(decoded["frames"], rendered["frames"])
        self.assertEqual(decoded["channels"], rendered["channels"])
        self.assertEqual(decoded["sampleRate"], rendered["sampleRate"])
        self.assertEqual(decoded["wavBytes"], rendered["wavBytes"])
        self.assertEqual(decoded["wavSha256"], rendered["wavSha256"])
        self.assertEqual(decoded["pcm16Frames"], rendered["frames"])
        self.assertAlmostEqual(decoded["peak"], 0.5, places=6)
        bad = session.analyze_pcm(b"not a wave file")
        support.assert_public_error(self, bad, "INVALID_SCHEMA")


if __name__ == "__main__":
    unittest.main()
