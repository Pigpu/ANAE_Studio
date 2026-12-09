"""Execution-preparation and management surfaces (M2.5-07).

These cover the public entry points that the main acceptance driver exercises
implicitly: ``prepare_plan``/``export_plan``, ``preflight`` vs publish,
``create_and_edit`` and the documented programming-misuse boundary.
"""

from __future__ import annotations

import json
import unittest

import support
from anae_core import native_plan, unwrap
from anae_sdk import create_sdk


class PreparePlanTests(unittest.TestCase):
    def setUp(self) -> None:
        self.sdk = support.new_sdk()
        self.session = support.plain_session(self, self.sdk)

    def tearDown(self) -> None:
        self.sdk.close()

    def test_prepare_plan_matches_the_accepted_plan_contract(self) -> None:
        plan = unwrap(self.session.prepare_plan(duration_seconds=0.25, channels=1, seed=42))
        self.assertEqual(plan["schemaVersion"], "anae-native-plan/1")
        self.assertEqual(plan["sampleRate"], 48000)
        self.assertEqual(plan["blockFrames"], 128)
        self.assertEqual(plan["channels"], 1)
        self.assertEqual(plan["frames"], 12000)
        validated = native_plan.validate_native_plan(plan, support.modules())
        self.assertTrue(validated["ok"], validated.get("error"))

    def test_export_plan_writes_a_readable_plan_and_publishes_an_event(self) -> None:
        directory = support.temp_dir(self, "anae-sdk-plan-")
        path = directory / "plan.json"
        written = unwrap(self.session.export_plan(str(path), duration_seconds=0.25))
        self.assertTrue(path.is_file())
        self.assertEqual(written["bytes"], path.stat().st_size)
        reread = native_plan.read_native_plan(str(path), {"modules": support.modules()})
        self.assertTrue(reread["ok"], reread.get("error"))
        self.assertEqual(reread["value"]["frames"], 12000)
        types = support.event_types(self.session)
        self.assertIn("plan.exported", types)


class PreflightTests(unittest.TestCase):
    def setUp(self) -> None:
        self.sdk = support.new_sdk()
        self.session = support.plain_session(self, self.sdk)

    def tearDown(self) -> None:
        self.sdk.close()

    def test_preflight_stages_without_publishing_and_commit_publishes(self) -> None:
        revision = self.session.revision()
        events_before = len(support.event_records(self.session))
        edit = self.session.build_edit(
            [{"type": "graph.apply", "command": support.parameter_command(
                value=0.5, command_id="preflight-gain",
                expected_revision=revision["graphRevision"])}],
            edit_id="preflight-edit")
        preview = self.session.preflight(edit)
        self.assertTrue(preview["ok"], preview.get("error"))
        # preflight reports the staged next revision, not the published one
        self.assertEqual(preview["value"]["revision"]["graphRevision"],
                         revision["graphRevision"] + 1)
        self.assertEqual(self.session.revision(), revision)
        self.assertEqual(len(support.event_records(self.session)), events_before)

        committed = self.session.commit(edit)
        self.assertTrue(committed["ok"], committed.get("error"))
        self.assertGreater(committed["value"]["revision"]["graphRevision"],
                           revision["graphRevision"])
        self.assertEqual(support.event_types(self.session)[-1], "project.committed")


class CreateAndEditTests(unittest.TestCase):
    def setUp(self) -> None:
        self.sdk = support.new_sdk()

    def tearDown(self) -> None:
        self.sdk.close()

    def test_create_and_edit_returns_one_session_and_committed_graph(self) -> None:
        created = unwrap(self.sdk.create_and_edit(support.plain_operations(),
                                                  graph_id="create-and-edit"))
        session = created["session"]
        self.assertIsInstance(session, type(created["session"]))
        self.assertEqual(created["graph"]["revision"], 1)
        self.assertEqual(session.revision()["graphId"], "create-and-edit")
        self.assertEqual(len(created["graph"]["nodes"]), 2)

    def test_duplicate_session_id_is_a_programming_error(self) -> None:
        first = unwrap(self.sdk.create_project("dup-session", session_id="dup"))
        self.assertEqual(first.session_id, "dup")
        with self.assertRaises(ValueError):
            self.sdk.create_project("dup-session-2", session_id="dup")
        # the original session is still the authoritative one
        self.assertIs(unwrap(self.sdk.session("dup")), first)


class PublicEntryTests(unittest.TestCase):
    def test_create_sdk_requires_a_list_catalog(self) -> None:
        with self.assertRaises(TypeError):
            create_sdk({"anae.sine": {}})

    def test_unknown_module_document_is_a_public_error(self) -> None:
        sdk = support.new_sdk()
        try:
            session = support.plain_session(self, sdk)
            document = session.read_document()
            document["graph"]["nodes"][0]["moduleId"] = "anae.not-a-module"
            created = sdk.create_session(document)
            support.assert_public_error(self, created, "UNKNOWN_MODULE")
        finally:
            sdk.close()


if __name__ == "__main__":
    unittest.main()
