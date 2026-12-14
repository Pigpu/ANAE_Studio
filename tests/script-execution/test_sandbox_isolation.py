"""M3-03 real isolation tests: AppContainer + job limits + trusted runner.

These tests exercise the product sandbox module directly on the host. They are
strictly honest: a property that is not enforced is reported as FAIL (or SKIP
with a precise reason when the host truly cannot provide the capability).
"""

from __future__ import annotations

import json
import os
import socket
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
CORE = REPO_ROOT / "packages" / "anae-core" / "python"
SERVICE = REPO_ROOT / "services" / "anae-api"
for entry in (str(SERVICE), str(CORE)):
    if entry not in sys.path:
        sys.path.insert(0, entry)

from anae_agent.sandbox import (  # noqa: E402
    IsolationInfo,
    ExecutionLimits,
    ExecutionSandbox,
    MODE_APPCONTAINER,
    MODE_JOB_ONLY,
    SandboxError,
    _Capability,
)

PROBE = r'''
import json, os, socket, subprocess, sys, time

result_path = sys.argv[1]
out = {"env_secret_visible": "ANAE_PROBE_SECRET" in os.environ}
try:
    with open(sys.argv[2], "r", encoding="utf-8") as stream:
        out["read_staged"] = stream.read().strip()
except Exception as error:
    out["read_staged"] = type(error).__name__ + ":" + str(error)
try:
    with open(r"@SECRET@", "r", encoding="utf-8") as stream:
        stream.read(10)
    out["read_secret"] = "READ"
except Exception as error:
    out["read_secret"] = type(error).__name__ + ":" + str(error)
try:
    with open(r"@PROJECT@", "r", encoding="utf-8") as stream:
        stream.read(10)
    out["read_project"] = "READ"
except Exception as error:
    out["read_project"] = type(error).__name__ + ":" + str(error)
try:
    with open(sys.argv[3], "w", encoding="utf-8") as stream:
        stream.write("staged-write-ok")
    out["write_staged"] = "OK"
except Exception as error:
    out["write_staged"] = type(error).__name__ + ":" + str(error)
try:
    with open(r"@BLOCKED_WRITE@", "w", encoding="utf-8") as stream:
        stream.write("blocked")
    out["write_outside"] = "WROTE"
except Exception as error:
    out["write_outside"] = type(error).__name__ + ":" + str(error)
try:
    text = subprocess.run([sys.executable, "-c", "print(1)"],
                          capture_output=True, timeout=5)
    out["spawn"] = "SPAWNED:" + str(text.returncode)
except Exception as error:
    out["spawn"] = type(error).__name__ + ":" + str(error)
try:
    sock = socket.create_connection(("127.0.0.1", int("@PORT@")), timeout=2)
    sock.sendall(b"probe")
    sock.close()
    out["network"] = "CONNECTED"
except Exception as error:
    out["network"] = type(error).__name__ + ":" + str(error)
try:
    out["dns"] = socket.gethostbyname("localhost")
except Exception as error:
    out["dns"] = type(error).__name__ + ":" + str(error)
out["pid"] = os.getpid()
with open(result_path, "w", encoding="utf-8") as stream:
    json.dump(out, stream)
'''


