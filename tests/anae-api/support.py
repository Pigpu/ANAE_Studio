"""Shared support for the M2.5-08 HTTP API regression suite.

The suite proves the FastAPI service (``services/anae-api/app.py``) is a faithful
HTTP layer over the formal Python SDK (``anae_sdk``): it boots the *real* service
with uvicorn on a free loopback port, uses only the Python standard library for
HTTP, and compares audio/revision/event readings with the SDK where the contract
requires identity.

Environment
-----------
The service process is started from the migration worktree root with::

    PYTHONPATH=".migration-local/python;packages/anae-core/python"
    ANAE_SESSIONS_DIR=<temporary directory>
    (ANAE_API_UI_DIR removed)

FastAPI/uvicorn live only in ``.migration-local/python``; ``httpx``/``TestClient``
are intentionally not used, so the acceptance command is run from the worktree
root as::

    python -B -m unittest discover -s tests/anae-api -v

One uvicorn subprocess is shared by the whole run (started lazily by the first
``ApiTestCase.setUpClass``, stopped by ``atexit``). Its stdout+stderr are captured
to a log file that is printed when a test fails, so service-side errors are
visible in the acceptance output.

The two accepted HTTP fixtures live under ``tests/fixtures/anae-api/`` and are
copied into the temporary sessions directory at server start so relative-path
project IO can be exercised through the service's configured sessions root.
"""

from __future__ import annotations

import atexit
import hashlib
import io
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
import wave
from array import array
from pathlib import Path
from typing import Any, Mapping, Optional, Sequence

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[1]
LOCAL_PYTHON = REPO_ROOT / ".migration-local" / "python"
CORE_PYTHON = REPO_ROOT / "packages" / "anae-core" / "python"
SERVICE_DIR = REPO_ROOT / "services" / "anae-api"

# The acceptance environment puts both directories on PYTHONPATH; adding them to
# this process as well makes the suite runnable with the same import recipe and
# lets us host the SDK comparison render in-process.
for _path in (LOCAL_PYTHON, CORE_PYTHON):
    if str(_path) not in sys.path:
        sys.path.insert(0, str(_path))

from anae_sdk import create_sdk  # noqa: E402
from anae_sdk.module_catalog import load_module_catalog  # noqa: E402

BASE_PATH = "/api/anae/v1"

NATIVE_DLL = REPO_ROOT / "work" / "m2-5-native-engine" / "build" / "anae-native.dll"
BUILD_JSON = REPO_ROOT / "work" / "m2-5-native-engine" / "build" / "build.json"
PRODUCTION_CATALOG = CORE_PYTHON / "anae_sdk" / "module-catalog.json"
SCHEMA_PATH = REPO_ROOT / "docs" / "contracts" / "anae-0.2.0.schema.json"
FIXTURES_DIR = REPO_ROOT / "tests" / "fixtures" / "anae-api"
PLAIN_FIXTURE = "plain.soundgraph.json"
COMBINED_FIXTURE = "combined.soundgraph.json"
CATALOG_EXPORT_SCRIPT = REPO_ROOT / "scripts" / "export-module-catalog.mts"

#: Accepted production catalog size (``docs/contracts/anae-http-api.md``).
MODULE_COUNT = 28
#: Graph revision of the accepted plain fixture / HTTP-built reference project.
PLAIN_REVISION = 2
#: Graph revision stored in the accepted combined fixture.
COMBINED_REVISION = 10
#: Known plain WAV digest (M2.5-08 dossier): sine 220 Hz x gain 0.5,
#: 0.25 s, 48 kHz mono, PCM16.
PLAIN_WAV_SHA256 = "41a85ff228ba411d15223de8274243ce2b12d3d6146f4d8c7fdb1162d5408fd0"
#: Combined fixture render digest: 0.5 s, 48 kHz stereo, PCM16. It is the same
#: byte stream the SDK produces directly (asserted by test_combined_project).
COMBINED_WAV_SHA256 = "d93f31ad713761c52f8f894879c325a505805bf64f5a0d2d0bbd9ae49c8bf514"

