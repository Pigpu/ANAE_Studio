"""I-011: no appliable draft without a verified AppContainer.

The weak ``job_limited`` mode is test-only: it can still run the trusted runner
(for resource-limit probes) but ``ExecutionService.run_build`` never yields a
draft from it. Production defaults cannot be weakened by environment variables.
"""

from __future__ import annotations

import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
CORE = REPO_ROOT / "packages" / "anae-core" / "python"
SERVICE = REPO_ROOT / "services" / "anae-api"
for entry in (str(SERVICE), str(CORE)):
    if entry not in sys.path:
        sys.path.insert(0, entry)

from anae_agent.execution import ExecutionService  # noqa: E402
from anae_agent.sandbox import (  # noqa: E402
    MODE_APPCONTAINER,
    MODE_JOB_ONLY,
    MODE_UNAVAILABLE,
    ExecutionLimits,
    ExecutionSandbox,
    IsolationInfo,
    _Capability,
)
from anae_sdk import create_sdk  # noqa: E402
from anae_sdk.module_catalog import load_module_catalog  # noqa: E402

OPERATIONS = [
    {"type": "node.add", "node": {
        "id": "metal-1", "moduleId": "anae.modal-resonator", "moduleVersion": "0.1.0",
        "layerId": "main", "parameters": {"frequency": 1800, "decay": 0.4}}},
    {"type": "output.set", "output": {"nodeId": "metal-1", "portId": "audioOut"}},
]


class IsolationRequiredTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.catalog_path = CORE / "anae_sdk" / "module-catalog.json"
        cls.catalog = load_module_catalog(cls.catalog_path)
        cls.sdk = create_sdk(cls.catalog, allow_node_lock=True, allow_layer_lock=True)
        created = cls.sdk.create_project("isolation-policy", seed=5)
        cls.project = created["value"]
        cls.document = cls.project.read_document()
        cls.revision = cls.project.revision()

    def make_service(self, *, require_isolation: bool = True,
                     work_root: Path | None = None) -> ExecutionService:
        root = work_root or Path(tempfile.mkdtemp(prefix="anae-iso-policy-"))
        service = ExecutionService(
            workspace_root=REPO_ROOT,
            core_python=CORE,
            catalog_path=self.catalog_path,
            runner_path=SERVICE / "anae_agent" / "execution_runner.py",
            catalog=self.catalog,
            sdk=self.sdk,
            work_root=root,
            limits=ExecutionLimits(wall_seconds=5.0),
            require_isolation=require_isolation,
        )
        service.sandbox._probe_appcontainer = lambda: _Capability(  # noqa: SLF001
            IsolationInfo(MODE_JOB_ONLY, False, ("appcontainer_unavailable",)),
            error={"code": "ISOLATION_APPCONTAINER_UNAVAILABLE",
                   "message": "AppContainer unavailable in this test."})
        return service

    def run_build(self, service: ExecutionService):
        return service.run_build(base_document=self.document,
                                 base_revision=self.revision,
                                 operations=OPERATIONS)

    # -- default policy -------------------------------------------------

    def test_default_service_refuses_without_verified_isolation(self) -> None:
        service = self.make_service()
        try:
            outcome = self.run_build(service)
        finally:
            service.close()
        self.assertFalse(outcome.ok)
        self.assertEqual(outcome.status, "failed")
        self.assertEqual(outcome.mode, MODE_UNAVAILABLE)
        self.assertEqual(outcome.stop_reason, "isolation_unavailable")
        self.assertFalse(outcome.isolation.get("verified"))
        self.assertEqual(outcome.diagnostics[0]["code"],
                         "ISOLATION_APPCONTAINER_UNAVAILABLE")
        self.assertFalse(outcome.diagnostics[0]["repairable"],
                         "a permission/isolation failure must not trigger auto-repair")
        self.assertIsNone(outcome.graph)
        self.assertIsNone(outcome.code)
        self.assertFalse(outcome.host_verified)

    def test_environment_variable_cannot_weaken_the_default(self) -> None:
        previous = os.environ.get("ANAE_EXECUTION_REQUIRE_ISOLATION")
        os.environ["ANAE_EXECUTION_REQUIRE_ISOLATION"] = "0"
        try:
            service = self.make_service()
            try:
                outcome = self.run_build(service)
            finally:
                service.close()
        finally:
            if previous is None:
                os.environ.pop("ANAE_EXECUTION_REQUIRE_ISOLATION", None)
            else:
                os.environ["ANAE_EXECUTION_REQUIRE_ISOLATION"] = previous
        self.assertFalse(outcome.ok,
                         "an env flag must not turn a missing isolation into a draft")
        self.assertEqual(outcome.stop_reason, "isolation_unavailable")

    def test_forced_unavailable_hook_affects_the_capability(self) -> None:
        previous = os.environ.get("ANAE_EXECUTION_TEST_FORCE_UNAVAILABLE")
        os.environ["ANAE_EXECUTION_TEST_FORCE_UNAVAILABLE"] = "1"
        try:
            sandbox = ExecutionSandbox(
                workspace_root=REPO_ROOT,
                core_python=CORE,
                catalog_path=self.catalog_path,
                runner_path=SERVICE / "anae_agent" / "execution_runner.py",
                work_root=Path(tempfile.mkdtemp(prefix="anae-iso-hook-")),
                limits=ExecutionLimits(wall_seconds=5.0),
            )
            try:
                capability = sandbox.capability()
            finally:
                sandbox.close()
        finally:
            if previous is None:
                os.environ.pop("ANAE_EXECUTION_TEST_FORCE_UNAVAILABLE", None)
            else:
                os.environ["ANAE_EXECUTION_TEST_FORCE_UNAVAILABLE"] = previous
        self.assertEqual(capability.mode, MODE_UNAVAILABLE)
        self.assertFalse(capability.verified)

    # -- explicit test-only weak mode -----------------------------------

    def test_explicit_job_limited_service_still_refuses_appliable_drafts(self) -> None:
        service = self.make_service(require_isolation=False)
        try:
            capability = service.capability()
            self.assertEqual(capability.mode, MODE_JOB_ONLY)
            self.assertFalse(capability.verified)
            outcome = self.run_build(service)
        finally:
            service.close()
        self.assertFalse(outcome.ok)
        self.assertEqual(outcome.stop_reason, "isolation_unavailable")
        self.assertEqual(outcome.diagnostics[0]["code"],
                         "EXECUTION_ISOLATION_UNVERIFIED")
        self.assertIsNone(outcome.graph,
                          "unverified execution must never yield an appliable draft")

    def test_job_limited_mode_can_still_run_a_trusted_probe(self) -> None:
        work_root = Path(tempfile.mkdtemp(prefix="anae-iso-job-"))
        sandbox = ExecutionSandbox(
            workspace_root=REPO_ROOT,
            core_python=CORE,
            catalog_path=self.catalog_path,
            runner_path=SERVICE / "anae_agent" / "execution_runner.py",
            work_root=work_root,
            limits=ExecutionLimits(wall_seconds=8.0, cpu_seconds=5),
            require_isolation=False,
        )
        sandbox._probe_appcontainer = lambda: _Capability(  # noqa: SLF001
            IsolationInfo(MODE_JOB_ONLY, False, ("appcontainer_unavailable",)),
            error={"code": "ISOLATION_APPCONTAINER_UNAVAILABLE", "message": "forced"})
        try:
            capability = sandbox.capability()
            self.assertEqual(capability.mode, MODE_JOB_ONLY)
            stage = sandbox._prepare_stage({  # noqa: SLF001 - test hook
                "schema": "anae-execution/1", "taskId": "job-probe",
                "mode": "build", "baseRevision": {}, "baseDocument": {},
                "operations": []})
            try:
                result = sandbox._spawn_and_wait(  # noqa: SLF001 - test hook
                    arguments=[str(sandbox.python_executable), "-I", "-B", "-c",
                               "print('job-limited-ok')"],
                    stage=stage, sid=None,
                    limits=ExecutionLimits(wall_seconds=8.0, cpu_seconds=5),
                    cancel_event=None)
            finally:
                sandbox._cleanup_stage(stage)  # noqa: SLF001
            self.assertTrue(result.ok, result.to_dict())
            self.assertIn("job-limited-ok", result.stdout)
            self.assertEqual(result.mode, MODE_JOB_ONLY)
        finally:
            sandbox.close()
            shutil.rmtree(work_root, ignore_errors=True)

    def test_appcontainer_available_keeps_the_normal_path(self) -> None:
        # This host has a working AppContainer; the real (unmocked) service must
        # still be able to report the verified capability. A draft build itself is
        # covered by tests/project-history/test_script_execution_api.py.
        sandbox = ExecutionSandbox(
            workspace_root=REPO_ROOT,
            core_python=CORE,
            catalog_path=self.catalog_path,
            runner_path=SERVICE / "anae_agent" / "execution_runner.py",
            work_root=Path(tempfile.mkdtemp(prefix="anae-iso-real-")),
            limits=ExecutionLimits(wall_seconds=8.0),
        )
        try:
            capability = sandbox.capability()
        finally:
            sandbox.close()
        self.assertEqual(capability.mode, MODE_APPCONTAINER)
        self.assertTrue(capability.verified)


if __name__ == "__main__":
    unittest.main()
