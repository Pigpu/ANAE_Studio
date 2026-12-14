"""Synthetic samples and reference checks for the project-side creative history.

M3-02a contract material. This module is **not production code**: the real
store lands in ``services/anae-api/anae_agent/history.py`` for M3-02b. It gives
the standard-library tests one shared definition of the draft-v1 format and of
the identity rules, plus the positive/negative bundles named in the task card.

Contents
--------
* identity helpers: ``canonical_project_path`` / ``project_key`` / storage
  layout, mirroring the M2.5-08a service path identity (``normcase(realpath)``);
* ``samples.build_samples``: the synthetic sample table used by the tests;
* JSON Schema validation through ``jsonschema`` when the environment has it,
  with a self-contained mini-validator fallback (standard library only) that
  covers the keyword subset the schema uses;
* semantic checks JSON Schema cannot express: bundle binding, UTF-8 byte caps,
  real-calendar UTC timestamps, role/status coupling, referential integrity and
  the privacy allow-list;
* a tolerant reference reader (``classify_history_text`` / ``read_history_file``)
  that reports every problem as "no usable history" and never writes, deletes or
  raises on corrupt input;
* freshness helpers (``check_expected_saved_at`` / ``is_stale_write``) and a
  read-only-directory probe used by the acceptance matrix.

No network access and no user-home data is used. Tests that need a real file
create a temporary directory under the system temp root.
"""

from __future__ import annotations

import copy
import datetime as _datetime
import hashlib
import json
import os
import re
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

# ---------------------------------------------------------------------------
# Format constants (draft v1, M3-02a; implemented by M3-02b)
# ---------------------------------------------------------------------------

FORMAT = "anae-project-history"
VERSION = 1

HISTORY_ROOT = Path(".anae") / "history"
HISTORY_FILE_NAME = "project-history.v1.json"

MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_CONVERSATIONS = 50
MAX_MESSAGES = 200
MAX_MESSAGE_CHARS = 8_000
MAX_RUNS = 200
MAX_DRAFTS = 50
MAX_ATTACHMENTS = 4
MAX_CODE_BYTES = 128 * 1024

MAX_TITLE_CHARS = 120
MAX_MODEL_CHARS = 200
MAX_SUMMARY_CHARS = 2_000
MAX_ID_CHARS = 192
MAX_GRAPH_ID_CHARS = 128
MAX_OPERATIONS = 128
MAX_DIAGNOSTICS = 200

KEY_PATTERN = re.compile(r"^ph-[0-9a-f]{16}$")
ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$")
GRAPH_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
FILE_NAME_PATTERN = re.compile(r'^[^\\/:*?"<>|]+$')
TIMESTAMP_PATTERN = re.compile(
    r"^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})"
    r"(?:\.[0-9]{1,9})?Z$"
)
RUN_ERROR_CODE_PATTERN = re.compile(r"^[A-Z][A-Z0-9_]{0,119}$")

#: Persisted terminal message statuses. ``pending`` / ``streaming`` are runtime
#: states; M3-01's ``sent`` user status is stored as ``completed`` by the writer.
#: A settled exchange can carry a draft summary; the history writer stores the
#: draft's own status on that message (M3-04a / I-020), so the schema and the
#: writer share one vocabulary here.
MESSAGE_STATUSES = ("completed", "cancelled", "failed",
                    "created", "applied", "discarded", "expired")
USER_MESSAGE_STATUS = "completed"
RUN_STATUSES = ("completed", "cancelled", "failed")
DRAFT_STATUSES = ("created", "applied", "discarded")
ATTACHMENT_KINDS = ("image", "audio")
DIAGNOSTIC_SEVERITIES = ("error", "warning", "info")

#: Fields a persisted message may carry. Anything else -- especially reasoning,
#: keys or headers -- is rejected by the schema and by ``validate_bundle``.
MESSAGE_FIELDS = frozenset({
    "id", "role", "text", "createdAt", "status", "model", "provider",
    "usage", "attachments", "runId",
})
SENSITIVE_MESSAGE_FIELDS = frozenset({
    "reasoning", "reasoningContent", "reasoning_content", "thinking",
    "apiKey", "api_key", "key", "secret", "token", "accessToken",
    "headers", "requestHeaders", "responseHeaders", "authorization",
    "rawRequest", "rawResponse", "request", "response", "networkLog",
})
USAGE_FIELDS = frozenset({
    "inputTokens", "outputTokens", "totalTokens", "reasoningTokens",
})
ATTACHMENT_FIELDS = frozenset({"kind", "name"})

#: Reference reader states. Any state other than ``ok`` means "show no history";
#: the history file is never modified because of one of these states.
READER_STATES = (
    "ok", "missing", "invalid", "mismatch", "unknown_version", "corrupted",
)

_DATE_FIELDS = ("createdAt", "updatedAt", "startedAt", "finishedAt", "savedAt")

_REPO_ROOT = Path(__file__).resolve().parents[2]
SCHEMA_PATH = _REPO_ROOT / "docs" / "contracts" / "schemas" / "agent-project-history.v1.schema.json"

try:  # Optional, already installed in this environment; never a new dependency.
    import jsonschema as _jsonschema

    JSONSCHEMA_AVAILABLE = True
except ImportError:  # pragma: no cover - exercised on a bare interpreter
    _jsonschema = None
    JSONSCHEMA_AVAILABLE = False


# ---------------------------------------------------------------------------
# Identity: canonical path and project key (contract section 2)
# ---------------------------------------------------------------------------


def canonical_project_path(path: str | os.PathLike[str]) -> str:
    """The one path spelling used for history keys and bindings.

    Mirrors the M2.5-08a service identity rule: expand ``~``, resolve the real
    path (symlinks/junctions, ``..``, relative input), then apply
    ``os.path.normcase`` (lower-case and ``\\`` separators on Windows; identity
    on POSIX). The canonical string is what gets hashed, so alias spellings of
    one file collapse to one key.
    """

    resolved = Path(path).expanduser()
    try:
        resolved = resolved.resolve(strict=False)
    except OSError:  # pragma: no cover - exotic broken volume
        resolved = Path(os.path.abspath(str(resolved)))
    return os.path.normcase(str(resolved))