#: HTTP status mapping of the frozen contract error codes
#: (``docs/contracts/anae-http-api.md`` and ``app.STATUS``).
STATUS = {
    "NOT_FOUND": 404,
    "REVISION_CONFLICT": 409,
    "LOCKED_SCOPE": 423,
    "UNSUPPORTED_CAPABILITY": 422,
    "INVALID_SCHEMA": 422,
    "INVALID_GRAPH": 422,
    "UNKNOWN_MODULE": 422,
    "CANCELLED": 408,
    "INTERNAL": 500,
}

_SCHEMA = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))

try:  # jsonschema is the documented acceptance dependency of the error check.
    from jsonschema import Draft202012Validator

    ERROR_VALIDATOR = Draft202012Validator({
        "$ref": "#/$defs/Error",
        "$defs": _SCHEMA["$defs"],
    })
except ModuleNotFoundError:  # pragma: no cover - the workspace ships jsonschema
    Draft202012Validator = None  # type: ignore[assignment]
    ERROR_VALIDATOR = None  # type: ignore[assignment]


# ---------------------------------------------------------------------------
# Small pure helpers
# ---------------------------------------------------------------------------


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def file_sha256(path: Path) -> str:
    return sha256_bytes(Path(path).read_bytes())


def build_artifact(name: str = "anae-native.dll") -> dict:
    """One artifact entry from the current ``build/build.json`` (or ``{}``)."""

    if not BUILD_JSON.is_file():
        return {}
    try:
        payload = json.loads(BUILD_JSON.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError):
        return {}
    for artifact in payload.get("artifacts", []):
        if artifact.get("name") == name:
            return artifact
    return {}


def production_catalog() -> list:
    return json.loads(PRODUCTION_CATALOG.read_text(encoding="utf-8"))


def fixture_document(name: str) -> dict:
    return json.loads((FIXTURES_DIR / name).read_text(encoding="utf-8"))


