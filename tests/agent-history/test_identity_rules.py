"""Identity, storage-layout and lifecycle tests for the M3-02a history contract.

Covers the draft-v1 rules from ``docs/contracts/agent-project-history.md``:

* canonical path + ``ph-<sha256-prefix>`` key generation (same directory,
  aliases, case, Unicode, golden vectors);
* the ``.anae/history/<key>/project-history.v1.json`` layout and path-traversal
  rejection;
* unsaved-project memory-only behaviour, first save, open by path key,
  rename/move/copy, save-as independence and unconfirmed binding;
* missing/corrupt history never blocks the project and is never deleted.

The tests use only the standard library and a temporary directory; no network
access and no user-home data.
"""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path

import samples

EXAMPLE = samples.example_project_path()
GRAPH = "g-metal-001"


def _write_history(project_path, bundle) -> Path:
    target = samples.history_file_for_path(project_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(samples.sample_text(bundle), encoding="utf-8")
    return target


def _read_history(project_path, graph_id=GRAPH):
    return samples.read_history_file(
        samples.history_file_for_path(project_path),
        project_path=str(project_path),
        graph_id=graph_id,
    )


def _rename_conversation(bundle, conversation_id):
    """Give a bundle a distinguishable conversation/run/draft id set."""

    old = bundle["conversations"][0]["id"]
    bundle["conversations"][0]["id"] = conversation_id
    for message in bundle["conversations"][0]["messages"]:
        message["id"] = f"{conversation_id}-{message['role']}"
    for run in bundle["runs"]:
        if run["conversationId"] == old:
            run["conversationId"] = conversation_id
    for draft in bundle["drafts"]:
        if draft["conversationId"] == old:
            draft["conversationId"] = conversation_id
    return bundle


class _TempProjectCase(unittest.TestCase):
    def setUp(self):
        self._temp = tempfile.TemporaryDirectory(prefix="anae-history-identity-")
        self.root = Path(self._temp.name)
        self.project = self.root / "metal.soundgraph"
        self.project.write_text('{"format": "anae-project", "fileVersion": 4}',
                                encoding="utf-8")

    def tearDown(self):
        self._temp.cleanup()


class CanonicalPathTests(_TempProjectCase):
    def test_canonical_path_is_absolute_resolved_and_case_normalised(self):
        canonical = samples.canonical_project_path(self.project)
        expected = os.path.normcase(str(self.project.resolve()))
        self.assertEqual(canonical, expected)
        self.assertTrue(os.path.isabs(canonical))
        self.assertEqual(canonical, samples.canonical_project_path(Path(self.project)))

    def test_project_key_is_deterministic_and_well_formed(self):
        first = samples.project_key(self.project)
        second = samples.project_key(self.project)
        self.assertEqual(first, second)
        self.assertRegex(first, r"^ph-[0-9a-f]{16}$")
        self.assertEqual(len(first), 19)
        self.assertTrue(samples.is_valid_history_key(first))

    def test_alias_spellings_collapse_to_one_identity(self):
        subdirectory = self.root / "sub"
        subdirectory.mkdir()
        variants = {
            "absolute": str(self.project),
            "path-object": self.project,
            "resolved": str(self.project.resolve()),
            "dot-dot": os.path.join(str(self.root), "sub", "..", self.project.name),
            "path-dot-dot": str(subdirectory / ".." / self.project.name),
        }
        if os.name == "nt":
            variants["forward-slashes"] = str(self.project).replace("\\", "/")
            variants["upper-case"] = str(self.project).upper()
        canonicals = {samples.canonical_project_path(value) for value in variants.values()}
        keys = {samples.project_key(value) for value in variants.values()}
        self.assertEqual(len(canonicals), 1, canonicals)
        self.assertEqual(len(keys), 1, keys)

    def test_relative_path_resolves_from_the_process_working_directory(self):
        previous = os.getcwd()
        try:
            os.chdir(self.root)
            relative = samples.canonical_project_path(self.project.name)
        finally:
            os.chdir(previous)
        self.assertEqual(relative, samples.canonical_project_path(self.project))

    def test_unicode_project_path_has_a_stable_key(self):
        unicode_project = self.root / "金属 碰撞.soundgraph"
        unicode_project.write_text("{}", encoding="utf-8")
        key = samples.project_key(unicode_project)
        self.assertRegex(key, r"^ph-[0-9a-f]{16}$")
        self.assertEqual(key, samples.project_key(str(unicode_project)))
        self.assertNotEqual(key, samples.project_key(self.project))
        self.assertIn("金属 碰撞.soundgraph",
                      samples.canonical_project_path(unicode_project))

    def test_identity_helpers_are_pure(self):
        before = {path.name for path in self.root.iterdir()}
        project_before = self.project.read_bytes()
        samples.project_key(self.project)
        samples.history_file_for_path(self.project)
        samples.binding_for_project_path(str(self.project))
        after = {path.name for path in self.root.iterdir()}
        self.assertEqual(before, after)
        self.assertNotIn(".anae", after)
        self.assertEqual(self.project.read_bytes(), project_before)


class GoldenVectorTests(unittest.TestCase):
    """Pin the key derivation with fixed vectors (one block per platform)."""

    @unittest.skipUnless(os.name == "nt", "Windows canonical-path vectors")
    def test_windows_vectors(self):
        self.assertEqual(
            samples.canonical_project_path(r"C:\Projects\ANAE Demo\metal.soundgraph"),
            r"c:\projects\anae demo\metal.soundgraph",
        )
        self.assertEqual(
            samples.project_key(r"C:\Projects\ANAE Demo\metal.soundgraph"),
            "ph-f015997e649b3de6",
        )
        self.assertEqual(
            samples.project_key(r"C:\Projects\ANAE Demo\wood.soundgraph"),
            "ph-4cecdf9db76bf731",
        )
        self.assertEqual(
            samples.project_key("C:\\项目\\金属 碰撞.soundgraph"),
            "ph-ff08979912d054f9",
        )
        self.assertNotEqual(
            samples.project_key(r"C:\Projects\ANAE Demo\metal.soundgraph"),
            samples.project_key(r"C:\Projects\ANAE Demo\wood.soundgraph"),
        )

    @unittest.skipUnless(os.name != "nt", "POSIX canonical-path vectors")
    def test_posix_vectors(self):
        self.assertEqual(
            samples.project_key("/projects/ANAE Demo/metal.soundgraph"),
            "ph-7a6a88263ee61ca3",
        )
        self.assertEqual(
            samples.project_key("/srv/anae/金属.soundgraph"),
            "ph-69fcb0d5b76dc80f",
        )


class SameDirectoryProjectsTests(_TempProjectCase):
    def test_two_projects_in_one_directory_get_distinct_keys(self):
        wood = self.root / "wood.soundgraph"
        wood.write_text("{}", encoding="utf-8")
        metal_key = samples.project_key(self.project)
        wood_key = samples.project_key(wood)
        self.assertNotEqual(metal_key, wood_key)
        self.assertNotEqual(samples.history_file_for_path(self.project),
                            samples.history_file_for_path(wood))
        self.assertEqual(samples.history_file_for_path(self.project).parent.parent,
                         samples.history_file_for_path(wood).parent.parent)

    def test_same_file_name_in_different_directories_gets_distinct_keys(self):
        first_dir = self.root / "one"
        second_dir = self.root / "two"
        first_dir.mkdir()
        second_dir.mkdir()
        first = first_dir / "project.soundgraph"
        second = second_dir / "project.soundgraph"
        first.write_text("{}", encoding="utf-8")
        second.write_text("{}", encoding="utf-8")
        self.assertNotEqual(samples.project_key(first), samples.project_key(second))

    def test_legacy_json_extension_is_a_different_identity(self):
        legacy_double = self.root / "legacy.soundgraph.json"
        legacy_single = self.root / "legacy.soundgraph"
        legacy_double.write_text("{}", encoding="utf-8")
        legacy_single.write_text("{}", encoding="utf-8")
        self.assertNotEqual(samples.project_key(legacy_double),
                            samples.project_key(legacy_single))

    @unittest.skipUnless(os.name == "nt", "case-insensitive filesystem")
    def test_case_alias_of_the_same_file_keeps_the_same_key(self):
        upper = str(self.project).upper()
        self.assertEqual(samples.project_key(upper), samples.project_key(self.project))


class StorageLayoutTests(_TempProjectCase):
    def test_history_file_layout(self):
        key = samples.project_key(self.project)
        target = samples.history_file_for_path(self.project)
        project_directory = Path(samples.canonical_project_path(self.project)).parent
        self.assertEqual(target,
                         project_directory / ".anae" / "history" / key
                         / "project-history.v1.json")
        self.assertEqual(target.relative_to(project_directory).parts,
                         (".anae", "history", key, "project-history.v1.json"))
        self.assertEqual(samples.history_root(self.project),
                         project_directory / ".anae" / "history")
        self.assertEqual(samples.history_directory(self.project), target.parent)

    def test_history_directory_is_beside_the_project_file_not_inside_it(self):
        project_parts = Path(samples.canonical_project_path(self.project)).parts
        history_parts = samples.history_file_for_path(self.project).parts
        self.assertNotEqual(project_parts, history_parts)
        self.assertNotIn(".anae", project_parts)
        self.assertIn(".anae", history_parts)
        # The project file name never appears as a history directory segment.
        self.assertNotIn(self.project.name, history_parts)

    def test_binding_describes_the_saved_project(self):
        binding = samples.binding_for_project_path(str(self.project))
        self.assertEqual(binding["state"], "saved")
        self.assertEqual(binding["key"], samples.project_key(self.project))
        self.assertEqual(binding["canonicalPath"],
                         samples.canonical_project_path(self.project))
        self.assertEqual(binding["historyFile"],
                         str(samples.history_file_for_path(self.project)))
        self.assertEqual(binding["fileName"], self.project.name)

    def test_unsaved_project_has_no_disk_binding(self):
        binding = samples.binding_for_project_path(None)
        self.assertEqual(binding["state"], "unsaved")
        self.assertIsNone(binding["key"])
        self.assertIsNone(binding["historyFile"])
        self.assertIsNone(binding["canonicalPath"])


class PathTraversalTests(unittest.TestCase):
    def test_invalid_keys_are_rejected(self):
        invalid = (
            None,
            123,
            "",
            "ph-0123456789abcde",          # 15 hex
            "ph-0123456789abcdefg",        # 17 hex
            "ph-0123456789ABCDEF",         # uppercase
            "../ph-0123456789abcdef",
            "ph-0123456789abcdef/../../x",
            "ph-0123456789abcdef\\..\\..",
            "ph-0123456789abcdef/other",
            "/ph-0123456789abcdef",
            "..",
            ".",
            ".anae",
            "ph-0000000000000000\x00",
        )
        for key in invalid:
            with self.subTest(key=key):
                self.assertFalse(samples.is_valid_history_key(key))
                with self.assertRaises(ValueError):
                    samples.history_file_for_key(self._root(), key)

    def test_one_segment_key_joins_under_the_history_root(self):
        root = self._root()
        key = samples.project_key(EXAMPLE)
        self.assertTrue(samples.is_valid_history_key(key))
        target = samples.history_file_for_key(root, key)
        self.assertEqual(target, root / key / "project-history.v1.json")
        self.assertEqual(target.relative_to(root).parts,
                         (key, "project-history.v1.json"))

    def test_generated_keys_always_match_the_safe_pattern(self):
        for name in ("a.soundgraph", "b.soundgraph", "legacy.soundgraph.json",
                     "金属.soundgraph", "with space.soundgraph"):
            with self.subTest(name=name):
                key = samples.project_key(EXAMPLE if os.name != "nt"
                                          else "C:\\Projects\\ANAE Demo\\" + name)
                self.assertTrue(samples.is_valid_history_key(key))
                self.assertNotIn("/", key)
                self.assertNotIn("\\", key)

    @staticmethod
    def _root() -> Path:
        return Path(tempfile.gettempdir()) / "anae-history-traversal-root"


class BindingLifecycleTests(_TempProjectCase):
    def test_unsaved_project_history_is_memory_only(self):
        # No path => no key and no disk file. A refresh/restart cannot restore it.
        binding = samples.binding_for_project_path(None)
        self.assertEqual(binding["state"], "unsaved")
        self.assertIsNone(binding["key"])
        self.assertIsNone(binding["canonicalPath"])
        self.assertIsNone(binding["historyFile"])

    def test_first_save_binds_the_in_memory_conversation_to_the_saved_path(self):
        memory_bundle = samples.valid_bundle(EXAMPLE)  # bound to a foreign example path
        saved_path = str(self.project)
        rebound = samples.rebind_bundle(memory_bundle, saved_path, GRAPH,
                                        saved_at="2026-12-13T00:03:00Z")
        self.assertEqual(
            samples.validate_bundle(rebound, project_path=saved_path, graph_id=GRAPH), [])
        self.assertEqual(rebound["project"]["key"], samples.project_key(saved_path))
        self.assertEqual(
            [message["text"] for message in rebound["conversations"][0]["messages"]],
            [message["text"] for message in memory_bundle["conversations"][0]["messages"]],
        )
        target = _write_history(saved_path, rebound)
        self.assertTrue(target.is_file())
        result = samples.read_history_file(
            target, project_path=saved_path, graph_id=GRAPH)
        self.assertEqual(result["state"], "ok")
        self.assertEqual(result["bundle"]["conversations"][0]["id"], "conv-metal-001")

    def test_open_reads_only_the_closed_project_history(self):
        alpha = self.root / "alpha.soundgraph"
        beta = self.root / "beta.soundgraph"
        alpha.write_text("{}", encoding="utf-8")
        beta.write_text("{}", encoding="utf-8")
        alpha_bundle = samples.valid_bundle(str(alpha))
        beta_bundle = samples.rebind_bundle(
            samples.valid_bundle(EXAMPLE), str(beta), "g-beta-002")
        _rename_conversation(beta_bundle, "conv-beta-001")
        self.assertEqual(
            samples.validate_bundle(beta_bundle, project_path=str(beta), graph_id="g-beta-002"),
            [],
        )
        _write_history(alpha, alpha_bundle)
        _write_history(beta, beta_bundle)

        alpha_result = samples.read_history_file(
            samples.history_file_for_path(alpha), project_path=str(alpha), graph_id=GRAPH)
        beta_result = samples.read_history_file(
            samples.history_file_for_path(beta),
            project_path=str(beta), graph_id="g-beta-002")
        self.assertEqual(alpha_result["state"], "ok")
        self.assertEqual(beta_result["state"], "ok")
        self.assertEqual(alpha_result["bundle"]["conversations"][0]["id"], "conv-metal-001")
        self.assertEqual(beta_result["bundle"]["conversations"][0]["id"], "conv-beta-001")
        self.assertNotEqual(alpha_result["bundle"]["project"]["key"],
                            beta_result["bundle"]["project"]["key"])

    def test_copied_project_does_not_follow_the_source_history(self):
        _write_history(str(self.project), samples.valid_bundle(str(self.project)))
        copied = self.root / "metal-copy.soundgraph"
        copied.write_bytes(self.project.read_bytes())
        result = _read_history(copied)
        self.assertEqual(result["state"], "missing")
        self.assertIsNone(result["bundle"])
        source = _read_history(self.project)
        self.assertEqual(source["state"], "ok")

    def test_renamed_project_does_not_follow_the_source_history(self):
        _write_history(str(self.project), samples.valid_bundle(str(self.project)))
        renamed = self.root / "renamed.soundgraph"
        self.project.rename(renamed)
        result = _read_history(renamed)
        self.assertEqual(result["state"], "missing")
        self.assertIsNone(result["bundle"])

    def test_save_as_copies_until_save_and_then_becomes_independent(self):
        source = self.project
        target = self.root / "metal-copy.soundgraph"
        target.write_text("{}", encoding="utf-8")
        source_bundle = samples.valid_bundle(str(source))
        _write_history(source, source_bundle)

        saved_bundle = samples.rebind_bundle(
            source_bundle, str(target), "g-copy-002",
            saved_at="2026-12-13T00:04:00Z")
        self.assertEqual(saved_bundle["conversations"][0]["id"], "conv-metal-001")
        self.assertEqual(saved_bundle["project"]["key"], samples.project_key(str(target)))
        self.assertNotEqual(saved_bundle["project"]["key"], source_bundle["project"]["key"])
        self.assertEqual(
            samples.validate_bundle(saved_bundle, project_path=str(target),
                                    graph_id="g-copy-002"), [])
        _write_history(target, saved_bundle)

        # Later writes on the copy leave the source untouched.
        updated = samples.rebind_bundle(
            saved_bundle, str(target), "g-copy-002",
            saved_at="2026-12-13T00:05:00Z")
        updated["conversations"].append(
            samples.valid_bundle(EXAMPLE)["conversations"][1])
        updated["conversations"][-1]["id"] = "conv-copy-only"
        _write_history(target, updated)

        source_after = _read_history(source)
        target_after = samples.read_history_file(
            samples.history_file_for_path(target),
            project_path=str(target), graph_id="g-copy-002")
        self.assertEqual(source_after["state"], "ok")
        self.assertEqual(len(source_after["bundle"]["conversations"]), 2)
        self.assertEqual(target_after["state"], "ok")
        self.assertEqual(len(target_after["bundle"]["conversations"]), 3)
        self.assertEqual(target_after["bundle"]["conversations"][-1]["id"], "conv-copy-only")

    def test_graph_id_change_makes_the_binding_unconfirmed(self):
        _write_history(str(self.project), samples.valid_bundle(str(self.project)))
        kept = _read_history(self.project, graph_id=GRAPH)
        other_graph = _read_history(self.project, graph_id="g-replaced-999")
        self.assertEqual(kept["state"], "ok")
        self.assertEqual(other_graph["state"], "mismatch")
        self.assertIsNone(other_graph["bundle"])

    def test_foreign_bundle_at_this_key_is_reported_as_mismatch(self):
        other = str(self.root / "other.soundgraph")
        foreign = samples.valid_bundle(other)
        target = _write_history(str(self.project), foreign)
        project_before = self.project.read_bytes()
        result = _read_history(self.project)
        self.assertEqual(result["state"], "mismatch")
        self.assertIsNone(result["bundle"])
        self.assertEqual(target.read_text(encoding="utf-8"),
                         samples.sample_text(foreign))
        self.assertEqual(self.project.read_bytes(), project_before)

    def test_missing_and_corrupt_history_keep_the_project_usable(self):
        project_before = self.project.read_bytes()
        missing = _read_history(self.project)
        self.assertEqual(missing["state"], "missing")
        target = _write_history(str(self.project), samples.valid_bundle(str(self.project)))
        target.write_text("{broken", encoding="utf-8")
        corrupt = _read_history(self.project)
        self.assertEqual(corrupt["state"], "corrupted")
        self.assertEqual(self.project.read_bytes(), project_before)
        self.assertTrue(target.is_file())

    def test_clear_only_removes_the_current_projects_file(self):
        other = self.root / "wood.soundgraph"
        other.write_text("{}", encoding="utf-8")
        _write_history(str(self.project), samples.valid_bundle(str(self.project)))
        _write_history(str(other), samples.rebind_bundle(
            samples.valid_bundle(EXAMPLE), str(other), "g-wood-002"))
        source_history = samples.history_file_for_path(self.project)
        other_history = samples.history_file_for_path(other)
        project_before = self.project.read_bytes()

        # Clearing the current project is exactly "remove this key's file".
        source_history.unlink()
        self.assertFalse(source_history.exists())
        self.assertTrue(other_history.is_file())
        self.assertEqual(_read_history(self.project)["state"], "missing")
        self.assertEqual(
            samples.read_history_file(other_history, project_path=str(other),
                                      graph_id="g-wood-002")["state"], "ok")
        self.assertEqual(self.project.read_bytes(), project_before)
        self.assertFalse(source_history.exists())


if __name__ == "__main__":
    unittest.main()