def project_key(project_path: str | os.PathLike[str]) -> str:
    """``ph-`` + first 16 hex characters of sha256(UTF-8(canonical path))."""

    canonical = canonical_project_path(project_path)
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    return "ph-" + digest[:16]


def is_valid_history_key(key: Any) -> bool:
    """True only for the exact ``ph-<16 lowercase hex>`` shape (no separators)."""

    return isinstance(key, str) and KEY_PATTERN.fullmatch(key) is not None


def history_root(project_path: str | os.PathLike[str]) -> Path:
    """``<project directory>/.anae/history`` for one project path."""

    return Path(canonical_project_path(project_path)).parent / HISTORY_ROOT


def history_directory(project_path: str | os.PathLike[str]) -> Path:
    """``<project directory>/.anae/history/<project-key>`` (one project identity)."""

    return history_root(project_path) / project_key(project_path)


def history_file_for_path(project_path: str | os.PathLike[str]) -> Path:
    """The single v1 bundle path: ``.../.anae/history/<key>/project-history.v1.json``."""

    return history_directory(project_path) / HISTORY_FILE_NAME


def history_file_for_key(root: str | os.PathLike[str], key: Any) -> Path:
    """Join ``root`` and a project key defensively (used by traversal tests).

    An invalid key raises ``ValueError`` before any path is formed so a forged
    key such as ``../other`` or ``ph-0000000000000000/..`` can never escape the
    ``.anae/history`` directory.
    """

    if not is_valid_history_key(key):
        raise ValueError(f"invalid project key: {key!r}")
    if ".." in Path(key).parts or "/" in key or "\\" in key:
        raise ValueError(f"project key must be one path segment: {key!r}")
    base = Path(root)
    target = base / key / HISTORY_FILE_NAME
    try:
        target.relative_to(base)
    except ValueError as error:
        raise ValueError(f"history path escapes its root: {target}") from error
    return target


def binding_for_project_path(project_path: Optional[str]) -> Dict[str, Any]:
    """Describe the disk binding of a project.

    ``None`` means "the project has never been saved": the Studio keeps the
    creative history in memory only and a refresh shows a blank history. Once a
    path exists, the binding is derived from that canonical path; a renamed,
    moved or hand-copied project file naturally gets no binding and therefore
    no history.
    """

    if project_path is None:
        return {
            "state": "unsaved",
            "key": None,
            "canonicalPath": None,
            "historyFile": None,
            "fileName": None,
        }
    canonical = canonical_project_path(project_path)
    return {
        "state": "saved",
        "key": project_key(project_path),
        "canonicalPath": canonical,
        "historyFile": str(history_file_for_path(project_path)),
        "fileName": Path(canonical).name,
    }


# ---------------------------------------------------------------------------
# JSON Schema validation: jsonschema when present, mini-validator otherwise
# ---------------------------------------------------------------------------

_SCHEMA_CACHE: Optional[Dict[str, Any]] = None


def load_schema() -> Dict[str, Any]:
    """Load the draft-2020-12 schema; the tests also check it is a valid schema."""

    global _SCHEMA_CACHE
    if _SCHEMA_CACHE is None:
        with SCHEMA_PATH.open("r", encoding="utf-8") as stream:
            _SCHEMA_CACHE = json.load(stream)
    return _SCHEMA_CACHE


def jsonschema_errors(instance: Any, schema: Optional[Mapping[str, Any]] = None
                      ) -> Optional[List[str]]:
    """Validate with the installed ``jsonschema`` package.

    Returns ``None`` when the package is unavailable (the caller then falls back
    to :func:`mini_schema_errors`). A non-empty result is a list of readable
    error strings; an empty list means "schema-valid".
    """

    if not JSONSCHEMA_AVAILABLE:
        return None
    document = schema if schema is not None else load_schema()
    validator = _jsonschema.Draft202012Validator(document)
    errors: List[str] = []
    for error in sorted(validator.iter_errors(instance),
                        key=lambda item: [str(part) for part in item.absolute_path]):
        location = "/".join(str(part) for part in error.absolute_path) or "$"
        errors.append(f"{location}: {error.message}")
    return errors


def _json_equal(left: Any, right: Any) -> bool:
    """JSON equality: booleans never equal numbers (unlike Python ``==``)."""

    if isinstance(left, bool) or isinstance(right, bool):
        return type(left) is type(right) and left == right
    return left == right


def _type_matches(instance: Any, type_name: str) -> bool:
    if type_name == "object":
        return isinstance(instance, dict)
    if type_name == "array":
        return isinstance(instance, list)
    if type_name == "string":
        return isinstance(instance, str)
    if type_name == "integer":
        return isinstance(instance, int) and not isinstance(instance, bool)
    if type_name == "number":
        return isinstance(instance, (int, float)) and not isinstance(instance, bool)
    if type_name == "boolean":
        return isinstance(instance, bool)
    if type_name == "null":
        return instance is None
    return False


def _resolve_ref(root: Mapping[str, Any], reference: Any) -> Mapping[str, Any]:
    if not isinstance(reference, str) or not reference.startswith("#/"):
        raise ValueError(f"unsupported $ref: {reference!r}")
    target: Any = root
    for part in reference[2:].split("/"):
        part = part.replace("~1", "/").replace("~0", "~")
        target = target[part]
    if not isinstance(target, Mapping):
        raise ValueError(f"$ref does not resolve to a schema: {reference!r}")
    return target