def wav_header(data: bytes) -> dict:
    """Read the canonical PCM16 RIFF header fields of an in-memory WAV."""

    if len(data) < 44 or data[0:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise AssertionError("response bytes are not a RIFF/WAVE file")
    audio_format, channels, sample_rate = struct_unpack("<HHI", data[20:28])
    bits = struct_unpack("<H", data[34:36])[0]
    data_bytes = struct_unpack("<I", data[40:44])[0]
    return {
        "audioFormat": audio_format,
        "channels": channels,
        "sampleRate": sample_rate,
        "bits": bits,
        "dataBytes": data_bytes,
        "bytes": len(data),
        "frames": data_bytes // (channels * 2),
    }


def struct_unpack(fmt: str, payload: bytes) -> tuple:
    import struct

    return struct.unpack(fmt, payload)


def pcm16_samples(data: bytes) -> tuple[int, int, int, array]:
    """``(sample_rate, channels, frames, array('h'))`` for a PCM16 WAV."""

    with wave.open(io.BytesIO(data), "rb") as source:
        return (source.getframerate(), source.getnchannels(),
                source.getnframes(),
                array("h", source.readframes(source.getnframes())))


def assert_no_store(test: unittest.TestCase, response: "ApiResponse") -> None:
    test.assertEqual(response.headers.get("cache-control"), "no-store",
                     "the contract requires Cache-Control: no-store on every response")


def assert_headers(test: unittest.TestCase, response: "ApiResponse", *,
                   revision: Optional[Mapping[str, Any]] = None,
                   wav_sha256: Optional[str] = None,
                   frames: Optional[int] = None,
                   require_no_store: bool = True) -> dict:
    """Assert the ``X-ANAE-*`` headers of a project response."""

    headers = response.headers
    if require_no_store:
        test.assertIn("cache-control", headers, "every HTTP response carries Cache-Control")
    if revision is not None:
        test.assertEqual(headers.get("x-anae-graph-revision"),
                         str(revision.get("graphRevision")),
                         "X-ANAE-Graph-Revision must match the JSON revision")
        test.assertEqual(headers.get("x-anae-definition-revision"),
                         str(revision.get("definitionRevision")),
                         "X-ANAE-Definition-Revision must match the JSON revision")
        test.assertEqual(headers.get("x-anae-graph-id"), str(revision.get("graphId")),
                         "X-ANAE-Graph-Id must match the JSON revision")
    if wav_sha256 is not None:
        test.assertEqual(headers.get("x-anae-wav-sha256"), wav_sha256,
                         "X-ANAE-Wav-Sha256 must match the WAV body digest")
    if frames is not None:
        test.assertEqual(headers.get("x-anae-frames"), str(frames),
                         "X-ANAE-Frames must match the render frame count")
    return headers


def assert_ok(test: unittest.TestCase, response: "ApiResponse",
              expected_status: int = 200, context: str = "") -> Any:
    label = f"{context}: " if context else ""
    test.assertEqual(response.status_code, expected_status,
                     f"{label}expected HTTP {expected_status}, got {response.status_code} "
                     f"({response.text[:800]})")
    body = response.json
    test.assertIsInstance(body, dict, f"{label}expected a JSON object body")
    test.assertIs(body.get("ok"), True,
                  f"{label}expected {{'ok': true}}, got {body!r}")
    test.assertEqual(set(body.keys()), {"ok", "value"},
                     f"{label}a success envelope carries exactly ok and value")
    return body["value"]


def assert_wav(test: unittest.TestCase, response: "ApiResponse",
               context: str = "") -> dict:
    """Assert an ``audio/wav`` response and return its PCM16 RIFF header fields."""

    label = f"{context}: " if context else ""
    test.assertEqual(response.status_code, 200,
                     f"{label}expected HTTP 200, got {response.status_code}: "
                     f"{response.text[:400]}")
    test.assertEqual(response.content_type, "audio/wav",
                     f"{label}expected an audio/wav response")
    return wav_header(response.body)


def assert_error(test: unittest.TestCase, response: "ApiResponse",
                 expected_codes: Sequence[str] | str,
                 context: str = "") -> dict:
    """Assert a strict public error object, its HTTP mapping and its Schema."""

    label = f"{context}: " if context else ""
    body = response.json
    test.assertIsInstance(body, dict, f"{label}expected a JSON object error body")
    test.assertIs(body.get("ok"), False, f"{label}expected {{'ok': false}}, got {body!r}")
    test.assertEqual(set(body.keys()), {"ok", "error"},
                     f"{label}an error envelope carries exactly ok and error")
    error = body["error"]
    test.assertIsInstance(error, dict, f"{label}error must be an object")
    code = error.get("code")
    codes = [expected_codes] if isinstance(expected_codes, str) else list(expected_codes)
    test.assertIn(code, codes, f"{label}expected one of {codes}, got {code}: "
                               f"{error.get('message')}")
    test.assertIn(code, STATUS, f"{label}{code!r} is not a frozen contract error code")
    test.assertEqual(response.status_code, STATUS[code],
                     f"{label}error {code} must map to HTTP {STATUS[code]}")
    test.assertIsInstance(error.get("message"), str, f"{label}error.message must be text")
    test.assertTrue(error["message"].strip(), f"{label}an error needs a diagnostic message")
    test.assertTrue(set(error.keys()) <= {"code", "message", "path"},
                    f"{label}unexpected error fields: {error!r}")
    if "path" in error:
        test.assertIsInstance(error["path"], str)
        test.assertTrue(error["path"] == "" or error["path"].startswith("/"),
                        f"{label}error path must be a JSON Pointer: {error['path']!r}")
    assert_no_store(test, response)
    test.assertIn("application/json", response.headers.get("content-type", ""),
                  f"{label}error responses are JSON")
    if ERROR_VALIDATOR is None:  # pragma: no cover - jsonschema ships in the env
        test.skipTest("jsonschema is required to validate #/$defs/Error")
    problems = sorted(ERROR_VALIDATOR.iter_errors(error), key=lambda item: list(item.path))
    test.assertEqual([problem.message for problem in problems], [],
                     f"{label}the error does not validate against #/$defs/Error: {error!r}")
    return error


# ---------------------------------------------------------------------------
# HTTP client (standard library only)
# ---------------------------------------------------------------------------


class ApiResponse:
    """One HTTP response: status, lower-cased headers and raw body bytes."""

    def __init__(self, status_code: int, headers: Mapping[str, str], body: bytes) -> None:
        self.status_code = int(status_code)
        self.headers = {str(key).lower(): str(value) for key, value in headers.items()}
        self.body = bytes(body)
        self._json: Any = _MISSING

    @property
    def content_type(self) -> str:
        return self.headers.get("content-type", "").split(";")[0].strip().lower()

    @property
    def text(self) -> str:
        return self.body.decode("utf-8", errors="replace")

    @property
    def json(self) -> Any:
        if self._json is _MISSING:
            self._json = json.loads(self.body.decode("utf-8"))
        return self._json


_MISSING = object()


class ApiClient:
    """A minimal stdlib HTTP client for the service (no httpx/TestClient)."""

    def __init__(self, base_url: str, timeout: float = 120.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    def request(self, method: str, path: str,
                body: Any = _MISSING) -> ApiResponse:
        url = self.base_url + BASE_PATH + path
        data = None
        headers = {"Accept": "*/*"}
        if body is not _MISSING:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                return ApiResponse(response.status, dict(response.headers.items()),
                                   response.read())
        except urllib.error.HTTPError as error:
            return ApiResponse(error.code, dict(error.headers.items()), error.read())

    def get(self, path: str) -> ApiResponse:
        return self.request("GET", path)

    def post(self, path: str, body: Any = _MISSING) -> ApiResponse:
        return self.request("POST", path, body)


# ---------------------------------------------------------------------------
# uvicorn subprocess lifecycle
# ---------------------------------------------------------------------------


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


class ApiServer:
    """The live ``anae-api`` service: one uvicorn subprocess + temp sessions root."""

    def __init__(self) -> None:
        self.temp_dir = Path(tempfile.mkdtemp(prefix="anae-api-tests-"))
        self.sessions_dir = self.temp_dir / "sessions"
        self.sessions_dir.mkdir()
        for name in (PLAIN_FIXTURE, COMBINED_FIXTURE):
            shutil.copyfile(FIXTURES_DIR / name, self.sessions_dir / name)
        self.log_path = self.temp_dir / "server.log"
        self.port = _free_port()
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.client = ApiClient(self.base_url)
        self.process: Optional[subprocess.Popen] = None
        self._log_stream: Optional[Any] = None

    # -- lifecycle -------------------------------------------------------

    def start(self) -> "ApiServer":
        environment = {key: value for key, value in os.environ.items()
                       if not key.upper().startswith("ANAE_")}
        environment["PYTHONPATH"] = os.pathsep.join(
            [str(LOCAL_PYTHON), str(CORE_PYTHON)])
        environment["ANAE_SESSIONS_DIR"] = str(self.sessions_dir)
        # ANAE_API_UI_DIR and the other ANAE_* overrides stay unset: the fixture
        # server must expose exactly the documented service defaults.
        command = [
            sys.executable, "-B", "-m", "uvicorn", "app:create_app",
            "--factory", "--app-dir", "services/anae-api",
            "--host", "127.0.0.1", "--port", str(self.port),
            "--log-level", "warning",
        ]
        self._log_stream = open(self.log_path, "wb")
        self.process = subprocess.Popen(
            command, cwd=str(REPO_ROOT), env=environment,
            stdout=self._log_stream, stderr=subprocess.STDOUT)
        deadline = time.monotonic() + 120.0
        while time.monotonic() < deadline:
            if self.process.poll() is not None:
                raise RuntimeError(
                    f"the anae-api uvicorn process exited with "
                    f"{self.process.returncode} before becoming healthy.\n"
                    + self.log_text())
            try:
                response = self.client.get("/healthz")
            except (urllib.error.URLError, OSError):
                time.sleep(0.15)
                continue
            if response.status_code == 200:
                body = response.json
                if body.get("ok") and body.get("value", {}).get("native", {}).get("loaded"):
                    return self
                raise RuntimeError(
                    "the service is up but /healthz does not report a loaded native "
                    f"library: {body!r}\n" + self.log_text())
            time.sleep(0.15)
        raise RuntimeError("timed out waiting for /api/anae/v1/healthz.\n" + self.log_text())

    def stop(self) -> None:
        process = self.process
        if process is not None and process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=20)
            except subprocess.TimeoutExpired:
                process.kill()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:  # pragma: no cover
                    pass
        if self._log_stream is not None:
            try:
                self._log_stream.close()
            except OSError:  # pragma: no cover
                pass
            self._log_stream = None
        shutil.rmtree(self.temp_dir, ignore_errors=True)

    # -- diagnostics -----------------------------------------------------

    def log_text(self) -> str:
        try:
            return self.log_path.read_text(encoding="utf-8", errors="replace")
        except OSError:  # pragma: no cover
            return "<server log unavailable>"

    def dump_log(self) -> None:
        text = self.log_text()
        if not text.strip():
            return
        sys.stderr.write("\n--- anae-api server log (last 4000 chars) ---\n")
        sys.stderr.write(text[-4000:])
        sys.stderr.write("\n--- end anae-api server log ---\n")
        sys.stderr.flush()


_SERVER: Optional[ApiServer] = None
_SERVER_LOCK = threading.Lock()


def server() -> ApiServer:
    """Return the lazily started process-wide fixture server."""

    global _SERVER
    with _SERVER_LOCK:
        if _SERVER is None:
            _SERVER = ApiServer()
            _SERVER.start()
            atexit.register(_stop_server)
        return _SERVER


def _stop_server() -> None:  # pragma: no cover - runs at interpreter exit
    global _SERVER
    with _SERVER_LOCK:
        running, _SERVER = _SERVER, None
    if running is not None:
        running.stop()


class ApiTestCase(unittest.TestCase):
    """Base class: shared live server, session helpers and failure diagnostics."""

    server: ApiServer
    client: ApiClient

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        cls.server = server()
        cls.client = cls.server.client
        cls.sessions_dir = cls.server.sessions_dir

    def tearDown(self) -> None:
        running = _SERVER
        if running is not None and running.process is not None \
                and running.process.poll() is not None:
            running.dump_log()
            self.fail("the anae-api uvicorn process exited during this test")
        # Surface the captured server stderr when this test failed, so a 500 or a
        # stack trace on the service side is visible in the acceptance output.
        outcome = getattr(self, "_outcome", None)
        result = getattr(outcome, "result", None)
        if result is not None:
            reported = list(getattr(result, "failures", [])) + \
                list(getattr(result, "errors", []))
            if any(test is self for test, _traceback in reported):
                running = running or _SERVER
                if running is not None and not getattr(self, "_server_log_dumped", False):
                    self._server_log_dumped = True
                    running.dump_log()

    # -- project helpers -------------------------------------------------

    def create_project(self, graph_id: str = "http-project",
                       seed: int = 42) -> dict:
        value = assert_ok(self, self.client.post(
            "/projects", {"graphId": graph_id, "seed": seed}), context="create project")
        self._track_session(value["sessionId"])
        return value

    def open_fixture(self, name: str) -> dict:
        value = assert_ok(self, self.client.post("/projects/open", {"path": name}),
                          context=f"open fixture {name}")
        self._track_session(value["sessionId"])
        return value

    def _track_session(self, session_id: str) -> None:
        self.addCleanup(_close_quietly, self.client, session_id)

    def graph(self, session_id: str) -> dict:
        value = assert_ok(self, self.client.get(f"/projects/{session_id}/graph"),
                          context="read graph")
        return value

    def events(self, session_id: str, after: int = 0) -> dict:
        value = assert_ok(
            self, self.client.get(f"/projects/{session_id}/events?after={after}"),
            context="read events")
        return value

    def render(self, session_id: str, **options: Any) -> ApiResponse:
        return self.client.post(f"/projects/{session_id}/render", options)

    def render_metadata(self, session_id: str, **options: Any) -> dict:
        return assert_ok(self, self.client.post(
            f"/projects/{session_id}/render/metadata", options),
            context="render metadata")

    def command(self, session_id: str, operations: list,
                command_id: Optional[str] = None,
                expected_revision: Optional[int] = None) -> ApiResponse:
        body: dict = {"operations": operations}
        if command_id is not None:
            body["commandId"] = command_id
        if expected_revision is not None:
            body["expectedRevision"] = expected_revision
        return self.client.post(f"/projects/{session_id}/commands", body)

    def build_plain_project(self, graph_id: str = "http-plain") -> dict:
        """create → one commands batch → parameter.set 0.5 (graph revision 2)."""

        created = self.create_project(graph_id)
        session_id = created["sessionId"]
        applied = assert_ok(self, self.command(
            session_id, plain_operations(), command_id=f"{graph_id}-build"),
            context="plain graph batch")
        assert_ok(self, self.command(
            session_id, [{"type": "parameter.set", "nodeId": "amp",
                          "parameterId": "gain", "value": 0.5}],
            command_id=f"{graph_id}-gain", expected_revision=1),
            context="parameter.set")
        graph = self.graph(session_id)
        return {
            "sessionId": session_id,
            "created": created,
            "applied": applied,
            "graph": graph["graph"],
            "revision": graph["revision"],
        }


def _close_quietly(client: ApiClient, session_id: str) -> None:
    try:
        client.post(f"/projects/{session_id}/close")
    except (urllib.error.URLError, OSError, ValueError):  # pragma: no cover
        pass


# ---------------------------------------------------------------------------
# Authoring fixtures / operation builders
# ---------------------------------------------------------------------------


def plain_operations() -> list:
    """sine 220 Hz → gain 0.2 → output, as one all-or-nothing batch."""

    return [
        {"type": "node.add", "node": {
            "id": "osc", "moduleId": "anae.sine", "moduleVersion": "0.1.0",
            "layerId": "main", "parameters": {"frequency": 220}}},
        {"type": "node.add", "node": {
            "id": "amp", "moduleId": "anae.gain", "moduleVersion": "0.1.0",
            "layerId": "main", "parameters": {"gain": 0.2}}},
        {"type": "connection.add", "connection": {
            "id": "osc-amp",
            "from": {"nodeId": "osc", "portId": "audioOut"},
            "to": {"nodeId": "amp", "portId": "audioIn"}}},
        {"type": "output.set", "output": {"nodeId": "amp", "portId": "audioOut"}},
    ]


def parameter_set(gain: float, command_id: str,
                  expected_revision: int) -> dict:
    return {"operations": [{"type": "parameter.set", "nodeId": "amp",
                            "parameterId": "gain", "value": gain}],
            "commandId": command_id, "expectedRevision": expected_revision}


def graph_without_identity(graph: Mapping[str, Any]) -> dict:
    """A graph copy without graphId/revision, for content comparisons."""

    content = json.loads(json.dumps(graph))
    content.pop("graphId", None)
    content.pop("revision", None)
    return content


# ---------------------------------------------------------------------------
# Optional Node catalog-export check
# ---------------------------------------------------------------------------


def shutil_which_node() -> Optional[str]:
    return shutil.which("node")


def run_node_catalog_check(timeout: float = 180.0) -> subprocess.CompletedProcess:
    node = shutil.which("node") or "node"
    return subprocess.run(
        [node, str(CATALOG_EXPORT_SCRIPT), "--check"],
        cwd=str(REPO_ROOT), capture_output=True, text=True, timeout=timeout)


def parse_last_json_line(stdout: str) -> dict:
    for line in reversed(stdout.strip().splitlines()):
        candidate = line.strip()
        if candidate.startswith("{"):
            return json.loads(candidate)
    raise AssertionError(f"stdout contains no JSON object line:\n{stdout}")


# ---------------------------------------------------------------------------
# SDK comparison render
# ---------------------------------------------------------------------------


def sdk_render_project(sessions_dir: Path, name: str, **options: Any) -> dict:
    """Open *name* through ``anae_sdk`` directly and render the same options."""

    sdk = create_sdk(load_module_catalog())
    try:
        opened = sdk.open_project(str(Path(sessions_dir) / name))
        if not opened.get("ok"):
            raise AssertionError(f"the SDK cannot open {name}: {opened.get('error')}")
        rendered = opened["value"].render(**options)
        if not rendered.get("ok"):
            raise AssertionError(f"the SDK render failed: {rendered.get('error')}")
        value = rendered["value"]
        return {
            "wav": value["wav"],
            "wavSha256": value["wavSha256"],
            "wavBytes": value["wavBytes"],
            "frames": value["frames"],
            "channels": value["channels"],
            "sampleRate": value["sampleRate"],
            "durationSeconds": value["durationSeconds"],
            "renderAllocations": value["renderAllocations"],
            "revision": value["revision"],
        }
    finally:
        sdk.close()


# ---------------------------------------------------------------------------
# Event helpers
# ---------------------------------------------------------------------------


def event_types(events_value: Mapping[str, Any]) -> list[str]:
    return [record["type"] for record in events_value["events"]]


def event_sequences(events_value: Mapping[str, Any]) -> list[int]:
    return [record["sequence"] for record in events_value["events"]]


def events_of_type(events_value: Mapping[str, Any], event_type: str) -> list:
    return [record for record in events_value["events"]
            if record["type"] == event_type]


_EXECUTION_PREFIXES = ("render.", "preview.", "export.", "plan.")


def mutation_events(events_value: Mapping[str, Any]) -> list:
    """Events that belong to the mutation stream (not render/preview/export)."""

    return [record for record in events_value["events"]
            if not record["type"].startswith(_EXECUTION_PREFIXES)]


__all__ = [
    "ApiClient",
    "ApiResponse",
    "ApiServer",
    "ApiTestCase",
    "BASE_PATH",
    "BUILD_JSON",
    "CATALOG_EXPORT_SCRIPT",
    "COMBINED_FIXTURE",
    "COMBINED_REVISION",
    "COMBINED_WAV_SHA256",
    "CORE_PYTHON",
    "ERROR_VALIDATOR",
    "FIXTURES_DIR",
    "LOCAL_PYTHON",
    "MODULE_COUNT",
    "NATIVE_DLL",
    "PLAIN_FIXTURE",
    "PLAIN_REVISION",
    "PLAIN_WAV_SHA256",
    "PRODUCTION_CATALOG",
    "REPO_ROOT",
    "SCHEMA_PATH",
    "SERVICE_DIR",
    "STATUS",
    "assert_error",
    "assert_headers",
    "assert_no_store",
    "assert_ok",
    "assert_wav",
    "build_artifact",
    "event_sequences",
    "event_types",
    "events_of_type",
    "file_sha256",
    "fixture_document",
    "graph_without_identity",
    "mutation_events",
    "parameter_set",
    "parse_last_json_line",
    "pcm16_samples",
    "plain_operations",
    "production_catalog",
    "run_node_catalog_check",
    "sdk_render_project",
    "server",
    "sha256_bytes",
    "wav_header",
]
