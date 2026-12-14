"""Project-side creative history storage (M3-02b).

The SoundGraph project file is the authoritative source of the sound program.
This module stores the *creative process* beside it, under

    <project-directory>/.anae/history/<project-key>/project-history.v1.json

The project file itself never learns about history: it can be opened by the
Core, Python SDK, Runtime or another host without this directory, and removing
``.anae`` never stops a project from opening.

Identity is derived from the canonical absolute project path. Two projects in
the same directory therefore get different keys; a renamed, moved or hand-copied
project file is treated as a new project (its history stays behind), while an
explicit Studio "save as" writes a fresh bundle under the new key. A binding
mismatch is always reported as "no history" — never as another project's
history.

The store is deliberately plain JSON with a strict writer and a tolerant
reader: a corrupt, unknown-version or mismatched file is reported as invalid
and leaves the project itself untouched. Writes are atomic (same-directory temp
file + ``os.replace``) so a failed save keeps the previous bundle.

Privacy: the schema rejects provider reasoning, API keys, headers and raw
network logs. Callers must strip reasoning before persisting; the writer rejects
unknown fields rather than silently storing them.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

FORMAT = "anae-project-history"
VERSION = 1
HISTORY_ROOT = ".anae/history"
FILE_NAME = "project-history.v1.json"

MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_CONVERSATIONS = 50
MAX_MESSAGES = 200
MAX_MESSAGE_CHARS = 8_000
MAX_RUNS = 200
MAX_DRAFTS = 50
MAX_ATTACHMENTS = 4
MAX_CODE_BYTES = 128 * 1024
MAX_TITLE_CHARS = 120

_SAFE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$")
_SAFE_KEY = re.compile(r"^ph-[0-9a-f]{16}$")
_ROLES = ("user", "assistant")
_MESSAGE_STATUS = ("pending", "streaming", "sent", "created", "completed",
                   "cancelled", "failed")
_RUN_STATUS = ("running", "completed", "cancelled", "failed")
_DRAFT_STATUS = ("created", "applied", "discarded", "expired")
_ATTACHMENT_KINDS = ("image", "audio")

_MESSAGE_KEYS = {
    "id", "role", "text", "createdAt", "status", "model", "provider",
    "usage", "attachments", "runId", "draft",
}
_DRAFT_SUMMARY_KEYS = {"draftId", "summary", "operationCount",
                       "baseGraphRevision", "status"}
_USAGE_KEYS = {"inputTokens", "outputTokens", "totalTokens", "reasoningTokens"}
_RUN_KEYS = {
    "runId", "conversationId", "status", "providerId", "model", "startedAt",
    "finishedAt", "latencyMs", "firstTokenMs", "usage", "errorCode",
}
_DRAFT_KEYS = {
    "draftId", "conversationId", "baseGraphRevision", "status", "createdAt",
    "summary", "operationCount", "code", "diagnostics", "instruction",
    "operations", "draftGraphRevision", "model", "provider", "usage", "latencyMs",
}
_CONVERSATION_KEYS = {"id", "title", "createdAt", "updatedAt", "messages"}
_PROJECT_KEYS = {"key", "path", "fileName", "graphId", "createdAt", "fileSha256"}
_BUNDLE_KEYS = {
    "format", "version", "project", "savedAt", "conversations", "runs",
    "drafts", "checkpoints",
}

_LOCK = threading.RLock()
_UNSET = object()


class HistoryError(Exception):
    """A history failure with a stable public code and HTTP status."""

    def __init__(self, code: str, message: str, *, status: int = 422) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status

    def to_dict(self) -> Dict[str, str]:
        return {"code": self.code, "message": self.message}


def canonical_project_path(path: str | os.PathLike[str]) -> str:
    """The one path spelling used for keys and bindings."""

    resolved = Path(path).expanduser()
    try:
        resolved = resolved.resolve(strict=False)
    except OSError:  # pragma: no cover - exotic broken volumes
        resolved = Path(os.path.abspath(str(resolved)))
    text = os.path.normcase(str(resolved))
    return text


def project_key(project_path: str | os.PathLike[str]) -> str:
    canonical = canonical_project_path(project_path)
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    return "ph-" + digest[:16]


def history_directory(project_path: str | os.PathLike[str]) -> Path:
    canonical = Path(canonical_project_path(project_path))
    return canonical.parent / ".anae" / "history" / project_key(canonical)


def history_file(project_path: str | os.PathLike[str]) -> Path:
    return history_directory(project_path) / FILE_NAME


def _now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _is_iso(value: Any) -> bool:
    return isinstance(value, str) and re.match(
        r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$", value) is not None


def _safe_id(value: Any, field: str) -> str:
    if not isinstance(value, str) or not _SAFE_ID.match(value):
        raise HistoryError("HISTORY_INVALID", f"{field} must be a simple identifier.")
    return value


def _text(value: Any, field: str, limit: int = MAX_MESSAGE_CHARS) -> str:
    if not isinstance(value, str):
        raise HistoryError("HISTORY_INVALID", f"{field} must be a string.")
    if len(value) > limit:
        raise HistoryError("HISTORY_INVALID", f"{field} is longer than {limit} characters.")
    return value


def _optional_iso(value: Any, field: str) -> Optional[str]:
    if value is None:
        return None
    if not _is_iso(value):
        raise HistoryError("HISTORY_INVALID", f"{field} must be an ISO-8601 UTC timestamp.")
    return value


def _ensure_keys(record: Mapping[str, Any], allowed: Iterable[str], field: str) -> None:
    extra = set(record) - set(allowed)
    if extra:
        raise HistoryError(
            "HISTORY_INVALID",
            f"{field} has unsupported fields: {', '.join(sorted(extra))}.",
        )


def _usage(value: Any) -> Optional[Dict[str, Any]]:
    if value is None:
        return None
    if not isinstance(value, Mapping):
        raise HistoryError("HISTORY_INVALID", "usage must be an object.")
    _ensure_keys(value, _USAGE_KEYS, "usage")
    result: Dict[str, Any] = {}
    for key, item in value.items():
        if item is not None and (not isinstance(item, int) or isinstance(item, bool) or item < 0):
            raise HistoryError("HISTORY_INVALID", f"usage.{key} must be a non-negative integer.")
        result[key] = item
    return result


def _attachments(value: Any) -> List[Dict[str, str]]:
    if value is None:
        return []
    if not isinstance(value, Sequence) or isinstance(value, (str, bytes)):
        raise HistoryError("HISTORY_INVALID", "attachments must be an array.")
    if len(value) > MAX_ATTACHMENTS:
        raise HistoryError("HISTORY_INVALID",
                           f"a message carries more than {MAX_ATTACHMENTS} attachments.")
    result: List[Dict[str, str]] = []
    for item in value:
        if not isinstance(item, Mapping):
            raise HistoryError("HISTORY_INVALID", "attachment must be an object.")
        _ensure_keys(item, ("kind", "name"), "attachment")
        kind = item.get("kind")
        if kind not in _ATTACHMENT_KINDS:
            raise HistoryError("HISTORY_INVALID", "attachment.kind is not image/audio.")
        result.append({"kind": kind, "name": _text(item.get("name"), "attachment.name", 200)})
    return result


def _message(value: Any) -> Dict[str, Any]:
    if not isinstance(value, Mapping):
        raise HistoryError("HISTORY_INVALID", "message must be an object.")
    _ensure_keys(value, _MESSAGE_KEYS, "message")
    role = value.get("role")
    if role not in _ROLES:
        raise HistoryError("HISTORY_INVALID", "message.role must be user or assistant.")
    status = value.get("status", "completed")
    if status not in ("completed", "cancelled", "failed"):
        # M3-01 user messages use "sent"; only settled exchanges are persisted.
        if status not in _MESSAGE_STATUS:
            raise HistoryError("HISTORY_INVALID", "message.status is not supported.")
        status = "completed"
    draft = value.get("draft")
    if draft is not None:
        if not isinstance(draft, Mapping):
            raise HistoryError("HISTORY_INVALID", "message.draft must be an object.")
        _ensure_keys(draft, _DRAFT_SUMMARY_KEYS, "message.draft")
        status = draft.get("status", "created")
        if status not in _DRAFT_STATUS:
            raise HistoryError("HISTORY_INVALID", "message.draft.status is not supported.")
        base = draft.get("baseGraphRevision")
        if base is not None and (not isinstance(base, int) or isinstance(base, bool) or base < 0):
            raise HistoryError("HISTORY_INVALID",
                               "message.draft.baseGraphRevision must be an integer.")
        draft = {
            "draftId": _safe_id(draft.get("draftId"), "message.draft.draftId"),
            "summary": _text(draft.get("summary", ""), "message.draft.summary", 2_000),
            "operationCount": draft.get("operationCount", 0),
            "baseGraphRevision": base,
            "status": status,
        }
        if not isinstance(draft["operationCount"], int) or isinstance(draft["operationCount"], bool) \
                or draft["operationCount"] < 0 or draft["operationCount"] > 128:
            raise HistoryError("HISTORY_INVALID",
                               "message.draft.operationCount is out of range.")
    result = {
        "id": _safe_id(value.get("id"), "message.id"),
        "role": role,
        "text": _text(value.get("text"), "message.text"),
        "createdAt": _optional_iso(value.get("createdAt"), "message.createdAt") or _now_iso(),
        "status": status,
        "runId": None if value.get("runId") is None
        else _safe_id(value.get("runId"), "message.runId"),
        "model": None if value.get("model") is None
        else _text(value.get("model"), "message.model", 200),
        "provider": None if value.get("provider") is None
        else _text(value.get("provider"), "message.provider", 200),
        "usage": _usage(value.get("usage")),
        "attachments": _attachments(value.get("attachments")),
        "draft": draft,
    }
    return result


def _conversation(value: Any) -> Dict[str, Any]:
    if not isinstance(value, Mapping):
        raise HistoryError("HISTORY_INVALID", "conversation must be an object.")
    _ensure_keys(value, _CONVERSATION_KEYS, "conversation")
    messages = value.get("messages")
    if not isinstance(messages, Sequence) or isinstance(messages, (str, bytes)):
        raise HistoryError("HISTORY_INVALID", "conversation.messages must be an array.")
    if len(messages) > MAX_MESSAGES:
        raise HistoryError("HISTORY_INVALID",
                           f"a conversation carries more than {MAX_MESSAGES} messages.")
    return {
        "id": _safe_id(value.get("id"), "conversation.id"),
        "title": _text(value.get("title", ""), "conversation.title", MAX_TITLE_CHARS),
        "createdAt": _optional_iso(value.get("createdAt"), "conversation.createdAt") or _now_iso(),
        "updatedAt": _optional_iso(value.get("updatedAt"), "conversation.updatedAt") or _now_iso(),
        "messages": [_message(item) for item in messages],
    }


def _run(value: Any) -> Dict[str, Any]:
    if not isinstance(value, Mapping):
        raise HistoryError("HISTORY_INVALID", "run must be an object.")
    _ensure_keys(value, _RUN_KEYS, "run")
    status = value.get("status")
    if status not in _RUN_STATUS:
        raise HistoryError("HISTORY_INVALID", "run.status is not supported.")
    result: Dict[str, Any] = {
        "runId": _safe_id(value.get("runId"), "run.runId"),
        "conversationId": _safe_id(value.get("conversationId"), "run.conversationId"),
        "status": status,
        "providerId": _text(value.get("providerId", ""), "run.providerId", 200),
        "model": _text(value.get("model", ""), "run.model", 200),
        "startedAt": _optional_iso(value.get("startedAt"), "run.startedAt") or _now_iso(),
        "finishedAt": _optional_iso(value.get("finishedAt"), "run.finishedAt"),
        "latencyMs": value.get("latencyMs"),
        "firstTokenMs": value.get("firstTokenMs"),
        "usage": _usage(value.get("usage")),
        "errorCode": None if value.get("errorCode") is None
        else _text(value.get("errorCode"), "run.errorCode", 120),
    }
    for key in ("latencyMs", "firstTokenMs"):
        item = result[key]
        if item is not None and (not isinstance(item, int) or isinstance(item, bool) or item < 0):
            raise HistoryError("HISTORY_INVALID", f"run.{key} must be a non-negative integer.")
    return result


_OPERATION_TYPES = ("node.add", "connection.add", "parameter.set", "output.set")


def _operations(value: Any, draft_id: str) -> List[Dict[str, Any]]:
    if not isinstance(value, list) or len(value) > 128:
        raise HistoryError("HISTORY_INVALID",
                           "draft.operations must be an array of at most 128 items.")
    result: List[Dict[str, Any]] = []
    for index, item in enumerate(value):
        if not isinstance(item, Mapping):
            raise HistoryError("HISTORY_INVALID", f"draft operation {index + 1} is not an object.")
        kind = item.get("type")
        if kind not in _OPERATION_TYPES:
            raise HistoryError("HISTORY_INVALID",
                               f"draft operation {index + 1} type is not allowed.")
        result.append(dict(item))
    encoded = json.dumps(result, ensure_ascii=False).encode("utf-8")
    if len(encoded) > MAX_CODE_BYTES:
        raise HistoryError("HISTORY_TOO_LARGE",
                           "draft.operations are larger than the allowed limit.", status=413)
    return result


def _draft(value: Any) -> Dict[str, Any]:
    if not isinstance(value, Mapping):
        raise HistoryError("HISTORY_INVALID", "draft must be an object.")
    _ensure_keys(value, _DRAFT_KEYS, "draft")
    status = value.get("status", "created")
    if status not in _DRAFT_STATUS:
        raise HistoryError("HISTORY_INVALID", "draft.status is not supported.")
    code = value.get("code")
    if code is not None:
        code = _text(code, "draft.code", MAX_CODE_BYTES)
    diagnostics = value.get("diagnostics") or []
    if not isinstance(diagnostics, list):
        raise HistoryError("HISTORY_INVALID", "draft.diagnostics must be an array.")
    for item in diagnostics:
        if not isinstance(item, Mapping):
            raise HistoryError("HISTORY_INVALID", "draft diagnostics must be objects.")
    base = value.get("baseGraphRevision")
    if base is not None and (not isinstance(base, int) or isinstance(base, bool) or base < 0):
        raise HistoryError("HISTORY_INVALID", "draft.baseGraphRevision must be an integer.")
    count = value.get("operationCount", 0)
    if not isinstance(count, int) or isinstance(count, bool) or count < 0 or count > 128:
        raise HistoryError("HISTORY_INVALID", "draft.operationCount is out of range.")
    instruction = value.get("instruction", "")
    if not isinstance(instruction, str):
        raise HistoryError("HISTORY_INVALID", "draft.instruction must be a string.")
    instruction = _text(instruction, "draft.instruction", 4_000)
    operations = _operations(value.get("operations", []),
                             str(value.get("draftId") or "draft"))
    draft_revision = value.get("draftGraphRevision")
    if draft_revision is not None and (
            not isinstance(draft_revision, int) or isinstance(draft_revision, bool)
            or draft_revision < 0):
        raise HistoryError("HISTORY_INVALID",
                           "draft.draftGraphRevision must be an integer.")
    model = value.get("model")
    provider = value.get("provider")
    if model is not None and not isinstance(model, str):
        raise HistoryError("HISTORY_INVALID", "draft.model must be a string.")
    if provider is not None and not isinstance(provider, str):
        raise HistoryError("HISTORY_INVALID", "draft.provider must be a string.")
    latency = value.get("latencyMs")
    if latency is not None and (
            not isinstance(latency, int) or isinstance(latency, bool) or latency < 0):
        raise HistoryError("HISTORY_INVALID", "draft.latencyMs must be a non-negative integer.")
    return {
        "draftId": _safe_id(value.get("draftId"), "draft.draftId"),
        "conversationId": _safe_id(value.get("conversationId"), "draft.conversationId"),
        "baseGraphRevision": base,
        "status": status,
        "createdAt": _optional_iso(value.get("createdAt"), "draft.createdAt") or _now_iso(),
        "summary": _text(value.get("summary", ""), "draft.summary", 2_000),
        "operationCount": count,
        "code": code,
        "diagnostics": [dict(item) for item in diagnostics],
        "instruction": instruction,
        "operations": operations,
        "draftGraphRevision": draft_revision,
        "model": model,
        "provider": provider,
        "usage": _usage(value.get("usage")),
        "latencyMs": latency,
    }


def validate_bundle(bundle: Any, *, project_path: str,
                    graph_id: Optional[str] = None,
                    file_sha256: Optional[str] = None) -> Dict[str, Any]:
    """Return the canonical, validated bundle or raise ``HistoryError``.

    The binding is always rebuilt from ``project_path``: a client cannot point a
    session's history at another project by editing ``project.key``/``path``.
    """

    if not isinstance(bundle, Mapping):
        raise HistoryError("HISTORY_INVALID", "history bundle must be an object.")
    _ensure_keys(bundle, _BUNDLE_KEYS, "history")
    if bundle.get("format") != FORMAT:
        raise HistoryError("HISTORY_INVALID", "history.format is not anae-project-history.")
    if bundle.get("version") != VERSION:
        raise HistoryError("HISTORY_UNSUPPORTED_VERSION",
                           f"history.version must be {VERSION}.", status=409)

    canonical = canonical_project_path(project_path)
    key = project_key(canonical)
    project = bundle.get("project")
    if not isinstance(project, Mapping):
        raise HistoryError("HISTORY_INVALID", "history.project must be an object.")
    _ensure_keys(project, _PROJECT_KEYS, "project")
    supplied_key = project.get("key")
    if supplied_key is not None and not isinstance(supplied_key, str):
        raise HistoryError("HISTORY_INVALID", "project.key must be a string.")
    if isinstance(supplied_key, str) and supplied_key and supplied_key != key:
        raise HistoryError("HISTORY_MISMATCH",
                           "history bundle belongs to a different project key.", status=409)
    supplied_path = project.get("path")
    if supplied_path is not None and not isinstance(supplied_path, str):
        raise HistoryError("HISTORY_INVALID", "project.path must be a string.")
    if isinstance(supplied_path, str) and supplied_path:
        # Absolute paths are the real binding: a stale bundle from project A must
        # never be written to project B's session. Relative paths are advisory
        # (the server always resolves against this session's directory).
        try:
            absolute = Path(supplied_path).is_absolute()
        except OSError:
            absolute = False
        if absolute and canonical_project_path(supplied_path) != canonical:
            raise HistoryError("HISTORY_MISMATCH",
                               "history bundle belongs to a different project path.",
                               status=409)
    supplied_graph = project.get("graphId")
    if graph_id is not None and supplied_graph not in (None, graph_id):
        raise HistoryError("HISTORY_MISMATCH",
                           "history belongs to a different SoundGraph.", status=409)

    conversations = bundle.get("conversations", [])
    runs = bundle.get("runs", [])
    drafts = bundle.get("drafts", [])
    checkpoints = bundle.get("checkpoints", [])
    for name, items, limit in (
        ("conversations", conversations, MAX_CONVERSATIONS),
        ("runs", runs, MAX_RUNS),
        ("drafts", drafts, MAX_DRAFTS),
        ("checkpoints", checkpoints, 100),
    ):
        if not isinstance(items, Sequence) or isinstance(items, (str, bytes)):
            raise HistoryError("HISTORY_INVALID", f"history.{name} must be an array.")
        if len(items) > limit:
            raise HistoryError("HISTORY_INVALID",
                               f"history.{name} exceeds {limit} entries.")
    for checkpoint in checkpoints:
        if not isinstance(checkpoint, Mapping):
            raise HistoryError("HISTORY_INVALID", "checkpoints must be objects.")

    result = {
        "format": FORMAT,
        "version": VERSION,
        "project": {
            "key": key,
            "path": canonical,
            "fileName": Path(canonical).name,
            "graphId": graph_id if graph_id is not None else (
                None if project.get("graphId") is None
                else _text(project.get("graphId"), "project.graphId", 128)),
            "createdAt": _optional_iso(project.get("createdAt"), "project.createdAt")
            or _now_iso(),
            "fileSha256": file_sha256,
        },
        "savedAt": _optional_iso(bundle.get("savedAt"), "history.savedAt") or _now_iso(),
        "conversations": [_conversation(item) for item in conversations],
        "runs": [_run(item) for item in runs],
        "drafts": [_draft(item) for item in drafts],
        "checkpoints": [dict(item) for item in checkpoints],
    }
    encoded = json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(encoded) > MAX_FILE_BYTES:
        raise HistoryError("HISTORY_TOO_LARGE",
                           f"history is larger than {MAX_FILE_BYTES} bytes.", status=413)
    return result


def empty_bundle(project_path: str, graph_id: Optional[str] = None) -> Dict[str, Any]:
    canonical = canonical_project_path(project_path)
    return {
        "format": FORMAT,
        "version": VERSION,
        "project": {
            "key": project_key(canonical),
            "path": canonical,
            "fileName": Path(canonical).name,
            "graphId": graph_id,
            "createdAt": _now_iso(),
            "fileSha256": None,
        },
        "savedAt": _now_iso(),
        "conversations": [],
        "runs": [],
        "drafts": [],
        "checkpoints": [],
    }


def load_history(project_path: str,
                 graph_id: Optional[str] = None) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """Read a project's history.

    Returns ``(bundle, status)`` where status is ``{"state": "ok"|"missing"|
    "invalid"|"mismatch", "message": str, "savedAt": str|None}``. Any problem is
    reported as an empty history so a project always opens; the history file is
    never modified here.
    """

    canonical = canonical_project_path(project_path)
    empty = empty_bundle(canonical, graph_id)
    target = history_file(canonical)
    try:
        raw = target.read_bytes()
    except FileNotFoundError:
        return empty, {"state": "missing", "message": "no saved history", "savedAt": None}
    except OSError as error:
        return empty, {"state": "invalid",
                       "message": f"history could not be read: {error}", "savedAt": None}
    if len(raw) > MAX_FILE_BYTES:
        return empty, {"state": "invalid", "message": "history file is too large",
                       "savedAt": None}
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return empty, {"state": "invalid", "message": "history file is not valid JSON",
                       "savedAt": None}
    if not isinstance(parsed, Mapping):
        return empty, {"state": "invalid", "message": "history file is not an object",
                       "savedAt": None}
    if parsed.get("version") != VERSION:
        return empty, {"state": "invalid",
                       "message": f"history version {parsed.get('version')!r} is not supported",
                       "savedAt": None}
    project = parsed.get("project")
    if not isinstance(project, Mapping):
        return empty, {"state": "invalid", "message": "history has no project binding",
                       "savedAt": None}
    stored_key = project.get("key")
    stored_path = project.get("path")
    if stored_key != project_key(canonical) or (
            stored_path is not None
            and canonical_project_path(stored_path) != canonical):
        return empty, {"state": "mismatch",
                       "message": "history belongs to a different project", "savedAt": None}
    if graph_id is not None and project.get("graphId") not in (None, graph_id):
        return empty, {"state": "mismatch",
                       "message": "history belongs to a different SoundGraph", "savedAt": None}
    stored_sha = project.get("fileSha256")
    current_sha = _file_sha256(canonical)
    if isinstance(stored_sha, str) and current_sha is not None and stored_sha != current_sha:
        return empty, {"state": "mismatch",
                       "message": "the project file changed outside Studio",
                       "savedAt": None}
    try:
        bundle = validate_bundle(parsed, project_path=canonical, graph_id=graph_id,
                                 file_sha256=current_sha)
    except HistoryError as error:
        return empty, {"state": "invalid", "message": error.message, "savedAt": None}
    return bundle, {"state": "ok",
                    "message": f"restored {len(bundle['conversations'])} conversation(s)",
                    "savedAt": bundle["savedAt"]}


def _atomic_write(target: Path, payload: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    handle, temp_name = tempfile.mkstemp(prefix=".history-", suffix=".tmp",
                                         dir=str(target.parent))
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp_name, target)
    except BaseException:
        try:
            os.unlink(temp_name)
        except OSError:
            pass
        raise


def _file_sha256(path: str) -> Optional[str]:
    try:
        return hashlib.sha256(Path(path).read_bytes()).hexdigest()
    except OSError:
        return None


def write_history(project_path: str, graph_id: str, bundle: Mapping[str, Any],
                  *, expected_saved_at: Any = _UNSET) -> Dict[str, Any]:
    """Validate and atomically write a bundle. The project file is never touched."""

    canonical = canonical_project_path(project_path)
    try:
        canonical_path = Path(canonical)
        if not canonical_path.parent.exists():
            raise HistoryError("HISTORY_UNAVAILABLE",
                               "the project directory does not exist.", status=503)
    except OSError as error:
        raise HistoryError("HISTORY_UNAVAILABLE",
                           f"the project directory is unavailable: {error}", status=503) from None
    file_sha = _file_sha256(canonical)
    if file_sha is None:
        raise HistoryError("HISTORY_UNAVAILABLE",
                           "the project file is not readable.", status=503)
    candidate = dict(bundle)
    candidate["savedAt"] = _now_iso()
    validated = validate_bundle(candidate, project_path=canonical, graph_id=graph_id,
                                file_sha256=file_sha)
    payload = json.dumps(validated, ensure_ascii=False, indent=2,
                         sort_keys=False).encode("utf-8")
    target = history_file(canonical)
    with _LOCK:
        current_saved_at: Optional[str] = None
        try:
            existing = json.loads(target.read_text(encoding="utf-8"))
            if isinstance(existing, Mapping):
                value = existing.get("savedAt")
                current_saved_at = value if isinstance(value, str) else None
        except (FileNotFoundError, OSError, UnicodeDecodeError, json.JSONDecodeError):
            current_saved_at = None
        if expected_saved_at is not _UNSET and expected_saved_at != current_saved_at:
            raise HistoryError(
                "HISTORY_CONFLICT",
                "history changed since it was loaded; reload before saving again.",
                status=409)
        try:
            _atomic_write(target, payload)
        except OSError as error:
            raise HistoryError("HISTORY_WRITE_FAILED",
                               f"history could not be written: {error}", status=503) from None
    return {"savedAt": validated["savedAt"], "path": str(target),
            "projectKey": validated["project"]["key"],
            "bytes": len(payload),
            "conversations": len(validated["conversations"]),
            "drafts": len(validated["drafts"]),
            "runs": len(validated["runs"])}


def clear_history(project_path: str) -> Dict[str, Any]:
    """Remove only this project's history file/directory. Never recurses beyond it."""

    target = history_file(project_path)
    removed = False
    with _LOCK:
        try:
            target.unlink()
            removed = True
        except FileNotFoundError:
            removed = False
        except OSError as error:
            raise HistoryError("HISTORY_WRITE_FAILED",
                               f"history could not be cleared: {error}", status=503) from None
        directory = target.parent
        try:
            for candidate in (directory, directory.parent):
                candidate.rmdir()
        except OSError:
            pass
    return {"removed": removed}


def copy_history(source_path: str, target_path: str, graph_id: Optional[str] = None
                 ) -> Dict[str, Any]:
    """Copy one project's history to a new project identity (save as)."""

    source = canonical_project_path(source_path)
    target = canonical_project_path(target_path)
    if source == target:
        return {"copied": False, "reason": "same path"}
    # Read with the source's own binding; the target may legitimately carry a
    # different graph id after a save-as.
    bundle, status = load_history(source)
    if status["state"] != "ok":
        return {"copied": False, "reason": status["state"]}
    if graph_id is None:
        graph_id = bundle["project"].get("graphId") or ""
    rebound = dict(bundle)
    rebound["project"] = {
        "key": project_key(target),
        "path": target,
        "fileName": Path(target).name,
        "graphId": graph_id or None,
        "createdAt": bundle["project"].get("createdAt") or _now_iso(),
    }
    return {"copied": True, **write_history(target, graph_id or "", rebound)}


def snapshot_for_api(project_path: str, graph_id: Optional[str] = None) -> Dict[str, Any]:
    """The JSON shape returned by ``GET /projects/{id}/history``."""

    bundle, status = load_history(project_path, graph_id)
    return {"bundle": bundle, "status": status}
