"""Packaging checks for the `anae`/`anae_sdk`/`anae_core` wheel (M2.5-15)."""

from __future__ import annotations

import json
import tomllib
import unittest
from pathlib import Path

import support

import anae

PACKAGE_DIR = support.REPO_ROOT / "packages" / "anae-core" / "python"
PYPROJECT = PACKAGE_DIR / "pyproject.toml"


class PackagingTests(unittest.TestCase):
    def test_pyproject_version_matches_runtime(self):
        data = tomllib.loads(PYPROJECT.read_text(encoding="utf-8"))
        project = data["project"]
        self.assertEqual(project["name"], "anae-sdk")
        self.assertEqual(project["version"], anae.__version__)
        self.assertEqual(project["requires-python"], ">=3.10")
        self.assertEqual(project["dependencies"], [])

    def test_packages_and_catalog_are_declared(self):
        data = tomllib.loads(PYPROJECT.read_text(encoding="utf-8"))
        tool = data["tool"]["setuptools"]
        self.assertEqual(tool["packages"], ["anae", "anae_sdk", "anae_core"])
        self.assertTrue(tool["include-package-data"])
        self.assertEqual(tool["package-data"]["anae_sdk"], ["module-catalog.json"])
        catalog = PACKAGE_DIR / "anae_sdk" / "module-catalog.json"
        self.assertTrue(catalog.exists())
        definitions = json.loads(catalog.read_text(encoding="utf-8"))
        self.assertEqual(len(definitions), 28)

    def test_public_modules_import_from_the_package_tree(self):
        self.assertTrue((PACKAGE_DIR / "anae" / "editor.py").exists())
        self.assertTrue((PACKAGE_DIR / "anae_sdk" / "module_catalog.py").exists())
        self.assertTrue((PACKAGE_DIR / "anae_core" / "core.py").exists())
        self.assertEqual(len(anae.default_catalog()), 28)


if __name__ == "__main__":
    unittest.main()