def mini_schema_errors(instance: Any, schema: Optional[Mapping[str, Any]] = None
                       ) -> List[str]:
    """A small standard-library JSON Schema checker for the subset we use.

    Supported keywords: ``$ref`` (local ``#/$defs/...`` only), ``const``,
    ``enum``, ``type`` (single or list), ``required``, ``properties``,
    ``additionalProperties`` (boolean or schema), ``items``, ``minItems``,
    ``maxItems``, ``minLength``, ``maxLength``, ``pattern``, ``minimum`` and
    ``maximum``. Unknown keywords are ignored, which is fine for this draft.
    """

    document = schema if schema is not None else load_schema()
    return _mini_validate(instance, document, document, "$")


def _mini_validate(instance: Any, schema: Mapping[str, Any],
                   root: Mapping[str, Any], path: str) -> List[str]:
    errors: List[str] = []
    if "$ref" in schema:
        return _mini_validate(instance, _resolve_ref(root, schema["$ref"]), root, path)

    if "const" in schema and not _json_equal(instance, schema["const"]):
        errors.append(f"{path}: must equal {schema['const']!r}")
    if "enum" in schema and not any(_json_equal(instance, item) for item in schema["enum"]):
        errors.append(f"{path}: must be one of {list(schema['enum'])!r}")

    expected = schema.get("type")
    if expected is not None:
        allowed = [expected] if isinstance(expected, str) else list(expected)
        if not any(_type_matches(instance, name) for name in allowed):
            errors.append(f"{path}: expected type {'/'.join(allowed)}")
            return errors

    if isinstance(instance, dict):
        required = schema.get("required", [])
        for name in required:
            if name not in instance:
                errors.append(f"{path}: missing required property {name!r}")
        properties = schema.get("properties", {})
        additional = schema.get("additionalProperties", True)
        for name, value in instance.items():
            child = f"{path}.{name}"
            if name in properties:
                errors.extend(_mini_validate(value, properties[name], root, child))
            elif additional is False:
                errors.append(f"{child}: additional property is not allowed")
            elif isinstance(additional, Mapping):
                errors.extend(_mini_validate(value, additional, root, child))

    if isinstance(instance, list):
        items = schema.get("items")
        if isinstance(items, Mapping):
            for index, value in enumerate(instance):
                errors.extend(_mini_validate(value, items, root, f"{path}[{index}]"))
        if "minItems" in schema and len(instance) < int(schema["minItems"]):
            errors.append(f"{path}: fewer than {schema['minItems']} items")
        if "maxItems" in schema and len(instance) > int(schema["maxItems"]):
            errors.append(f"{path}: more than {schema['maxItems']} items")

    if isinstance(instance, str):
        if "minLength" in schema and len(instance) < int(schema["minLength"]):
            errors.append(f"{path}: shorter than {schema['minLength']} characters")
        if "maxLength" in schema and len(instance) > int(schema["maxLength"]):
            errors.append(f"{path}: longer than {schema['maxLength']} characters")
        if "pattern" in schema and re.search(str(schema["pattern"]), instance) is None:
            errors.append(f"{path}: does not match pattern {schema['pattern']!r}")

    if isinstance(instance, (int, float)) and not isinstance(instance, bool):
        if "minimum" in schema and instance < schema["minimum"]:
            errors.append(f"{path}: below minimum {schema['minimum']!r}")
        if "maximum" in schema and instance > schema["maximum"]:
            errors.append(f"{path}: above maximum {schema['maximum']!r}")

    return errors


def schema_errors(instance: Any, schema: Optional[Mapping[str, Any]] = None) -> List[str]:
    """Schema errors with ``jsonschema`` when installed, else the mini checker."""

    if JSONSCHEMA_AVAILABLE:
        errors = jsonschema_errors(instance, schema)
        return errors if errors is not None else []
    return mini_schema_errors(instance, schema)


def schema_agreement(instance: Any) -> Optional[bool]:
    """Whether the mini checker and jsonschema agree on validity (or ``None``)."""

    if not JSONSCHEMA_AVAILABLE:
        return None
    return bool(mini_schema_errors(instance)) == bool(jsonschema_errors(instance))


# ---------------------------------------------------------------------------
# Semantic checks the JSON Schema cannot express (contract sections 2, 4, 5)
# ---------------------------------------------------------------------------