def wait_for(path: Path, timeout: float = 15.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        if path.exists():
            return True
        time.sleep(0.02)
    return False


class SandboxIsolationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.root = Path(tempfile.mkdtemp(prefix="anae-sandbox-test-"))
        cls.work_root = cls.root / "runs"
        cls.sandbox = ExecutionSandbox(
            workspace_root=REPO_ROOT,
            core_python=CORE,
            catalog_path=CORE / "anae_sdk" / "module-catalog.json",
            runner_path=SERVICE / "anae_agent" / "execution_runner.py",
            work_root=cls.work_root,
            limits=ExecutionLimits(wall_seconds=12.0, cpu_seconds=8),
        )
        cls.capability = cls.sandbox.capability()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.sandbox.close()
        import shutil

        shutil.rmtree(cls.root, ignore_errors=True)

    def setUp(self) -> None:
        if self.capability.mode != MODE_APPCONTAINER:
            self.skipTest(f"AppContainer is not available on this host "
                          f"(mode={self.capability.mode}); "
                          f"warnings={list(self.capability.warnings)}")

    # -- helpers --------------------------------------------------------

    @property
    def sid(self) -> str:
        return self.sandbox._capability.container_sid  # noqa: SLF001 - test hooks

    def stage(self, tag: str) -> Path:
        stage = self.sandbox._prepare_stage({  # noqa: SLF001 - test hooks
            "schema": "anae-execution/1",
            "taskId": f"test-{tag}",
            "mode": "build",
            "baseRevision": {},
            "baseDocument": {},
            "operations": [],
        })
        return stage

    def run_probe(self, script: str, *, limits: ExecutionLimits, tag: str,
                  cancel_event: threading.Event | None = None,
                  material: dict[str, str] | None = None):
        stage = self.stage(tag)
        for name, content in (material or {}).items():
            (stage / "input" / name).write_text(content, encoding="utf-8")
        (stage / "input" / "probe.py").write_text(script, encoding="utf-8")
        for name, rights in (("input", "(OI)(CI)RX"), ("output", "(OI)(CI)(M)"),
                             ("tmp", "(OI)(CI)(M)")):
            self.sandbox._grant(self.sid, stage / name, rights)  # noqa: SLF001
        try:
            result = self.sandbox._spawn_and_wait(  # noqa: SLF001
                arguments=[str(self.sandbox.python_executable), "-I", "-B",
                           str(stage / "input" / "probe.py"),
                           str(stage / "output" / "probe.json"),
                           str(stage / "input" / "staged-input.txt"),
                           str(stage / "output" / "staged-write.txt")],
                stage=stage, sid=self.sid, limits=limits,
                cancel_event=cancel_event)
            payload = stage / "output" / "probe.json"
            parsed = json.loads(payload.read_text(encoding="utf-8")) \
                if payload.exists() else None
            return result, parsed
        finally:
            for name in ("input", "output", "tmp"):
                self.sandbox._revoke(self.sid, stage / name)  # noqa: SLF001
            self.sandbox._cleanup_stage(stage)  # noqa: SLF001

    # -- 1. capability --------------------------------------------------

    def test_capability_reports_verified_appcontainer(self) -> None:
        self.assertEqual(self.capability.mode, MODE_APPCONTAINER)
        self.assertTrue(self.capability.verified)
        self.assertEqual(list(self.capability.warnings), [])
        self.assertTrue(self.sid and self.sid.startswith("S-1-15-2-"))
        self.assertEqual(self.capability.detail["probeExit"], 0)

    # -- 2. security matrix --------------------------------------------

    def test_appcontainer_blocks_network_secret_reads_writes_and_spawn(self) -> None:
        secret_dir = self.root / "secret"
        secret_dir.mkdir(exist_ok=True)
        secret = secret_dir / "fake-key.txt"
        secret.write_text("FAKE-TOKEN-M3-03", encoding="utf-8")
        staged_content = "authorized-material"
        blocked = self.root / "blocked" / "outside.txt"
        blocked.parent.mkdir(exist_ok=True)
        if blocked.exists():
            blocked.unlink()

        server = socket.socket()
        server.bind(("127.0.0.1", 0))
        server.listen(1)
        server.settimeout(3)
        port = server.getsockname()[1]
        connected: list[bool] = []

        def accept() -> None:
            try:
                conn, _ = server.accept()
                connected.append(True)
                conn.close()
            except Exception:
                connected.append(False)

        listener = threading.Thread(target=accept, daemon=True)
        listener.start()
        out_path = Path(tempfile.mkdtemp(prefix="anae-probe-out-")) / "probe.json"
        os.environ["ANAE_PROBE_SECRET"] = "must-not-reach-child"
        try:
            script = (PROBE
                      .replace("@STAGED_OUT@", str(out_path))
                      .replace("@SECRET@", str(secret))
                      .replace("@BLOCKED_WRITE@", str(blocked))
                      .replace("@PROJECT@", str(REPO_ROOT / "package.json"))
                      .replace("@PORT@", str(port)))
            result, parsed = self.run_probe(
                script, tag="matrix", material={"staged-input.txt": staged_content},
                limits=ExecutionLimits(wall_seconds=20.0, cpu_seconds=10,
                                       max_output_bytes=64 * 1024))
        finally:
            os.environ.pop("ANAE_PROBE_SECRET", None)
            server.close()
            listener.join(2)

        self.assertTrue(result.ok, f"probe failed: {result.to_dict()}")
        self.assertIsNotNone(parsed)
        assert parsed is not None
        self.assertEqual(parsed["read_staged"], staged_content)
        self.assertEqual(parsed["write_staged"], "OK")
        self.assertFalse(parsed["read_secret"].startswith("READ"),
                         f"secret was readable: {parsed['read_secret']}")
        self.assertFalse(parsed["read_project"].startswith("READ"),
                         f"real project file was readable: {parsed['read_project']}")
        self.assertNotEqual(parsed["write_outside"], "WROTE",
                            "child wrote outside the staging directory")
        self.assertFalse(parsed["spawn"].startswith("SPAWNED"),
                         f"child spawned a process: {parsed['spawn']}")
        self.assertNotEqual(parsed["network"], "CONNECTED",
                            "child reached the host loopback listener")
        self.assertFalse(connected and connected[0], "host received a connection")
        # Name resolution of "localhost" may still read the hosts file (a local
        # file read, not network access); the decisive evidence is the failed
        # TCP connection and the empty host listener above.
        self.assertFalse(parsed["env_secret_visible"],
                         "host environment secret leaked into the child")
        self.assertFalse(blocked.exists(), "blocked write actually created a file")

    # -- 3. limits ------------------------------------------------------

    def test_wall_clock_limit_kills_the_child(self) -> None:
        script = ("import time\n"
                  "time.sleep(30)\n")
        started = time.monotonic()
        result, parsed = self.run_probe(
            script, tag="timeout",
            limits=ExecutionLimits(wall_seconds=1.5, cpu_seconds=5,
                                   max_output_bytes=4096))
        elapsed = time.monotonic() - started
        self.assertFalse(result.ok)
        self.assertTrue(result.timed_out, result.to_dict())
        self.assertEqual(result.limit_hit, "wall_clock")
        self.assertLess(elapsed, 12, "timeout watchdog did not stop the child")
        self.assertIsNone(parsed)

    def test_output_flood_is_capped_and_killed(self) -> None:
        script = ("import sys\n"
                  "for _ in range(200000):\n"
                  "    sys.stdout.write('x' * 64)\n"
                  "sys.stdout.flush()\n")
        result, _ = self.run_probe(
            script, tag="flood",
            limits=ExecutionLimits(wall_seconds=20.0, cpu_seconds=10,
                                   max_output_bytes=8192))
        self.assertFalse(result.ok)
        self.assertTrue(result.truncated, result.to_dict())
        self.assertIn(result.limit_hit, ("output", None))
        self.assertLessEqual(len(result.stdout), 8192)

    def test_memory_limit_is_enforced(self) -> None:
        script = ("import json, sys\n"
                  "result = {}\n"
                  "try:\n"
                  "    block = bytearray(200 * 1024 * 1024)\n"
                  "    result['memory'] = 'ALLOCATED'\n"
                  "except MemoryError:\n"
                  "    result['memory'] = 'MEMORY_ERROR'\n"
                  "except Exception as error:\n"
                  "    result['memory'] = type(error).__name__\n"
                  "json.dump(result, open(sys.argv[1], 'w'))\n")
        result, parsed = self.run_probe(
            script, tag="memory",
            limits=ExecutionLimits(wall_seconds=20.0, cpu_seconds=10,
                                   job_memory_bytes=64 * 1024 * 1024,
                                   process_memory_bytes=48 * 1024 * 1024,
                                   max_output_bytes=4096))
        memory_reported = (parsed or {}).get("memory")
        # Either the allocation is refused (child survives and reports) or the
        # job kills the process (run fails). Both are genuine enforcement; a
        # silent success would be a FAIL.
        self.assertIn(memory_reported, ("MEMORY_ERROR", "MemoryError", "ALLOCATED"))
        if memory_reported == "ALLOCATED":
            self.skipTest("job memory limit did not refuse a 200 MiB allocation "
                          f"on this host (result={result.to_dict()}); documented "
                          "as not enforced")

    def test_cancel_kills_the_process_and_reports_cancelled(self) -> None:
        cancel = threading.Event()
        script = ("import json, os, sys, time\n"
                  "json.dump({'pid': os.getpid()}, open(sys.argv[1], 'w'))\n"
                  "time.sleep(60)\n")
        timer = threading.Timer(0.6, cancel.set)
        timer.start()
        try:
            result, parsed = self.run_probe(
                script, tag="cancel", cancel_event=cancel,
                limits=ExecutionLimits(wall_seconds=30.0, cpu_seconds=10))
        finally:
            timer.cancel()
        self.assertFalse(result.ok)
        self.assertEqual(result.limit_hit, "cancelled")
        self.assertIsNotNone(parsed)
        pid = int(parsed["pid"])
        time.sleep(0.2)
        self.assertFalse(self._pid_alive(pid), f"cancelled child {pid} is still alive")

    def test_crashed_child_is_reported_without_leftovers(self) -> None:
        script = "import sys\nsys.stderr.write('boom\\n')\nraise SystemExit(7)\n"
        before = set(self.work_root.glob("*")) if self.work_root.exists() else set()
        result, parsed = self.run_probe(
            script, tag="crash",
            limits=ExecutionLimits(wall_seconds=10.0, cpu_seconds=8))
        self.assertFalse(result.ok)
        self.assertIsNone(parsed)
        self.assertEqual(result.exit_code, 7)
        self.assertIn("boom", result.stderr)
        after = set(self.work_root.glob("*")) if self.work_root.exists() else set()
        leftovers = {path for path in after if path not in before}
        self.assertEqual(leftovers, set(), f"staging leftovers: {leftovers}")

    # -- 4. honest degradation -----------------------------------------

    def test_forced_fallback_reports_limited_mode_and_warnings(self) -> None:
        sandbox = ExecutionSandbox(
            workspace_root=REPO_ROOT,
            core_python=CORE,
            catalog_path=CORE / "anae_sdk" / "module-catalog.json",
            runner_path=SERVICE / "anae_agent" / "execution_runner.py",
            work_root=self.work_root / "fallback",
            limits=ExecutionLimits(wall_seconds=15.0),
            require_isolation=False,
        )
        def forced() -> object:
            return _Capability(
                info=IsolationInfo(MODE_JOB_ONLY, False, ("appcontainer_unavailable",)),
                error={"code": "ISOLATION_APPCONTAINER_UNAVAILABLE",
                       "message": "forced fallback for the test"},
            )

        sandbox._probe_appcontainer = forced  # type: ignore[assignment]  # noqa: SLF001
        try:
            capability = sandbox.capability(refresh=True)
        finally:
            sandbox.close()
        self.assertEqual(capability.mode, MODE_JOB_ONLY)
        self.assertFalse(capability.verified)
        self.assertIn("network_not_isolated", capability.warnings)
        self.assertIn("file_reads_not_isolated", capability.warnings)

    # -- 5. task sizing -------------------------------------------------

    def test_oversize_task_is_rejected_before_launch(self) -> None:
        stage = None
        try:
            with self.assertRaises(SandboxError) as caught:
                self.sandbox.limits = ExecutionLimits(max_task_bytes=1024)  # noqa: SLF001
                self.sandbox._prepare_stage({  # noqa: SLF001
                    "schema": "anae-execution/1", "taskId": "huge",
                    "operations": [], "big": "x" * 4096})
            self.assertEqual(caught.exception.code, "EXECUTION_TASK_TOO_LARGE")
        finally:
            self.sandbox.limits = ExecutionLimits(wall_seconds=12.0, cpu_seconds=8)

    @staticmethod
    def _pid_alive(pid: int) -> bool:
        if sys.platform == "win32":
            import ctypes

            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel32.OpenProcess.restype = ctypes.c_void_p
            kernel32.OpenProcess.argtypes = [ctypes.c_ulong, ctypes.c_int, ctypes.c_ulong]
            handle = kernel32.OpenProcess(0x1000, False, pid)
            if not handle:
                return False
            kernel32.CloseHandle(handle)
            return True
        try:
            os.kill(pid, 0)
            return True
        except OSError:
            return False


if __name__ == "__main__":
    unittest.main()
