"""Extension entry and catalog boundary (M2.5-07).

``Sdk.register_modules`` is the documented L1/L0 extension point:

* it adds definitions for **future** sessions only (existing sessions keep the
  catalog captured at creation);
* a registered ``anae.subgraph.*`` definition is data: a future session can be
  created through ``Sdk.create_session``, the definition put into the document
  through the ``definition.put`` flow, and a call node of it then renders;
* a registered native module descriptor is authoring data only - rendering it
  reports ``UNKNOWN_MODULE``/``UNSUPPORTED_CAPABILITY`` until the engine is
  rebuilt (documented L0 boundary);
* the registered catalog is validated and reported by
  ``list_modules``/``describe_module``/``base_modules``.
"""

from __future__ import annotations

import unittest

import support

from anae_sdk import default_document, unwrap


class RegisterModulesTests(unittest.TestCase):
    def test_registration_affects_future_sessions_only(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        existing = unwrap(sdk.create_project("before-registration"))
        before_modules = [entry["id"] for entry in existing.modules()]
        definition = support.subgraph_definition("anae.subgraph.sdk-registered")
        registered = support.assert_ok(self, sdk.register_modules([definition]),
                                       "register subgraph definition")
        self.assertEqual(registered["registered"], 1)
        self.assertIn("anae.subgraph.sdk-registered",
                      [entry["id"] for entry in registered["modules"]])
        # A catalog created after registration sees the definition.
        future = unwrap(sdk.create_project("after-registration"))
        future_modules = [entry["id"] for entry in future.modules()]
        self.assertIn("anae.subgraph.sdk-registered", future_modules)
        # The session created before registration keeps its creation catalog.
        self.assertNotIn("anae.subgraph.sdk-registered", before_modules)
        refused = existing.apply_operations([
            {"type": "node.add", "node": {
                "id": "call", "moduleId": "anae.subgraph.sdk-registered",
                "moduleVersion": "0.1.0", "layerId": "main", "parameters": {}}},
        ], command_id="registered-existing")
        support.assert_public_error(self, refused, "UNKNOWN_MODULE")
        # The future session validates a call node of the registered definition.
        added = support.assert_ok(self, future.apply_operations([
            {"type": "node.add", "node": {
                "id": "call", "moduleId": "anae.subgraph.sdk-registered",
                "moduleVersion": "0.1.0", "layerId": "main", "parameters": {}}},
            {"type": "output.set", "output": {"nodeId": "call", "portId": "audioOut"}},
        ], command_id="registered-future"), "add registered call")
        self.assertTrue(added["nodes"])

    def test_registration_validation_and_duplicates(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        definition = support.subgraph_definition("anae.subgraph.sdk-duplicate")
        self.assertEqual(support.assert_ok(
            self, sdk.register_modules([definition]), "register")["registered"], 1)
        again = support.assert_ok(self, sdk.register_modules([definition]),
                                  "re-register identical")
        self.assertEqual(again["registered"], 0)
        conflict = sdk.register_modules([dict(definition, description="different")])
        error = support.assert_public_error(self, conflict, "INVALID_GRAPH")
        if error.get("path") is not None:
            self.assertTrue(error["path"].startswith("/"),
                            f"error paths are JSON Pointers: {error}")
        support.assert_public_error(self, sdk.register_modules([]), "INVALID_SCHEMA")
        support.assert_public_error(self, sdk.register_modules([{"id": 7}]),
                                    "INVALID_SCHEMA")
        support.assert_public_error(self, sdk.register_modules([{"id": "x.y"}]),
                                    "INVALID_SCHEMA")
        self.assertEqual(len(support.assert_ok(self, sdk.list_modules(),
                                               "list")), 29,
                         "failed registrations must not leak catalog entries")


@unittest.skipUnless(support.HAS_LIBRARY, f"native library not built at {support.LIBRARY}")
class RegisteredSubgraphRenderingTests(unittest.TestCase):
    def test_registered_subgraph_definition_is_usable_by_a_future_session(self):
        """register_modules -> create_session -> definition.put -> render."""

        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        definition = support.subgraph_definition("anae.subgraph.sdk-renderable",
                                                 frequency=330.0)
        support.assert_ok(self, sdk.register_modules([definition]), "register definition")
        session = support.assert_ok(self, sdk.create_session(
            default_document("extension-flow", seed=42)), "create future session")
        self.assertIn("anae.subgraph.sdk-renderable",
                      [entry["id"] for entry in session.modules()])
        committed = support.assert_ok(self, session.commit_operations(
            [{"type": "definition.put", "definition": definition}],
            edit_id="extension-definition"), "definition.put")
        self.assertEqual(committed["revision"]["definitionRevision"], 1)
        self.assertEqual([(entry["id"], entry["version"]) for entry in session.definitions()],
                         [("anae.subgraph.sdk-renderable", "0.1.0")])
        self.assertIn("project.committed", support.event_types(session))
        support.assert_ok(self, session.apply_operations([
            {"type": "node.add", "node": {
                "id": "call", "moduleId": "anae.subgraph.sdk-renderable",
                "moduleVersion": "0.1.0", "layerId": "main", "parameters": {}}},
            {"type": "output.set", "output": {"nodeId": "call", "portId": "audioOut"}},
        ], command_id="extension-call"), "add call node")
        rendered = support.assert_ok(self, session.render(duration_seconds=0.1,
                                                          seed=42), "render extension")
        self.assertEqual(rendered["frames"], 4800)
        self.assertEqual(rendered["renderAllocations"], 0)
        analysis = support.assert_ok(self, session.analyze(render_result=rendered),
                                     "analyze extension render")
        self.assertGreater(analysis["peak"], 0.0,
                           "the registered subgraph definition must produce audio")
        # The same extension definition renders identically through an
        # equivalent plain sine graph at the definition's fixed frequency.
        plain_sdk = support.new_sdk()
        self.addCleanup(plain_sdk.close)
        plain = unwrap(plain_sdk.create_project("extension-plain", seed=42))
        unwrap(plain.apply_operations([
            {"type": "node.add", "node": {
                "id": "call", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {"frequency": 330}}},
            {"type": "output.set", "output": {"nodeId": "call", "portId": "audioOut"}},
        ], command_id="extension-plain"))
        plain_render = support.assert_ok(self, plain.render(duration_seconds=0.1,
                                                            seed=42), "plain render")
        self.assertEqual(rendered["wav"], plain_render["wav"],
                         "the expanded subgraph equals the equivalent plain graph")

    def test_registered_native_module_is_authoring_only(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        custom = support.define_module("anae.test.native-gain", "anae.gain")
        support.assert_ok(self, sdk.register_modules([custom]), "register native module")
        session = unwrap(sdk.create_project("native-extension"))
        support.assert_ok(self, session.apply_operations([
            {"type": "node.add", "node": {
                "id": "osc", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
                "layerId": "main", "parameters": {"frequency": 220}}},
            {"type": "node.add", "node": {
                "id": "amp", "moduleId": "anae.test.native-gain",
                "moduleVersion": "0.1.0", "layerId": "main",
                "parameters": {"gain": 0.5}}},
            {"type": "connection.add", "connection": {
                "id": "osc-amp",
                "from": {"nodeId": "osc", "portId": "audioOut"},
                "to": {"nodeId": "amp", "portId": "audioIn"}}},
            {"type": "output.set", "output": {"nodeId": "amp", "portId": "audioOut"}},
        ], command_id="native-extension-build"), "edit with registered native module")
        self.assertEqual([node["id"] for node in session.read_graph()["nodes"]],
                         ["osc", "amp"])
        refused = session.render(duration_seconds=0.1)
        support.assert_public_error(self, refused,
                                    ("UNKNOWN_MODULE", "UNSUPPORTED_CAPABILITY"))
        # The authoring/query surface still works: this is the documented L0
        # boundary (a new native DSP module needs an engine rebuild).
        self.assertEqual(session.revision()["graphRevision"], 1)


class ExistingSessionCatalogTests(unittest.TestCase):
    def test_existing_session_keeps_creation_catalog(self):
        sdk = support.new_sdk()
        self.addCleanup(sdk.close)
        session = unwrap(sdk.create_project("frozen-catalog"))
        catalog_size = len(session.modules())
        support.assert_ok(self, sdk.register_modules([
            support.define_module("anae.test.late-module")]), "late registration")
        self.assertEqual(len(session.modules()), catalog_size,
                         "an open session keeps its creation catalog")
        self.assertEqual(len(sdk.list_modules()["value"]), 29)
        refused = session.apply_operations([
            {"type": "node.add", "node": {
                "id": "late", "moduleId": "anae.test.late-module",
                "moduleVersion": "0.1.0", "layerId": "main", "parameters": {}}},
        ], command_id="frozen-catalog-add")
        support.assert_public_error(self, refused, "UNKNOWN_MODULE")


if __name__ == "__main__":
    unittest.main()