def encoded_size(bundle: Any) -> int:
    """UTF-8 byte length of the compact JSON encoding (file-cap lower bound)."""

    return len(json.dumps(bundle, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


def _parse_utc(value: Any) -> Optional[_datetime.datetime]:
    if not isinstance(value, str):
        return None
    match = TIMESTAMP_PATTERN.fullmatch(value)
    if match is None:
        return None
    year, month, day, hour, minute, second = (int(part) for part in match.groups())
    try:
        return _datetime.datetime(year, month, day, hour, minute, second)
    except ValueError:
        return None


def _timestamp_issues(bundle: Mapping[str, Any]) -> List[str]:
    problems: List[str] = []

    def check(where: str, value: Any) -> None:
        if _parse_utc(value) is None:
            problems.append(f"TIMESTAMP_INVALID: {where} is not a real UTC ISO-8601 instant")

    check("project.createdAt", bundle["project"].get("createdAt"))
    check("savedAt", bundle.get("savedAt"))
    for index, conversation in enumerate(bundle.get("conversations", [])):
        check(f"conversations[{index}].createdAt", conversation.get("createdAt"))
        check(f"conversations[{index}].updatedAt", conversation.get("updatedAt"))
        for message_index, message in enumerate(conversation.get("messages", [])):
            check(f"conversations[{index}].messages[{message_index}].createdAt",
                  message.get("createdAt"))
    for index, run in enumerate(bundle.get("runs", [])):
        check(f"runs[{index}].startedAt", run.get("startedAt"))
        if run.get("finishedAt") is not None:
            check(f"runs[{index}].finishedAt", run.get("finishedAt"))
    for index, draft in enumerate(bundle.get("drafts", [])):
        check(f"drafts[{index}].createdAt", draft.get("createdAt"))
    return problems


def _binding_issues(bundle: Mapping[str, Any], project_path: str,
                    graph_id: Optional[str]) -> List[str]:
    issues: List[str] = []
    project = bundle.get("project")
    if not isinstance(project, Mapping):
        return ["BINDING_PROJECT: history has no project binding"]
    canonical = canonical_project_path(project_path)
    expected_key = project_key(project_path)
    if project.get("key") != expected_key:
        issues.append(
            f"BINDING_KEY: history key {project.get('key')!r} does not belong to {canonical!r}")
    stored_path = project.get("path")
    if not isinstance(stored_path, str) or canonical_project_path(stored_path) != canonical:
        issues.append("BINDING_PATH: history path is not this project's canonical path")
    expected_name = Path(canonical).name
    if project.get("fileName") != expected_name:
        issues.append(
            f"BINDING_FILENAME: fileName {project.get('fileName')!r} is not {expected_name!r}")
    if graph_id is not None and project.get("graphId") != graph_id:
        issues.append(
            f"BINDING_GRAPH: history graphId {project.get('graphId')!r} is not {graph_id!r}")
    return issues


def _sensitive_issues(bundle: Any) -> List[str]:
    """Privacy scan that also works on a structurally invalid bundle.

    JSON Schema already rejects any extra message field (``additionalProperties:
    false``), but a distinct ``SENSITIVE`` issue makes the reason visible to the
    caller and keeps the check working before the schema gate.
    """

    issues: List[str] = []
    if not isinstance(bundle, Mapping):
        return issues
    conversations = bundle.get("conversations")
    if not isinstance(conversations, list):
        return issues
    for conversation in conversations:
        if not isinstance(conversation, Mapping):
            continue
        messages = conversation.get("messages")
        if not isinstance(messages, list):
            continue
        for message in messages:
            if not isinstance(message, Mapping):
                continue
            identifier = message.get("id")
            for name in sorted(SENSITIVE_MESSAGE_FIELDS.intersection(message)):
                issues.append(
                    f"SENSITIVE: message {identifier!r} carries forbidden field {name!r}")
            usage = message.get("usage")
            if isinstance(usage, Mapping):
                for name in sorted(set(usage) - USAGE_FIELDS):
                    issues.append(
                        f"SENSITIVE: message {identifier!r} usage has unknown field {name!r}")
            attachments = message.get("attachments")
            if isinstance(attachments, list):
                for attachment in attachments:
                    if isinstance(attachment, Mapping):
                        for name in sorted(set(attachment) - ATTACHMENT_FIELDS):
                            issues.append(
                                f"SENSITIVE: attachment carries forbidden field {name!r}")
    return issues


def validate_bundle(bundle: Any, *, project_path: str,
                    graph_id: Optional[str] = None) -> List[str]:
    """Reference writer validation; returns issue codes (empty = accepted).

    The 02b store raises ``HistoryError`` with the same codes instead of
    returning them. Checked here beyond JSON Schema:

    * binding: key/path/fileName/graphId must match ``project_path`` (the
      server rebuilds and verifies these; client-supplied values are never
      trusted);
    * 2 MiB compact-encoding cap and 128 KiB UTF-8 cap on ``draft.code``;
    * real-calendar UTC timestamps (the schema pattern alone accepts 2026-13-40);
    * persisted message/run statuses are terminal; a user message is always
      ``completed`` (M3-01 ``sent`` is mapped by the writer);
    * unique ids and bundle-local references for runs/drafts;
    * no sensitive/unknown message fields.
    """

    if not isinstance(bundle, Mapping):
        return ["SCHEMA_TYPE: history bundle must be a JSON object"]
    sensitive = _sensitive_issues(bundle)
    structural = schema_errors(bundle)
    if structural:
        return [f"SCHEMA: {message}" for message in structural] + sensitive

    issues = _binding_issues(bundle, project_path, graph_id)
    size = encoded_size(bundle)
    if size > MAX_FILE_BYTES:
        issues.append(
            f"LIMIT_FILE_BYTES: history is {size} bytes, over the {MAX_FILE_BYTES}-byte cap")
    issues.extend(_timestamp_issues(bundle))

    conversations = bundle["conversations"]
    for conversation in conversations:
        for message in conversation["messages"]:
            role = message.get("role")
            status = message.get("status")
            if role == "user" and status != USER_MESSAGE_STATUS:
                issues.append(
                    f"STATUS_ROLE: user message {message.get('id')!r} must be stored as completed")
            elif role == "assistant" and status not in MESSAGE_STATUSES:
                issues.append(
                    f"STATUS_ROLE: assistant message {message.get('id')!r} has a non-terminal status")

    for run in bundle["runs"]:
        if run.get("status") not in RUN_STATUSES:
            issues.append(f"STATUS_RUN: run {run.get('runId')!r} has a non-terminal status")
        error_code = run.get("errorCode")
        if isinstance(error_code, str) and RUN_ERROR_CODE_PATTERN.fullmatch(error_code) is None:
            issues.append(f"RUN_ERROR_CODE: run {run.get('runId')!r} errorCode is not a public code")

    for draft in bundle["drafts"]:
        status = draft.get("status")
        if status not in DRAFT_STATUSES:
            issues.append(f"STATUS_DRAFT: draft {draft.get('draftId')!r} has an unknown status")
        code = draft.get("code")
        if isinstance(code, str) and len(code.encode("utf-8")) > MAX_CODE_BYTES:
            issues.append(
                f"LIMIT_CODE_BYTES: draft {draft.get('draftId')!r} code is over "
                f"{MAX_CODE_BYTES} UTF-8 bytes")
        for diagnostic in draft.get("diagnostics", []):
            if "severity" in diagnostic and diagnostic["severity"] not in DIAGNOSTIC_SEVERITIES:
                issues.append("DIAGNOSTIC_SEVERITY: diagnostic severity is not public")

    if bundle.get("checkpoints"):
        issues.append("CHECKPOINTS_RESERVED: checkpoints must stay empty in v1 (M3-11)")

    conversation_ids: List[str] = []
    run_ids: List[str] = []
    draft_ids: List[str] = []
    for conversation in conversations:
        conversation_ids.append(conversation["id"])
        message_ids: List[str] = []
        for message in conversation["messages"]:
            message_ids.append(message["id"])
        if len(set(message_ids)) != len(message_ids):
            issues.append(f"UNIQUE_ID: conversation {conversation['id']!r} repeats a message id")
    for run in bundle["runs"]:
        run_ids.append(run["runId"])
    for draft in bundle["drafts"]:
        draft_ids.append(draft["draftId"])
    for name, values in (("conversation", conversation_ids), ("run", run_ids), ("draft", draft_ids)):
        if len(set(values)) != len(values):
            issues.append(f"UNIQUE_ID: duplicate {name} id in one bundle")
    known = set(conversation_ids)
    for run in bundle["runs"]:
        if run.get("conversationId") not in known:
            issues.append(
                f"REFERENCE_RUN_CONVERSATION: run {run.get('runId')!r} points outside this bundle")
    for draft in bundle["drafts"]:
        if draft.get("conversationId") not in known:
            issues.append(
                f"REFERENCE_DRAFT_CONVERSATION: draft {draft.get('draftId')!r} "
                "points outside this bundle")

    return issues


def is_valid_bundle(bundle: Any, *, project_path: str,
                    graph_id: Optional[str] = None) -> bool:
    """Convenience wrapper around :func:`validate_bundle`."""

    return not validate_bundle(bundle, project_path=project_path, graph_id=graph_id)


# ---------------------------------------------------------------------------
# Reference reader: tolerant, read-only, never fatal (contract section 5)
# ---------------------------------------------------------------------------


def _reader_result(state: str, reason: Optional[str] = None,
                   errors: Optional[Sequence[str]] = None,
                   bundle: Optional[Mapping[str, Any]] = None) -> Dict[str, Any]:
    return {
        "state": state,
        "reason": reason,
        "errors": list(errors or []),
        "bundle": bundle,
    }


def classify_history_text(text: Optional[str], *, project_path: str,
                          graph_id: Optional[str] = None) -> Dict[str, Any]:
    """Reference reader policy: turn history text into a usable/empty result.

    States: ``ok`` (bundle returned), ``missing`` (no file), ``corrupted``
    (unreadable JSON/UTF-8), ``unknown_version`` (version is not 1),
    ``mismatch`` (binding points elsewhere) and ``invalid`` (any other contract
    violation). Every non-``ok`` state means "no history"; nothing is deleted,
    rewritten or repaired, so opening a project never depends on this file.
    """

    if text is None:
        return _reader_result("missing", "MISSING")
    if not isinstance(text, str):
        return _reader_result("corrupted", "CORRUPTED_JSON",
                              ["history text must be a string"])
    try:
        parsed = json.loads(text)
    except (json.JSONDecodeError, ValueError) as error:
        return _reader_result("corrupted", "CORRUPTED_JSON",
                              [f"JSONDecodeError: {getattr(error, 'msg', error)}"])
    if not isinstance(parsed, Mapping):
        return _reader_result("invalid", "NOT_AN_OBJECT",
                              ["history must be a JSON object"])
    if parsed.get("version") != VERSION:
        return _reader_result(
            "unknown_version", "UNKNOWN_VERSION",
            [f"history version {parsed.get('version')!r} is not supported"],
        )
    sensitive = _sensitive_issues(parsed)
    structural = schema_errors(parsed)
    if structural or sensitive:
        reason = "SENSITIVE_DATA" if sensitive else "INVALID_BUNDLE"
        errors = [f"SCHEMA: {message}" for message in structural] + sensitive
        return _reader_result("invalid", reason, errors)
    binding = _binding_issues(parsed, project_path, graph_id)
    if binding:
        return _reader_result("mismatch", "BINDING_MISMATCH", binding)
    issues = validate_bundle(parsed, project_path=project_path, graph_id=graph_id)
    if issues:
        reason = "INVALID_BUNDLE"
        for issue in issues:
            if issue.startswith("SENSITIVE"):
                reason = "SENSITIVE_DATA"
                break
            if issue.startswith(("LIMIT_", "STATUS_", "TIMESTAMP_", "CHECKPOINTS")):
                reason = "INVALID_BUNDLE"
                break
            if issue.startswith("REFERENCE_"):
                reason = "REFERENCE_OUT_OF_BUNDLE"
                break
        return _reader_result("invalid", reason, issues)
    return _reader_result("ok", None, [], parsed)


def read_history_file(file_path: str | os.PathLike[str], *, project_path: str,
                      graph_id: Optional[str] = None) -> Dict[str, Any]:
    """Reference read of one history file: never raises for bad data or I/O.

    The size cap is applied from ``stat`` before reading, so an oversized file
    is reported as invalid without loading it. Missing files are ``missing``;
    an unreadable file (permission, directory in place of a file) is
    ``invalid``/``READ_FAILED``. The file is never written or deleted.
    """

    target = Path(file_path)
    try:
        size = target.stat().st_size
    except FileNotFoundError:
        return _reader_result("missing", "MISSING")
    except OSError as error:
        return _reader_result("invalid", "READ_FAILED",
                              [f"history could not be read: {type(error).__name__}"])
    if size > MAX_FILE_BYTES:
        return _reader_result(
            "invalid", "TOO_LARGE",
            [f"history file is {size} bytes, over the {MAX_FILE_BYTES}-byte cap"],
        )
    try:
        raw = target.read_bytes()
    except OSError as error:
        return _reader_result("invalid", "READ_FAILED",
                              [f"history could not be read: {type(error).__name__}"])
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        return _reader_result("corrupted", "CORRUPTED_UTF8", ["history is not valid UTF-8"])
    result = classify_history_text(text, project_path=project_path, graph_id=graph_id)
    result["bytes"] = size
    return result


# ---------------------------------------------------------------------------
# Save consistency helpers (contract section 6)
# ---------------------------------------------------------------------------


def check_expected_saved_at(current_saved_at: Optional[str],
                            expected_saved_at: Optional[str]) -> Dict[str, Any]:
    """Compare-and-swap rule for one history write.

    A full-bundle PUT may carry ``expectedSavedAt`` from the bundle the client
    last read. The write is accepted only when the client is current (or sent
    no expectation); otherwise the server answers 409 ``HISTORY_CONFLICT`` and
    keeps the newer file. This is what stops a stale tab from overwriting a
    newer saved bundle.
    """

    if expected_saved_at is None or expected_saved_at == "":
        return {"accepted": True, "code": None, "message": "no precondition"}
    if current_saved_at is None:
        return {"accepted": True, "code": None, "message": "no stored bundle yet"}
    current_instant = _parse_utc(current_saved_at)
    expected_instant = _parse_utc(expected_saved_at)
    if current_instant is not None and expected_instant is not None:
        equal = current_instant == expected_instant
    else:
        equal = current_saved_at == expected_saved_at
    if equal:
        return {"accepted": True, "code": None, "message": "client is current"}
    return {
        "accepted": False,
        "code": "HISTORY_CONFLICT",
        "message": "history was written by a newer session; re-read before retrying",
    }


def is_stale_write(current_saved_at: Optional[str],
                   incoming_saved_at: Optional[str]) -> bool:
    """True when ``incoming_saved_at`` is older than the stored bundle.

    Late async writers (finished runs, delayed event flushes) must use this
    check or the CAS rule above; an unprovable ordering is treated as stale
    (keep the stored bundle, never risk replacing newer content).
    """

    if current_saved_at is None:
        return False
    if incoming_saved_at is None:
        return True
    current = _parse_utc(current_saved_at)
    incoming = _parse_utc(incoming_saved_at)
    if current is None or incoming is None:
        return True
    return incoming < current


def probe_history_directory(project_path: str) -> Dict[str, Any]:
    """Reference availability probe: is the project's history directory writable?

    Used by the acceptance matrix for read-only/unavailable directories. The
    production writer does the same work as part of a write and maps a failure
    to ``HISTORY_UNAVAILABLE`` / ``HISTORY_WRITE_FAILED``; this helper returns
    ``{"state": "ok"|"unavailable", ...}`` instead of raising.
    """

    directory = history_directory(project_path)
    try:
        directory.mkdir(parents=True, exist_ok=True)
        handle, probe = tempfile.mkstemp(prefix=".history-probe-", dir=str(directory))
        os.close(handle)
        os.unlink(probe)
    except OSError as error:
        return {
            "state": "unavailable",
            "code": "HISTORY_UNAVAILABLE",
            "message": f"history directory is not writable: {type(error).__name__}",
            "directory": str(directory),
        }
    return {"state": "ok", "code": None, "message": None, "directory": str(directory)}


# ---------------------------------------------------------------------------
# Sample builders
# ---------------------------------------------------------------------------


def example_project_path(name: str = "metal.soundgraph") -> str:
    """A synthetic absolute project path used by the samples (never touched)."""

    if os.name == "nt":
        return "C:\\Projects\\ANAE Demo\\" + name
    return "/srv/anae/ANAE Demo/" + name


def _project_binding(project_path: str, graph_id: str,
                     created_at: str = "2026-12-13T00:00:00Z") -> Dict[str, Any]:
    canonical = canonical_project_path(project_path)
    return {
        "key": project_key(project_path),
        "path": canonical,
        "fileName": Path(canonical).name,
        "graphId": graph_id,
        "createdAt": created_at,
    }


def empty_bundle(project_path: str, graph_id: str = "g-metal-001",
                 created_at: str = "2026-12-13T00:00:00Z",
                 saved_at: str = "2026-12-13T00:00:00Z") -> Dict[str, Any]:
    """A schema-valid bundle with no records (a saved but still blank history)."""

    return {
        "format": FORMAT,
        "version": VERSION,
        "project": _project_binding(project_path, graph_id, created_at),
        "savedAt": saved_at,
        "conversations": [],
        "runs": [],
        "drafts": [],
        "checkpoints": [],
    }


def valid_bundle(project_path: Optional[str] = None,
                 graph_id: str = "g-metal-001") -> Dict[str, Any]:
    """The main positive sample: two conversations, two runs, two drafts."""

    path = example_project_path() if project_path is None else project_path
    return {
        "format": FORMAT,
        "version": VERSION,
        "project": _project_binding(path, graph_id),
        "savedAt": "2026-12-13T00:02:00Z",
        "conversations": [
            {
                "id": "conv-metal-001",
                "title": "金属碰撞",
                "createdAt": "2026-12-13T00:00:00Z",
                "updatedAt": "2026-12-13T00:01:10Z",
                "messages": [
                    {
                        "id": "msg-metal-001",
                        "role": "user",
                        "text": "做一声金属碰撞",
                        "createdAt": "2026-12-13T00:00:01Z",
                        "status": "completed",
                        "attachments": [],
                    },
                    {
                        "id": "msg-metal-002",
                        "role": "assistant",
                        "text": "已生成金属碰撞草稿。",
                        "createdAt": "2026-12-13T00:01:10Z",
                        "status": "completed",
                        "runId": "run-metal-001",
                        "model": "deepseek-chat",
                        "provider": "openai-compatible",
                        "usage": {
                            "inputTokens": 120,
                            "outputTokens": 340,
                            "totalTokens": 460,
                        },
                        "attachments": [],
                    },
                ],
            },
            {
                "id": "conv-wood-002",
                "title": "木板脚步",
                "createdAt": "2026-12-13T00:01:20Z",
                "updatedAt": "2026-12-13T00:01:40Z",
                "messages": [
                    {
                        "id": "msg-wood-001",
                        "role": "user",
                        "text": "再做一个木板脚步",
                        "createdAt": "2026-12-13T00:01:21Z",
                        "status": "completed",
                        "attachments": [],
                    },
                    {
                        "id": "msg-wood-002",
                        "role": "assistant",
                        "text": "已取消本次生成。",
                        "createdAt": "2026-12-13T00:01:40Z",
                        "status": "cancelled",
                        "runId": "run-wood-002",
                        "model": "deepseek-chat",
                        "provider": "openai-compatible",
                        "usage": None,
                        "attachments": [],
                    },
                ],
            },
        ],
        "runs": [
            {
                "runId": "run-metal-001",
                "conversationId": "conv-metal-001",
                "status": "completed",
                "providerId": "openai-compatible",
                "model": "deepseek-chat",
                "startedAt": "2026-12-13T00:00:02Z",
                "finishedAt": "2026-12-13T00:01:10Z",
                "latencyMs": 68_000,
                "firstTokenMs": 420,
                "usage": {
                    "inputTokens": 120,
                    "outputTokens": 340,
                    "totalTokens": 460,
                },
                "errorCode": None,
            },
            {
                "runId": "run-wood-002",
                "conversationId": "conv-wood-002",
                "status": "cancelled",
                "providerId": "openai-compatible",
                "model": "deepseek-chat",
                "startedAt": "2026-12-13T00:01:22Z",
                "finishedAt": "2026-12-13T00:01:40Z",
                "latencyMs": 18_000,
                "firstTokenMs": None,
                "usage": None,
                "errorCode": None,
            },
        ],
        "drafts": [
            {
                "draftId": "draft-metal-001",
                "conversationId": "conv-metal-001",
                "baseGraphRevision": 3,
                "status": "created",
                "createdAt": "2026-12-13T00:01:05Z",
                "summary": "金属碰撞：三个噪声层 + 带通",
                "operationCount": 7,
                "code": "project = anae.open()\nproject.add_node('metal', 'anae.noise')\n",
                "diagnostics": [],
            },
            {
                "draftId": "draft-wood-002",
                "conversationId": "conv-wood-002",
                "baseGraphRevision": 3,
                "status": "discarded",
                "createdAt": "2026-12-13T00:01:30Z",
                "summary": "木板脚步",
                "operationCount": 0,
                "code": None,
                "diagnostics": [],
            },
        ],
        "checkpoints": [],
    }


def binding_mismatches(project_path: Optional[str] = None) -> Dict[str, Dict[str, Any]]:
    """Four schema-valid bundles whose binding points at another identity."""

    path = example_project_path() if project_path is None else project_path
    other = str(Path(path).with_name("wood.soundgraph"))
    base = valid_bundle(path)
    variants: Dict[str, Dict[str, Any]] = {}

    variant = copy.deepcopy(base)
    variant["project"]["key"] = project_key(other)
    variants["key"] = variant

    variant = copy.deepcopy(base)
    variant["project"]["path"] = canonical_project_path(other)
    variants["path"] = variant

    variant = copy.deepcopy(base)
    variant["project"]["fileName"] = Path(canonical_project_path(other)).name
    variants["fileName"] = variant

    variant = copy.deepcopy(base)
    variant["project"]["graphId"] = "g-other-999"
    variants["graphId"] = variant
    return variants


def sensitive_messages(project_path: Optional[str] = None) -> List[Dict[str, Any]]:
    """Bundles whose assistant message carries reasoning, an API key or headers."""

    base = valid_bundle(example_project_path() if project_path is None else project_path)

    def variant(**fields: Any) -> Dict[str, Any]:
        bundle = copy.deepcopy(base)
        bundle["conversations"][0]["messages"][1].update(fields)
        return bundle

    return [
        variant(reasoning="隐藏的思考内容，不应落盘"),
        variant(apiKey="sk-synthetic-not-a-real-key"),
        variant(headers={"authorization": "Bearer sk-synthetic-not-a-real-key"}),
    ]


def rebind_bundle(template: Mapping[str, Any], project_path: str, graph_id: str,
                  *, created_at: Optional[str] = None,
                  saved_at: Optional[str] = None) -> Dict[str, Any]:
    """Deep-copy ``template`` onto a new project identity (save-as simulation)."""

    bundle = copy.deepcopy(dict(template))
    existing = bundle.get("project") if isinstance(bundle.get("project"), Mapping) else {}
    bundle["project"] = _project_binding(
        project_path, graph_id,
        created_at or existing.get("createdAt") or "2026-12-13T00:02:30Z",
    )
    bundle["savedAt"] = saved_at or "2026-12-13T00:02:30Z"
    return bundle


def _bulk_conversation(index: int) -> Dict[str, Any]:
    return {
        "id": f"conv-bulk-{index:03d}",
        "title": "",
        "createdAt": "2026-12-13T00:00:00Z",
        "updatedAt": "2026-12-13T00:00:01Z",
        "messages": [],
    }


def _bulk_message(index: int) -> Dict[str, Any]:
    return {
        "id": f"msg-bulk-{index:04d}",
        "role": "user",
        "text": "x",
        "createdAt": "2026-12-13T00:00:00Z",
        "status": "completed",
        "attachments": [],
    }


def _bulk_run(index: int) -> Dict[str, Any]:
    return {
        "runId": f"run-bulk-{index:03d}",
        "conversationId": "conv-metal-001",
        "status": "completed",
        "providerId": "mock",
        "model": "mock-chat",
        "startedAt": "2026-12-13T00:00:00Z",
        "usage": None,
        "errorCode": None,
    }


def _bulk_draft(index: int) -> Dict[str, Any]:
    return {
        "draftId": f"draft-bulk-{index:03d}",
        "conversationId": "conv-metal-001",
        "baseGraphRevision": 1,
        "status": "created",
        "createdAt": "2026-12-13T00:00:00Z",
        "summary": "",
        "operationCount": 0,
        "code": None,
        "diagnostics": [],
    }


def _oversized_draft_code_bundle(path: str) -> Dict[str, Any]:
    bundle = valid_bundle(path)
    # 44,000 CJK characters = 132,000 UTF-8 bytes: under the schema's 131,072
    # code-point guard, over the 128 KiB byte cap enforced semantically.
    bundle["drafts"][0]["code"] = "汉" * 44_000
    return bundle


def build_samples(project_path: Optional[str] = None) -> Dict[str, Any]:
    """Build the named draft-v1 samples; the tests iterate ``SAMPLE_EXPECTATIONS``.

    Returned keys are stable names. ``missing_history`` is ``None``,
    ``corrupted_json_text`` is a string, ``sensitive_message`` is a list of
    three bundles (reasoning / key / headers), every other value is a bundle.
    """

    path = example_project_path() if project_path is None else project_path
    base = valid_bundle(path)
    samples: Dict[str, Any] = {}

    samples["valid_bundle"] = copy.deepcopy(base)
    samples["empty_history_bundle"] = empty_bundle(path)
    samples["missing_history"] = None
    samples["mismatched_binding"] = binding_mismatches(path)["key"]
    samples["corrupted_json_text"] = (
        '{"format": "anae-project-history", "version": 1, '
        '"project": {"key": "ph-0123456789abcdef", '
    )
    samples["sensitive_message"] = sensitive_messages(path)
    samples["unknown_version"] = copy.deepcopy(base)
    samples["unknown_version"]["version"] = 2
    samples["oversized_text"] = copy.deepcopy(base)
    samples["oversized_text"]["conversations"][0]["messages"][0]["text"] = (
        "x" * (MAX_MESSAGE_CHARS + 1)
    )
    samples["path_traversal_key"] = copy.deepcopy(base)
    samples["path_traversal_key"]["project"]["key"] = (
        "ph-0000000000000000/../../another-project"
    )
    samples["oversized_draft_code"] = _oversized_draft_code_bundle(path)

    variant = copy.deepcopy(base)
    variant["checkpoints"] = [{"checkpointId": "cp-001"}]
    samples["checkpoints_non_empty"] = variant

    variant = copy.deepcopy(base)
    variant["extra"] = True
    samples["forbidden_top_level_field"] = variant

    variant = copy.deepcopy(base)
    variant["format"] = "anae-project"
    samples["wrong_format"] = variant

    variant = copy.deepcopy(base)
    variant["savedAt"] = "2026-12-13T00:02:00+08:00"
    samples["non_utc_timestamp"] = variant

    variant = copy.deepcopy(base)
    variant["savedAt"] = "2026-13-40T25:61:61Z"
    samples["impossible_timestamp"] = variant

    variant = copy.deepcopy(base)
    variant["conversations"] = [_bulk_conversation(index) for index in range(MAX_CONVERSATIONS + 1)]
    samples["too_many_conversations"] = variant

    variant = copy.deepcopy(base)
    variant["conversations"][0]["messages"] = [
        _bulk_message(index) for index in range(MAX_MESSAGES + 1)
    ]
    samples["too_many_messages"] = variant

    variant = copy.deepcopy(base)
    variant["runs"] = [_bulk_run(index) for index in range(MAX_RUNS + 1)]
    samples["too_many_runs"] = variant

    variant = copy.deepcopy(base)
    variant["drafts"] = [_bulk_draft(index) for index in range(MAX_DRAFTS + 1)]
    samples["too_many_drafts"] = variant

    variant = copy.deepcopy(base)
    variant["conversations"][0]["messages"][0]["attachments"] = [
        {"kind": "image", "name": f"frame-{index}.png"} for index in range(MAX_ATTACHMENTS + 1)
    ]
    samples["too_many_attachments"] = variant

    variant = copy.deepcopy(base)
    variant["runs"][0]["status"] = "running"
    samples["run_still_running"] = variant

    variant = copy.deepcopy(base)
    variant["conversations"][0]["messages"][0]["status"] = "cancelled"
    samples["role_status_mismatch"] = variant

    variant = copy.deepcopy(base)
    variant["runs"][0]["conversationId"] = "conv-ghost-999"
    samples["dangling_run_reference"] = variant

    variant = copy.deepcopy(base)
    variant["conversations"][0]["messages"][1]["usage"] = {
        "totalTokens": 460,
        "costUsd": 0.01,
    }
    samples["unknown_usage_field"] = variant

    variant = copy.deepcopy(base)
    variant["conversations"][0]["messages"][0]["attachments"] = [
        {"kind": "audio", "name": "hit.wav", "bytes": "UklGRg=="}
    ]
    samples["attachment_payload"] = variant

    return samples


#: Expected reference-reader state for every sample name. ``None`` sample values
#: are classified as text ``None`` (missing); list values are classified per
#: item. Writer-invalid samples are additionally rejected by ``validate_bundle``.
SAMPLE_EXPECTATIONS: Dict[str, str] = {
    "valid_bundle": "ok",
    "empty_history_bundle": "ok",
    "missing_history": "missing",
    "corrupted_json_text": "corrupted",
    "sensitive_message": "invalid",
    "unknown_version": "unknown_version",
    "mismatched_binding": "mismatch",
    "oversized_text": "invalid",
    "path_traversal_key": "invalid",
    "oversized_draft_code": "invalid",
    "checkpoints_non_empty": "invalid",
    "forbidden_top_level_field": "invalid",
    "wrong_format": "invalid",
    "non_utc_timestamp": "invalid",
    "impossible_timestamp": "invalid",
    "too_many_conversations": "invalid",
    "too_many_messages": "invalid",
    "too_many_runs": "invalid",
    "too_many_drafts": "invalid",
    "too_many_attachments": "invalid",
    "run_still_running": "invalid",
    "role_status_mismatch": "invalid",
    "dangling_run_reference": "invalid",
    "unknown_usage_field": "invalid",
    "attachment_payload": "invalid",
}


def sample_text(value: Any) -> Optional[str]:
    """The raw text a reference reader sees for one sample value.

    ``None`` stays ``None`` (missing), an already-serialized string (for example
    ``corrupted_json_text``) is passed through unchanged, and a bundle is
    encoded as UTF-8 JSON.
    """

    if value is None:
        return None
    if isinstance(value, str):
        return value
    return json.dumps(value, ensure_ascii=False)
