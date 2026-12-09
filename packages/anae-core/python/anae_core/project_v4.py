"""Public v4 project import/export for authored subgraph documents.

This is a port of ``packages/sdk/src/project-v4.ts`` from the accepted M2-R
baseline. The approved wrapper is ``format: "anae-project"``, ``fileVersion: 4``
with call graph, layout, node names, sample bindings, embedded assets and exact
subgraph definitions. The reader is strict on purpose: it rejects unknown fields
instead of letting a later reader silently drop them, and it names files that
belong to the older v1/v2 and trial v3 entries.

Sample boundary: the reader exposes how the editor resolves material (file
declaration alias first, then content id) and can decode PCM16 WAV bytes itself.
Other audio containers are host-decoded; pass the decoded results through the
``decode`` option of :func:`resolve_v4_project_assets`.

Porting notes:

* JavaScript ``undefined`` means the key is absent from the Python dict; an
  explicit ``null`` stays ``None``. Diagnostic lists keep the exact
  TypeScript order because that order is part of the contract.
* Numbers read from a project text are normalized through
  :func:`anae_core.errors.normalize_numbers`, i.e. the way ``JSON.parse`` reads
  them. Serialized text is printed the way ``JSON.stringify(value, null, 2)``
  would print it (JavaScript number formatting and key enumeration order).
* ``wav-decode.ts`` has no separate Python module yet, so the base64/WAV/PCM16
  helpers below are private ports of that file. They expose PCM16 channels as
  ``list[list[float]]``; the JavaScript baseline uses ``Float32Array``. Only the
  comparable metadata (asset id, handle, name, sample rate, duration, channel
  count) is part of the cross-language contract, not the sample values.
* Where the TypeScript baseline would throw on a malformed free-form input
  (for example ``Object.keys(null)``), the Python port reads defensively. Parsed
  projects never hit those branches.
* ``modulesWithDefinitions`` comes from :mod:`anae_core.authoring` (the port of
  ``subgraph-authoring.ts``); ``clone`` is implemented privately as
  ``JSON.parse(JSON.stringify(value))`` with JavaScript number semantics.
"""

from __future__ import annotations

import base64
import json
import re
from typing import Any, Callable, Mapping, Optional, Sequence

from .errors import (
    INVALID_SCHEMA,
    UNSUPPORTED_CAPABILITY,
    failure,
    is_finite_number,
    is_record,
    is_safe_integer,
    normalize_numbers,
    ok,
)
from .authoring import modules_with_definitions
from .jsjson import js_number, ordered
from .subgraph import (
    is_subgraph_sample_asset_id,
    normalize_subgraph_definition,
    validate_subgraph_definition,
)
from .subgraph_document import (
    definition_facts_of,
    document_metadata_diagnostics,
    graph_shape_diagnostics,
    subgraph_document_diagnostics,
    validate_subgraph_document,
)

MAX_PROJECT_ASSET_BYTES = 16 * 1024 * 1024
PROJECT_KEYS = (
    "format", "fileVersion", "graph", "layout", "nodeNames", "sampleBindings",
    "assets", "subgraphDefinitions", "definitionLayouts",
)
NODE_KEYS = ("id", "moduleId", "moduleVersion", "layerId", "parameters", "envelopes", "locked")
INPUT_PORT_KEYS = ("id", "kind", "displayName", "description", "required", "channels", "targets")
# The frozen 0.1.0 port shape: id/kind plus the additive channel policy; no targets/source.
LEGACY_PORT_KEYS = ("id", "kind", "channels")
OUTPUT_PORT_KEYS = ("id", "kind", "displayName", "description", "channels", "source")
PARAMETER_KEYS = ("id", "description", "unit", "minimum", "maximum", "default", "automatable", "targets")
TARGET_KEYS = ("nodeId", "parameterId", "kind", "scale", "offset")
ENDPOINT_KEYS = ("nodeId", "portId")
CONNECTION_KEYS = ("id", "from", "to")
SAMPLE_KEYS = ("localNodeId", "assetId", "name")
ASSET_KEYS = ("assetId", "name", "mimeType", "bytes")
BINDING_KEYS = ("assetId", "name", "sampleRate", "durationSeconds", "channels")
POINT_KEYS = ("x", "y")

_UNDEFINED = object()


# ---------------------------------------------------------------------------
# JavaScript-compatibility helpers.
# ---------------------------------------------------------------------------


def _as_list(value: Any) -> list:
    return list(value) if isinstance(value, (list, tuple)) else []


def _nullish(value: Any, default: Any) -> Any:
    return default if value is None else value


def _sample_bindings_of(definition: dict) -> list:
    """Declared internal sample slots; empty for 0.1.0/0.2.0 definitions."""

    samples = definition.get("samples")
    return _as_list(samples) if samples is not None else []


def _js_entries(value: Any) -> list:
    """``Object.entries``: JavaScript key enumeration order (array indices first)."""

    if isinstance(value, dict):
        return list(ordered(value).items())
    if isinstance(value, str):
        return [(str(index), character) for index, character in enumerate(value)]
    if isinstance(value, (list, tuple)):
        return [(str(index), item) for index, item in enumerate(value)]
    return []


def _js_object_keys(value: Any) -> list:
    """``Object.keys``: JavaScript key enumeration order (array indices first)."""

    if isinstance(value, dict):
        return list(ordered(value).keys())
    if isinstance(value, str):
        return [str(index) for index in range(len(value))]
    if isinstance(value, (list, tuple)):
        return [str(index) for index in range(len(value))]
    return []


def _js_spread(value: Any) -> dict:
    """JavaScript object spread ``{...value}`` for a JSON-shaped value."""

    if isinstance(value, dict):
        return dict(value)
    if isinstance(value, str):
        return {str(index): character for index, character in enumerate(value)}
    if isinstance(value, (list, tuple)):
        return {str(index): item for index, item in enumerate(value)}
    return {}


def _utf16_sort_key(text: str) -> bytes:
    """JavaScript's default ``Array.sort()`` compares UTF-16 code units."""

    return text.encode("utf-16-be", "surrogatepass")


def _js_string(value: Any) -> str:
    """``String(value)`` for diagnostic interpolation."""

    if value is _UNDEFINED:
        return "undefined"
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, str):
        return value
    if isinstance(value, (int, float)):
        if isinstance(value, float) and value != value:
            return "NaN"
        if value in (float("inf"), float("-inf")):
            return "Infinity" if value > 0 else "-Infinity"
        return _js_number_text(value)
    if isinstance(value, (list, tuple)):
        return ",".join(
            "" if item is None or item is _UNDEFINED else _js_string(item) for item in value
        )
    if isinstance(value, dict):
        return "[object Object]"
    return str(value)


def _float_text(value: float) -> str:
    """Format a finite float like ECMAScript ``Number::toString``."""

    text = repr(value)
    sign = ""
    if text.startswith("-"):
        sign = "-"
        text = text[1:]
    exponent = 0
    mantissa = text
    for marker in ("e", "E"):
        if marker in mantissa:
            mantissa, raw_exponent = mantissa.split(marker)
            exponent = int(raw_exponent)
            break
    if "." in mantissa:
        int_part, fraction_part = mantissa.split(".")
    else:
        int_part, fraction_part = mantissa, ""
    combined = int_part + fraction_part
    leading = len(combined) - len(combined.lstrip("0"))
    digits = combined[leading:] or "0"
    point = len(int_part) + exponent - leading
    if 1 <= point <= 21:
        if len(digits) <= point:
            body = digits + "0" * (point - len(digits))
        else:
            body = f"{digits[:point]}.{digits[point:]}"
    elif -6 < point <= 0:
        body = "0." + "0" * (-point) + digits
    else:
        scientific_exponent = point - 1
        scientific = digits[0]
        if len(digits) > 1:
            scientific += f".{digits[1:]}"
        sign_text = "+" if scientific_exponent >= 0 else "-"
        body = f"{scientific}e{sign_text}{abs(scientific_exponent)}"
    return sign + body


def _js_number_text(value: Any) -> str:
    """``JSON.stringify`` for one finite number, including JS integral printing."""

    read = js_number(value)
    if isinstance(read, bool):
        return "true" if read else "false"
    if isinstance(read, float):
        if read != read or read in (float("inf"), float("-inf")):
            return "null"
        if read.is_integer() and abs(read) < 1e21:
            return str(int(read))
        return _float_text(read)
    return str(read)


def _json_string(text: str) -> str:
    """``JSON.stringify`` for one string."""

    return json.dumps(text, ensure_ascii=False)


def _stable_json(value: Any) -> str:
    """Key-sorted canonical text used by the TypeScript provenance checks."""

    if value is _UNDEFINED:
        return "undefined"
    if isinstance(value, list):
        return "[" + ",".join(_stable_json(item) for item in value) + "]"
    if isinstance(value, dict):
        entries = []
        for key in sorted(value, key=_utf16_sort_key):
            item = value[key]
            if item is _UNDEFINED:
                continue
            entries.append(f"{_json_string(key)}:{_stable_json(item)}")
        return "{" + ",".join(entries) + "}"
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, str):
        return _json_string(value)
    if isinstance(value, (int, float)):
        return _js_number_text(value)
    return _json_string(str(value))


def _json_pretty(value: Any) -> str:
    """``JSON.stringify(value, null, 2)`` including JS key and number printing."""

    def render(item: Any, level: int) -> str:
        if item is _UNDEFINED:
            return "null"
        if item is None:
            return "null"
        if item is True:
            return "true"
        if item is False:
            return "false"
        if isinstance(item, str):
            return _json_string(item)
        if isinstance(item, (int, float)):
            return _js_number_text(item)
        if isinstance(item, (list, tuple)):
            if not item:
                return "[]"
            inner = ",\n".join(
                "  " * (level + 1) + render(element, level + 1) for element in item
            )
            return "[\n" + inner + "\n" + "  " * level + "]"
        if isinstance(item, dict):
            if not item:
                return "{}"
            fields = ",\n".join(
                "  " * (level + 1) + _json_string(str(key)) + ": " + render(element, level + 1)
                for key, element in ordered(item).items()
            )
            return "{\n" + fields + "\n" + "  " * level + "}"
        return "null"

    return render(value, 0)


def _clone(value: Any) -> Any:
    """``JSON.parse(JSON.stringify(value))`` with JS number semantics."""

    if value is _UNDEFINED:
        return _UNDEFINED
    if isinstance(value, dict):
        return {
            key: _clone(item) for key, item in value.items() if item is not _UNDEFINED
        }
    if isinstance(value, (list, tuple)):
        return [_clone(item) for item in value]
    if value is None or isinstance(value, bool) or isinstance(value, str):
        return value
    if isinstance(value, (int, float)):
        read = js_number(value)
        if isinstance(read, float) and (read != read or read in (float("inf"), float("-inf"))):
            return None
        return read
    return value


def diagnostic(code: str, message: str, path: Optional[str] = None) -> dict:
    """One :class:`ProjectDiagnostic`; ``path`` stays absent when unknown."""

    result = {"code": code, "message": message}
    if path is not None:
        result["path"] = path
    return result


def _extra_keys(value: dict, allowed: Sequence[str], path: str) -> list:
    return [
        diagnostic(
            INVALID_SCHEMA,
            f"{path} has an unknown field {key}.",
            key if len(path) == 0 else f"{path}.{key}",
        )
        for key in _js_object_keys(value)
        if key not in allowed
    ]


def definition_format_key(definition: Mapping[str, Any]) -> str:
    """``${definition.id}@${definition.version}``, the definitionLayouts key syntax."""

    return f"{_js_string(definition.get('id'))}@{_js_string(definition.get('version'))}"


# ---------------------------------------------------------------------------
# Base64 / PCM16 WAV helpers (port of packages/sdk/src/wav-decode.ts).
# ---------------------------------------------------------------------------

_BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
_BASE64_PATTERN = re.compile(r"[A-Za-z0-9+/]*={0,2}")


def _decode_base64(text: Any) -> dict:
    """Decode base64 asset text; returns a located failure instead of raising."""

    if not isinstance(text, str) or len(text) % 4 != 0 or _BASE64_PATTERN.fullmatch(text) is None:
        return failure(INVALID_SCHEMA, "Project asset bytes are not valid base64.")
    padded = base64.b64decode(text.encode("ascii"))
    declared = (len(text) // 4) * 3 - (2 if text.endswith("==") else 1 if text.endswith("=") else 0)
    return ok(bytes(padded[:declared]) if declared >= 0 else b"")


def _base64_byte_length(text: str) -> float:
    """Base64 size in bytes without decoding (used for the 16 MB project limit)."""

    padding = 2 if text.endswith("==") else 1 if text.endswith("=") else 0
    return (len(text) / 4) * 3 - padding


def _four_cc(data: bytes, offset: int) -> str:
    return data[offset:offset + 4].decode("latin-1")


def _read_uint16(data: bytes, offset: int) -> int:
    return int.from_bytes(data[offset:offset + 2], "little")


def _read_uint32(data: bytes, offset: int) -> int:
    return int.from_bytes(data[offset:offset + 4], "little")


def _decode_pcm16_wav(data: bytes) -> dict:
    """Decode a RIFF/WAVE PCM16 file into channel sample lists."""

    if len(data) < 44:
        return failure(INVALID_SCHEMA, "WAV data is shorter than the 44-byte header.")
    if _four_cc(data, 0) != "RIFF" or _four_cc(data, 8) != "WAVE":
        return failure(INVALID_SCHEMA, "Sample bytes are not a RIFF/WAVE file.")
    wav_format: Optional[int] = None
    channel_count = 0
    sample_rate = 0
    bits_per_sample = 0
    data_offset = -1
    data_size = 0
    offset = 12
    while offset + 8 <= len(data):
        chunk_id = _four_cc(data, offset)
        size = _read_uint32(data, offset + 4)
        body = offset + 8
        if body + size > len(data):
            return failure(INVALID_SCHEMA, f"WAV chunk {chunk_id} extends past the end of the sample bytes.")
        if chunk_id == "fmt ":
            if size < 16:
                return failure(INVALID_SCHEMA, "WAV fmt chunk is too short.")
            wav_format = _read_uint16(data, body)
            channel_count = _read_uint16(data, body + 2)
            sample_rate = _read_uint32(data, body + 4)
            bits_per_sample = _read_uint16(data, body + 14)
        elif chunk_id == "data":
            data_offset = body
            data_size = size
        offset = body + size + (size % 2)
    if wav_format is None:
        return failure(INVALID_SCHEMA, "WAV data has no fmt chunk.")
    if data_offset < 0:
        return failure(INVALID_SCHEMA, "WAV data has no data chunk.")
    if wav_format != 1:
        return failure(
            UNSUPPORTED_CAPABILITY,
            f"WAV format {wav_format} is not PCM integer audio; the public decoder supports PCM16 only.",
        )
    if bits_per_sample != 16:
        return failure(
            UNSUPPORTED_CAPABILITY,
            f"WAV bit depth {bits_per_sample} is not supported; the public decoder supports 16-bit PCM.",
        )
    if channel_count < 1 or channel_count > 8:
        return failure(INVALID_SCHEMA, f"WAV channel count {channel_count} is out of range.")
    if sample_rate < 8000 or sample_rate > 192000:
        return failure(INVALID_SCHEMA, f"WAV sample rate {sample_rate} is out of range.")
    block_align = channel_count * 2
    if data_size % block_align != 0:
        return failure(INVALID_SCHEMA, "WAV data chunk is not a whole number of frames.")
    frames = data_size // block_align
    channels: list = [[] for _ in range(channel_count)]
    for frame in range(frames):
        for channel in range(channel_count):
            sample_offset = data_offset + frame * block_align + channel * 2
            sample = int.from_bytes(data[sample_offset:sample_offset + 2], "little", signed=True)
            channels[channel].append(sample / 32768)
    return ok({
        "sampleRate": sample_rate,
        "channels": channels,
        "frames": frames,
        "durationSeconds": frames / sample_rate,
    })


# ---------------------------------------------------------------------------
# File family detection.
# ---------------------------------------------------------------------------


def detect_project_file(text: str) -> dict:
    """Read the project family without running any validation."""

    try:
        value = json.loads(text)
    except (ValueError, TypeError):
        return {"kind": "unknown", "format": None, "fileVersion": None}
    if not is_record(value):
        return {"kind": "unknown", "format": None, "fileVersion": None}
    project_format = value.get("format", _UNDEFINED)
    file_version = value.get("fileVersion", _UNDEFINED)
    kind = "unknown"
    if project_format == "anae-project" and file_version == 4:
        kind = "v4"
    elif project_format == "anae-project":
        kind = "unknown"
    elif project_format == "anae-subgraph-candidate" or file_version == 3:
        kind = "trial-v3"
    elif file_version == 1 or file_version == 2:
        kind = "legacy-v1-v2"
    detection = {"kind": kind}
    if project_format is not _UNDEFINED:
        detection["format"] = project_format
    if file_version is not _UNDEFINED:
        detection["fileVersion"] = file_version
    return detection


def is_v4_project_text(text: str) -> bool:
    """Whether a text is the approved v4 wrapper (without validating its body)."""

    return detect_project_file(text)["kind"] == "v4"


def _boundary_failure(detection: Mapping[str, Any]) -> dict:
    project_format = detection.get("format", _UNDEFINED)
    file_version = detection.get("fileVersion", _UNDEFINED)
    if detection.get("kind") == "legacy-v1-v2":
        return failure(
            UNSUPPORTED_CAPABILITY,
            f"Project file version {_js_string(file_version)} is the legacy v1/v2 wrapper; "
            "the public v4 reader does not read it. Keep the source file and open it through the "
            "M2-R-10 host entry, which owns v1/v2 reads and v3 migration.",
            "fileVersion",
        )
    if detection.get("kind") == "trial-v3":
        return failure(
            UNSUPPORTED_CAPABILITY,
            f"The file is the trial subgraph candidate (format {_js_string(project_format)}, "
            f"fileVersion {_js_string(file_version)}). It carries no embedded assets or sample "
            "bindings; open and convert it through the M2-R-10 host entry instead of the public "
            "v4 reader.",
            "fileVersion",
        )
    return failure(
        INVALID_SCHEMA,
        f"The file is not an ANAE v4 formal project (format {_js_string(project_format)}, "
        f"fileVersion {_js_string(file_version)}).",
        "format",
    )


# ---------------------------------------------------------------------------
# Strict shape readers.
# ---------------------------------------------------------------------------


def _read_layout(value: Any) -> dict:
    problems: list = []
    layout: dict = {}
    if not is_record(value):
        problems.append(diagnostic(INVALID_SCHEMA, "V4 project is missing its layout object.", "layout"))
        return {"layout": layout, "problems": problems}
    for identifier, point in _js_entries(value):
        position = f"layout.{identifier}"
        if not is_record(point):
            problems.append(diagnostic(INVALID_SCHEMA, f"{position} is not a point.", position))
            continue
        problems.extend(_extra_keys(point, POINT_KEYS, position))
        if not is_finite_number(point.get("x")) or not is_finite_number(point.get("y")):
            problems.append(diagnostic(INVALID_SCHEMA, f"{position} is not a finite point.", position))
            continue
        layout[identifier] = {"x": point["x"], "y": point["y"]}
    return {"layout": layout, "problems": problems}


def _read_point_map(value: Any, path: str) -> dict:
    problems: list = []
    points: dict = {}
    if not is_record(value):
        return {"points": points, "problems": [diagnostic(INVALID_SCHEMA, f"{path} is not an object.", path)]}
    for local_node_id, point in _js_entries(value):
        point_path = f"{path}.{local_node_id}"
        if len(local_node_id) == 0:
            problems.append(diagnostic(INVALID_SCHEMA, f"{path} has an empty node id.", path))
            continue
        if not is_record(point):
            problems.append(diagnostic(INVALID_SCHEMA, f"{point_path} is not a point.", point_path))
            continue
        problems.extend(_extra_keys(point, POINT_KEYS, point_path))
        if not is_finite_number(point.get("x")) or not is_finite_number(point.get("y")):
            problems.append(diagnostic(INVALID_SCHEMA, f"{point_path} is not a finite point.", point_path))
            continue
        points[local_node_id] = {"x": point["x"], "y": point["y"]}
    return {"points": points, "problems": problems}


def _read_definition_layouts(value: Any) -> dict:
    if value is _UNDEFINED:
        return {"problems": []}
    if not is_record(value):
        return {"problems": [diagnostic(INVALID_SCHEMA, "definitionLayouts is not an object.", "definitionLayouts")]}
    problems: list = []
    layouts: dict = {}
    for key, point_map in _js_entries(value):
        at = key.rfind("@")
        if at <= 0 or at == len(key) - 1:
            problems.append(diagnostic(
                INVALID_SCHEMA,
                f"definitionLayouts.{key} is not a definition id@version key.",
                f"definitionLayouts.{key}",
            ))
            continue
        point_result = _read_point_map(point_map, f"definitionLayouts.{key}")
        problems.extend(point_result["problems"])
        if not point_result["problems"]:
            layouts[key] = point_result["points"]
    return {"layouts": layouts, "problems": problems}


def _read_node_names(value: Any) -> dict:
    if value is _UNDEFINED:
        return {"names": {}, "problems": []}
    if not is_record(value):
        return {"names": {}, "problems": [diagnostic(INVALID_SCHEMA, "nodeNames is not an object.", "nodeNames")]}
    names: dict = {}
    problems: list = []
    for identifier, name in _js_entries(value):
        if not isinstance(name, str):
            problems.append(diagnostic(INVALID_SCHEMA, f"nodeNames.{identifier} is not a string.", f"nodeNames.{identifier}"))
            continue
        names[identifier] = name
    return {"names": names, "problems": problems}


def _read_sample_bindings(value: Any) -> dict:
    if value is _UNDEFINED:
        return {"bindings": {}, "problems": []}
    if not is_record(value):
        return {"bindings": {}, "problems": [diagnostic(INVALID_SCHEMA, "sampleBindings is not an object.", "sampleBindings")]}
    bindings: dict = {}
    problems: list = []
    for identifier, binding in _js_entries(value):
        path = f"sampleBindings.{identifier}"
        if not is_record(binding):
            problems.append(diagnostic(INVALID_SCHEMA, f"{path} is not an object.", path))
            continue
        problems.extend(_extra_keys(binding, BINDING_KEYS, path))
        asset_id = binding.get("assetId")
        name = binding.get("name")
        sample_rate = binding.get("sampleRate")
        duration_seconds = binding.get("durationSeconds")
        channels = binding.get("channels")
        if (not isinstance(asset_id, str) or len(asset_id) == 0 or len(asset_id) > 256
                or not isinstance(name, str) or name.strip() == ""
                or not is_finite_number(sample_rate) or sample_rate < 8000 or sample_rate > 192000
                or not is_finite_number(duration_seconds) or duration_seconds <= 0
                or not is_safe_integer(channels) or channels < 1 or channels > 8):
            problems.append(diagnostic(INVALID_SCHEMA, f"{path} is invalid.", path))
            continue
        bindings[identifier] = {
            "assetId": asset_id,
            "name": name.strip(),
            "sampleRate": sample_rate,
            "durationSeconds": duration_seconds,
            "channels": int(channels),
        }
    return {"bindings": bindings, "problems": problems}


def _read_assets(value: Any) -> dict:
    if value is _UNDEFINED:
        return {"assets": [], "problems": []}
    if not isinstance(value, list):
        return {"assets": [], "problems": [diagnostic(INVALID_SCHEMA, "assets is not an array.", "assets")]}
    assets: list = []
    problems: list = []
    identifiers: set = set()
    total_bytes: float = 0
    for index, asset in enumerate(value):
        path = f"assets[{index}]"
        if not is_record(asset):
            problems.append(diagnostic(INVALID_SCHEMA, f"{path} is not an object.", path))
            continue
        problems.extend(_extra_keys(asset, ASSET_KEYS, path))
        asset_id = asset.get("assetId")
        name = asset.get("name")
        if (not isinstance(asset_id, str) or len(asset_id) == 0 or len(asset_id) > 256
                or not isinstance(name, str) or name.strip() == ""
                or not isinstance(asset.get("mimeType"), str)
                or not isinstance(asset.get("bytes"), str)):
            problems.append(diagnostic(INVALID_SCHEMA, f"{path} is invalid.", path))
            continue
        if asset_id in identifiers:
            problems.append(diagnostic(INVALID_SCHEMA, f"{path} repeats asset {asset_id}.", f"{path}.assetId"))
            continue
        identifiers.add(asset_id)
        total_bytes += _base64_byte_length(asset["bytes"])
        if total_bytes > MAX_PROJECT_ASSET_BYTES:
            problems.append(diagnostic(INVALID_SCHEMA, "Project assets exceed the 16 MB limit.", "assets"))
            break
        assets.append({
            "assetId": asset_id,
            "name": name.strip(),
            "mimeType": asset["mimeType"],
            "bytes": asset["bytes"],
        })
    return {"assets": assets, "problems": problems}


def _check_endpoint_shape(value: Any, path: str) -> list:
    if not is_record(value):
        return [diagnostic(INVALID_SCHEMA, f"{path} is not an endpoint object.", path)]
    problems = _extra_keys(value, ENDPOINT_KEYS, path)
    if not isinstance(value.get("nodeId"), str) or len(value["nodeId"]) == 0:
        problems.append(diagnostic(INVALID_SCHEMA, f"{path}.nodeId is missing.", f"{path}.nodeId"))
    if not isinstance(value.get("portId"), str) or len(value["portId"]) == 0:
        problems.append(diagnostic(INVALID_SCHEMA, f"{path}.portId is missing.", f"{path}.portId"))
    return problems


def _check_definition_shape(value: Any, path: str) -> list:
    if not is_record(value):
        return [diagnostic(INVALID_SCHEMA, f"{path} is not an object.", path)]
    problems: list = []
    schema_version = value.get("schemaVersion")
    allowed = ["schemaVersion", "id", "version", "description", "inputs", "outputs", "parameters", "nodes", "connections", "samples"]
    if schema_version == "0.1.0":
        allowed.append("output")
    elif schema_version == "0.3.0":
        allowed.append("samples")
    elif schema_version != "0.2.0":
        problems.append(diagnostic(
            INVALID_SCHEMA,
            f"{path}.schemaVersion must be 0.1.0, 0.2.0 or 0.3.0.",
            f"{path}.schemaVersion",
        ))
        return problems
    problems.extend(_extra_keys(value, allowed, path))
    if schema_version != "0.3.0" and "samples" in value:
        problems.append(diagnostic(
            INVALID_SCHEMA,
            f"{path}.samples requires schemaVersion 0.3.0; an earlier reader would silently drop the material.",
            f"{path}.samples",
        ))
    inputs = value.get("inputs")
    outputs = value.get("outputs")
    parameters = value.get("parameters")
    nodes = value.get("nodes")
    connections = value.get("connections")
    if (not isinstance(inputs, list) or not isinstance(outputs, list) or not isinstance(parameters, list)
            or not isinstance(nodes, list) or not isinstance(connections, list)):
        if not isinstance(inputs, list):
            problems.append(diagnostic(INVALID_SCHEMA, f"{path}.inputs is missing.", f"{path}.inputs"))
        if not isinstance(outputs, list):
            problems.append(diagnostic(INVALID_SCHEMA, f"{path}.outputs is missing.", f"{path}.outputs"))
        if not isinstance(parameters, list):
            problems.append(diagnostic(INVALID_SCHEMA, f"{path}.parameters is missing.", f"{path}.parameters"))
        if not isinstance(nodes, list):
            problems.append(diagnostic(INVALID_SCHEMA, f"{path}.nodes is missing.", f"{path}.nodes"))
        if not isinstance(connections, list):
            problems.append(diagnostic(INVALID_SCHEMA, f"{path}.connections is missing.", f"{path}.connections"))
        return problems
    for index, port in enumerate(inputs):
        port_path = f"{path}.inputs[{index}]"
        if not is_record(port):
            problems.append(diagnostic(INVALID_SCHEMA, f"{port_path} is not an object.", port_path))
            continue
        if schema_version == "0.1.0":
            problems.extend(_extra_keys(port, LEGACY_PORT_KEYS, port_path))
            continue
        problems.extend(_extra_keys(port, INPUT_PORT_KEYS, port_path))
        targets = port.get("targets")
        if not isinstance(targets, list):
            problems.append(diagnostic(INVALID_SCHEMA, f"{port_path}.targets is missing.", f"{port_path}.targets"))
        else:
            for target_index, target in enumerate(targets):
                target_path = f"{port_path}.targets[{target_index}]"
                if not is_record(target):
                    problems.append(diagnostic(INVALID_SCHEMA, f"{target_path} is not an object.", target_path))
                    continue
                problems.extend(_check_endpoint_shape(target, target_path))
    for index, port in enumerate(outputs):
        port_path = f"{path}.outputs[{index}]"
        if not is_record(port):
            problems.append(diagnostic(INVALID_SCHEMA, f"{port_path} is not an object.", port_path))
            continue
        if schema_version == "0.1.0":
            problems.extend(_extra_keys(port, LEGACY_PORT_KEYS, port_path))
            continue
        problems.extend(_extra_keys(port, OUTPUT_PORT_KEYS, port_path))
        problems.extend(_check_endpoint_shape(port.get("source", _UNDEFINED), f"{port_path}.source"))
    for index, parameter in enumerate(parameters):
        parameter_path = f"{path}.parameters[{index}]"
        if not is_record(parameter):
            problems.append(diagnostic(INVALID_SCHEMA, f"{parameter_path} is not an object.", parameter_path))
            continue
        problems.extend(_extra_keys(parameter, PARAMETER_KEYS, parameter_path))
        if not isinstance(parameter.get("targets"), list):
            problems.append(diagnostic(INVALID_SCHEMA, f"{parameter_path}.targets is missing.", f"{parameter_path}.targets"))
    for index, node in enumerate(nodes):
        node_path = f"{path}.nodes[{index}]"
        if not is_record(node):
            problems.append(diagnostic(INVALID_SCHEMA, f"{node_path} is not an object.", node_path))
            continue
        problems.extend(_extra_keys(node, NODE_KEYS, node_path))
        if not is_record(node.get("parameters")):
            problems.append(diagnostic(INVALID_SCHEMA, f"{node_path}.parameters is missing.", f"{node_path}.parameters"))
    for index, connection in enumerate(connections):
        connection_path = f"{path}.connections[{index}]"
        if not is_record(connection):
            problems.append(diagnostic(INVALID_SCHEMA, f"{connection_path} is not an object.", connection_path))
            continue
        problems.extend(_extra_keys(connection, CONNECTION_KEYS, connection_path))
        problems.extend(_check_endpoint_shape(connection.get("from", _UNDEFINED), f"{connection_path}.from"))
        problems.extend(_check_endpoint_shape(connection.get("to", _UNDEFINED), f"{connection_path}.to"))
    if schema_version == "0.3.0" and "samples" in value:
        samples = value["samples"]
        if not isinstance(samples, list):
            problems.append(diagnostic(INVALID_SCHEMA, f"{path}.samples is not an array.", f"{path}.samples"))
        else:
            for index, sample in enumerate(samples):
                sample_path = f"{path}.samples[{index}]"
                if not is_record(sample):
                    problems.append(diagnostic(INVALID_SCHEMA, f"{sample_path} is not an object.", sample_path))
                    continue
                problems.extend(_extra_keys(sample, SAMPLE_KEYS, sample_path))
                local_node_id = sample.get("localNodeId")
                if not isinstance(local_node_id, str) or len(local_node_id) == 0:
                    problems.append(diagnostic(INVALID_SCHEMA, f"{sample_path}.localNodeId is missing.", f"{sample_path}.localNodeId"))
                if "assetId" in sample and not is_subgraph_sample_asset_id(sample["assetId"]):
                    problems.append(diagnostic(INVALID_SCHEMA, f"{sample_path}.assetId is not a content identity.", f"{sample_path}.assetId"))
    if schema_version == "0.1.0":
        problems.extend(_check_endpoint_shape(value.get("output", _UNDEFINED), f"{path}.output"))
    return problems


def _raw_read(record: dict) -> dict:
    problems: list = []
    problems.extend(_extra_keys(record, PROJECT_KEYS, ""))
    problems.extend(graph_shape_diagnostics(record.get("graph", _UNDEFINED)))
    layout = _read_layout(record.get("layout", _UNDEFINED))
    problems.extend(layout["problems"])
    node_names = _read_node_names(record.get("nodeNames", _UNDEFINED))
    problems.extend(node_names["problems"])
    sample_bindings = _read_sample_bindings(record.get("sampleBindings", _UNDEFINED))
    problems.extend(sample_bindings["problems"])
    assets = _read_assets(record.get("assets", _UNDEFINED))
    problems.extend(assets["problems"])
    definition_layouts = _read_definition_layouts(record.get("definitionLayouts", _UNDEFINED))
    problems.extend(definition_layouts["problems"])
    definitions_value = record.get("subgraphDefinitions")
    if not isinstance(definitions_value, list):
        problems.append(diagnostic(INVALID_SCHEMA, "V4 project is missing subgraphDefinitions.", "subgraphDefinitions"))
    else:
        for index, definition in enumerate(definitions_value):
            problems.extend(_check_definition_shape(definition, f"subgraphDefinitions[{index}]"))
    if problems:
        first = problems[0]
        return failure(first["code"], first["message"], first.get("path"))
    project = {
        "format": "anae-project",
        "fileVersion": 4,
        "graph": record["graph"],
        "layout": layout["layout"],
        "nodeNames": node_names["names"],
        "sampleBindings": sample_bindings["bindings"],
        "assets": assets["assets"],
        "subgraphDefinitions": record["subgraphDefinitions"],
    }
    layouts = definition_layouts.get("layouts")
    if layouts is not None and len(layouts) > 0:
        project["definitionLayouts"] = layouts
    return ok({"project": project, "diagnostics": []})


# ---------------------------------------------------------------------------
# Public read path.
# ---------------------------------------------------------------------------


def parse_v4_project(text: str, modules: Optional[Sequence[dict]] = None) -> dict:
    """Read one approved v4 project and return ``Result[ProjectReadResult]``."""

    detection = detect_project_file(text)
    if detection["kind"] != "v4":
        return _boundary_failure(detection)
    try:
        value = json.loads(text)
    except (ValueError, TypeError):
        return failure(INVALID_SCHEMA, "The v4 project is not valid JSON.")
    if not is_record(value):
        return failure(INVALID_SCHEMA, "The v4 project must be an object.")
    value = normalize_numbers(value)
    raw = _raw_read(value)
    if not raw.get("ok"):
        return raw
    read_project = raw["value"]["project"]
    read_definitions = read_project["subgraphDefinitions"]
    all_modules = modules_with_definitions(modules, read_definitions) if modules is not None else None
    for index, definition in enumerate(read_definitions):
        try:
            validation = validate_subgraph_definition(definition, all_modules, read_definitions)
        except Exception as error:  # mirrors the TypeScript catch-all
            validation = failure(
                INVALID_SCHEMA,
                f"Definition {_js_string(definition.get('id') if is_record(definition) else _UNDEFINED)} "
                f"is malformed: {error or 'unreadable'}.",
            )
        if not validation.get("ok"):
            error = validation["error"]
            return failure(error["code"], error["message"], f"subgraphDefinitions[{index}]")
    definition_formats = _provenance_from_definitions(read_definitions)
    project = {
        **read_project,
        "subgraphDefinitions": normalize_document_definitions(read_definitions),
    }
    if definition_formats is not None:
        project["definitionFormats"] = definition_formats
    definitions = project["subgraphDefinitions"]
    document = v4_project_to_document(project)
    metadata = document_metadata_diagnostics(document)
    if metadata:
        first = metadata[0]
        return failure(first["code"], first["message"], first.get("path"))
    if all_modules is not None:
        document_problems = subgraph_document_diagnostics(document, modules if modules is not None else [])
        if document_problems:
            first = document_problems[0]
            return failure(first["code"], first["message"], first.get("path"))
    embedded = {asset.get("assetId") for asset in project["assets"] if is_record(asset)}
    diagnostics: list = []
    for index, definition in enumerate(definitions):
        for sample_index, sample in enumerate(_sample_bindings_of(definition)):
            if "assetId" not in sample or sample["assetId"] in embedded:
                continue
            diagnostics.append(diagnostic(
                INVALID_SCHEMA,
                f"Definition {_js_string(definition.get('id'))}@{_js_string(definition.get('version'))} "
                f"sample {_js_string(sample.get('localNodeId'))} references asset "
                f"{_js_string(sample['assetId'])}, which the file does not embed. Keep the file and "
                "report the missing material when opening or rendering.",
                f"subgraphDefinitions[{index}].samples[{sample_index}].assetId",
            ))
    return ok({"project": _clone(project), "diagnostics": diagnostics})


# ---------------------------------------------------------------------------
# Definition catalog and provenance.
# ---------------------------------------------------------------------------


_NORMALIZED_DEFINITION_KEYS = (
    "schemaVersion", "id", "version", "description", "inputs", "outputs",
    "parameters", "nodes", "connections",
)


def normalize_document_definition(definition: dict) -> dict:
    """Canonical public-document form of one definition read from a v4 file."""

    if definition.get("schemaVersion") == "0.1.0":
        normalized = normalize_subgraph_definition(definition)
        # The accepted TypeScript normalizer builds the canonical object in this
        # exact member order. JSON object order is not part of the contract, but
        # reproducing it keeps serializeV4Project() text byte-identical with the
        # TypeScript baseline.
        return {
            key: normalized[key]
            for key in _NORMALIZED_DEFINITION_KEYS
            if key in normalized
        }
    return definition


def normalize_document_definitions(definitions: Sequence[dict]) -> list:
    """Normalize every definition of a document to the canonical public form."""

    return [normalize_document_definition(definition) for definition in definitions]


def _normalized_document(document: dict) -> dict:
    normalized = dict(document)
    normalized["subgraphDefinitions"] = normalize_document_definitions(
        _as_list(document.get("subgraphDefinitions")),
    )
    return normalized


def _provenance_from_definitions(definitions: Sequence[dict]) -> Optional[dict]:
    formats: dict = {}
    for raw in definitions:
        if _stable_json(normalize_document_definition(raw)) == _stable_json(raw):
            continue
        formats[definition_format_key(raw)] = {
            "schemaVersion": raw.get("schemaVersion"),
            "rawDefinition": _clone(raw),
        }
    return formats if formats else None


def _patch_preserved_definition(raw: dict, runtime: dict) -> Optional[dict]:
    if raw.get("id") != runtime.get("id") or raw.get("version") != runtime.get("version"):
        return None
    draft = _clone(raw)
    if "description" in runtime:
        draft["description"] = runtime["description"]
    else:
        draft.pop("description", None)
    if raw.get("schemaVersion") != "0.1.0":
        runtime_record = runtime
        for direction in ("inputs", "outputs"):
            raw_ports = draft.get(direction)
            raw_ports = raw_ports if isinstance(raw_ports, list) else []
            runtime_ports = runtime_record.get(direction)
            runtime_ports = runtime_ports if isinstance(runtime_ports, list) else []
            updated_ports: list = []
            for port in raw_ports:
                match = None
                for candidate in runtime_ports:
                    if is_record(candidate) and is_record(port) and candidate.get("id") == port.get("id"):
                        match = candidate
                        break
                if match is None:
                    updated_ports.append(port)
                    continue
                updated = _js_spread(port)
                if "displayName" not in match:
                    updated.pop("displayName", None)
                else:
                    updated["displayName"] = match["displayName"]
                if "description" not in match:
                    updated.pop("description", None)
                else:
                    updated["description"] = match["description"]
                updated_ports.append(updated)
            draft[direction] = updated_ports
    if _stable_json(normalize_document_definition(draft)) == _stable_json(runtime):
        return draft
    return None


def preserved_definitions(document: dict) -> list:
    """Definitions as they should be written: original file shape or canonical."""

    formats_value = document.get("definitionFormats")
    formats = formats_value if isinstance(formats_value, dict) else {}
    result: list = []
    for runtime in _as_list(document.get("subgraphDefinitions")):
        format_entry = formats.get(definition_format_key(runtime)) if is_record(runtime) else None
        if format_entry is None:
            result.append(normalize_document_definition(runtime))
            continue
        raw = _clone(format_entry.get("rawDefinition"))
        if _stable_json(normalize_document_definition(raw)) == _stable_json(runtime):
            result.append(raw)
            continue
        patched = _patch_preserved_definition(raw, runtime)
        result.append(patched if patched is not None else normalize_document_definition(runtime))
    return result


def migrate_document_definitions(document: dict) -> dict:
    """Drop the in-memory provenance and write every definition canonically."""

    rest = {key: value for key, value in document.items() if key != "definitionFormats"}
    rest["subgraphDefinitions"] = normalize_document_definitions(
        _as_list(document.get("subgraphDefinitions")),
    )
    return rest


def v4_project_to_document(project: dict) -> dict:
    """The authored part of a v4 project plus original-shape provenance."""

    definition_layouts = project.get("definitionLayouts")
    project_definitions = _as_list(project.get("subgraphDefinitions"))
    formats_value = project.get("definitionFormats")
    formats = formats_value if formats_value is not None else _provenance_from_definitions(project_definitions)
    document = {
        "graph": _clone(project.get("graph")),
        "subgraphDefinitions": _clone(normalize_document_definitions(project_definitions)),
        "assets": _clone(_as_list(project.get("assets"))),
        "layout": _clone(_nullish(project.get("layout"), {})),
        "nodeNames": _clone(_nullish(project.get("nodeNames"), {})),
        "sampleBindings": _clone(_nullish(project.get("sampleBindings"), {})),
    }
    if formats is not None:
        document["definitionFormats"] = _clone(formats)
    if definition_layouts is not None and len(_js_object_keys(definition_layouts)) > 0:
        document["definitionLayouts"] = _clone(definition_layouts)
    return document


def _metadata_of(document: dict) -> dict:
    return {
        "layout": _clone(_nullish(document.get("layout"), {})),
        "nodeNames": _clone(_nullish(document.get("nodeNames"), {})),
        "sampleBindings": _clone(_nullish(document.get("sampleBindings"), {})),
    }


def document_to_v4_project(document: dict) -> dict:
    """Assemble the wrapper value for a file; provenance never enters the file."""

    definition_layouts = document.get("definitionLayouts")
    project = {
        "format": "anae-project",
        "fileVersion": 4,
        "graph": _clone(document.get("graph")),
        **_metadata_of(document),
        "assets": _clone(_nullish(document.get("assets"), [])),
        "subgraphDefinitions": _clone(preserved_definitions(document)),
    }
    if definition_layouts is not None and len(_js_object_keys(definition_layouts)) > 0:
        project["definitionLayouts"] = _clone(definition_layouts)
    return project


def serialize_v4_project(document: dict, modules: Optional[Sequence[dict]] = None) -> dict:
    """Serialize one authored document as the approved v4 wrapper text."""

    canonical = _normalized_document(document)
    project = document_to_v4_project(canonical)
    layout_problems = _read_definition_layouts(
        document.get("definitionLayouts", _UNDEFINED),
    )["problems"]
    if layout_problems:
        first = layout_problems[0]
        return failure(first["code"], first["message"], first.get("path"))
    for index, definition in enumerate(project["subgraphDefinitions"]):
        shape_problems = _check_definition_shape(definition, f"subgraphDefinitions[{index}]")
        if shape_problems:
            first = shape_problems[0]
            return failure(first["code"], first["message"], first.get("path"))
    if modules is not None:
        validation = validate_subgraph_document(canonical, modules, {"requireEmbeddedAssets": True})
        if not validation.get("ok"):
            return validation
    else:
        graph_problems = graph_shape_diagnostics(canonical.get("graph"))
        if graph_problems:
            first = graph_problems[0]
            return failure(first["code"], first["message"], first.get("path"))
        for index, definition in enumerate(canonical.get("subgraphDefinitions") or []):
            shape_problems = _check_definition_shape(definition, f"subgraphDefinitions[{index}]")
            if shape_problems:
                first = shape_problems[0]
                return failure(first["code"], first["message"], first.get("path"))
            try:
                validation = validate_subgraph_definition(definition, None, canonical["subgraphDefinitions"])
            except Exception as error:  # mirrors the TypeScript catch-all
                validation = failure(
                    INVALID_SCHEMA,
                    f"Definition {_js_string(definition.get('id') if is_record(definition) else _UNDEFINED)} "
                    f"is malformed: {error or 'unreadable'}.",
                )
            if not validation.get("ok"):
                error = validation["error"]
                return failure(error["code"], error["message"], f"subgraphDefinitions[{index}]")
        metadata = document_metadata_diagnostics(canonical)
        if metadata:
            first = metadata[0]
            return failure(first["code"], first["message"], first.get("path"))
        embedded = {asset.get("assetId") for asset in project["assets"] if is_record(asset)}
        for index, definition in enumerate(canonical.get("subgraphDefinitions") or []):
            for sample_index, sample in enumerate(_sample_bindings_of(definition)):
                if "assetId" not in sample or sample["assetId"] in embedded:
                    continue
                return failure(
                    INVALID_SCHEMA,
                    f"Definition {_js_string(definition.get('id'))}@{_js_string(definition.get('version'))} "
                    f"sample {_js_string(sample.get('localNodeId'))} needs embedded asset "
                    f"{_js_string(sample['assetId'])}; saving without it would drop the material.",
                    f"subgraphDefinitions[{index}].samples[{sample_index}].assetId",
                )
    return ok(_json_pretty(project))


# ---------------------------------------------------------------------------
# Sample closure and resolution.
# ---------------------------------------------------------------------------


def project_sample_closure(project: dict) -> list:
    """Every definition-local sample slot the file must be able to resolve."""

    entries: list = []
    seen: set = set()
    for definition in _as_list(project.get("subgraphDefinitions")):
        if not is_record(definition):
            continue
        for sample in _sample_bindings_of(definition):
            if not is_record(sample) or "assetId" not in sample:
                continue
            asset_id = sample["assetId"]
            key = (
                _js_string(asset_id),
                f"{_js_string(definition.get('id'))}@{_js_string(definition.get('version'))}",
                _js_string(sample.get("localNodeId")),
            )
            if key in seen:
                continue
            seen.add(key)
            entries.append({
                "assetId": asset_id,
                "definitionId": definition.get("id"),
                "definitionVersion": definition.get("version"),
                "localNodeId": sample.get("localNodeId"),
            })
    return entries


def project_definition_facts(project: dict) -> list:
    """Facts for one definition in a v4 project (thin wrapper for consumers)."""

    return [definition_facts_of(definition) for definition in _as_list(project.get("subgraphDefinitions"))]


def _asset_metadata(asset: dict) -> dict:
    """Comparable metadata of one resolved asset (never the sample payload)."""

    channels = asset.get("channels")
    return {
        "assetId": asset.get("assetId"),
        "handle": asset.get("handle"),
        "name": asset.get("name"),
        "sampleRate": asset.get("sampleRate"),
        "durationSeconds": asset.get("durationSeconds"),
        "channelCount": len(channels) if isinstance(channels, (list, tuple)) else 0,
    }


def resolve_v4_project_assets(project: dict, options: Optional[Mapping[str, Any]] = None) -> dict:
    """Decode the embedded material of one v4 project into session handles."""

    options = options or {}
    by_declared_id: dict = {}
    by_content_id: dict = {}
    assets: list = []
    start_handle = options.get("startHandle")
    next_handle = 1 if start_handle is None else start_handle
    decode: Optional[Callable[[dict, bytes], dict]] = options.get("decode")
    for index, asset in enumerate(_as_list(project.get("assets"))):
        path = f"assets[{index}]"
        if not is_record(asset):
            return failure(INVALID_SCHEMA, "Project asset is not an object.", path)
        bytes_result = _decode_base64(asset.get("bytes"))
        if not bytes_result.get("ok"):
            error = bytes_result["error"]
            return failure(error["code"], error["message"], f"{path}.bytes")
        is_wav = asset.get("mimeType") in ("audio/wav", "audio/x-wav")
        if decode is not None:
            decoded = decode(asset, bytes_result["value"])
        elif is_wav:
            wav = _decode_pcm16_wav(bytes_result["value"])
            if not wav.get("ok"):
                error = wav["error"]
                return failure(error["code"], f"{_js_string(asset.get('name'))}: {error['message']}", f"{path}.bytes")
            decoded = ok({
                "sampleRate": wav["value"]["sampleRate"],
                "durationSeconds": wav["value"]["durationSeconds"],
                "channels": wav["value"]["channels"],
            })
        else:
            return failure(
                UNSUPPORTED_CAPABILITY,
                f"Asset {_js_string(asset.get('assetId'))} ({_js_string(asset.get('mimeType'))}) is not "
                "PCM16 WAV; the public decoder needs the host to decode it and pass the result "
                "through options.decode.",
                f"{path}.mimeType",
            )
        if not decoded.get("ok"):
            return decoded
        existing = by_content_id.get(asset.get("assetId"))
        if existing is None:
            resolved = {
                "assetId": asset.get("assetId"),
                "handle": next_handle,
                "name": asset.get("name"),
                "sampleRate": decoded["value"].get("sampleRate"),
                "durationSeconds": decoded["value"].get("durationSeconds"),
                "channels": decoded["value"].get("channels"),
            }
            next_handle += 1
        else:
            resolved = existing
        by_declared_id[asset.get("assetId")] = resolved
        if existing is None:
            by_content_id[asset.get("assetId")] = resolved
            assets.append(resolved)
    return ok({"byDeclaredId": by_declared_id, "byContentId": by_content_id, "assets": assets})


def resolve_v4_project_samples(project: dict, resolved_assets: Mapping[Any, dict]) -> dict:
    """Mirror the approved editor resolution rules for one v4 project."""

    by_content_id = {
        asset.get("assetId"): asset for asset in resolved_assets.values() if is_record(asset)
    }

    def resolve_asset(declared_id: Any) -> Optional[dict]:
        asset = resolved_assets.get(declared_id)
        if asset is not None:
            return asset
        return by_content_id.get(declared_id)

    bindings: dict = {}
    resolved_bindings: dict = {}
    missing_binding: Optional[str] = None
    graph = project.get("graph") if is_record(project.get("graph")) else {}
    project_bindings_value = project.get("sampleBindings")
    project_bindings = project_bindings_value if isinstance(project_bindings_value, dict) else {}
    nodes: list = []
    for node in _as_list(graph.get("nodes")):
        if not is_record(node) or node.get("moduleId") != "anae.sample-player":
            nodes.append(node)
            continue
        node_id = node.get("id")
        binding = project_bindings.get(node_id) if is_record(project_bindings) else None
        if binding is None:
            nodes.append(node)
            continue
        asset = resolve_asset(binding.get("assetId"))
        if asset is None:
            missing_binding = f"{_js_string(node_id)} references missing asset {_js_string(binding.get('assetId'))}"
            nodes.append(node)
            continue
        binding_name = binding.get("name")
        resolved_bindings[node_id] = {
            "assetId": asset.get("assetId"),
            "name": binding_name if isinstance(binding_name, str) and len(binding_name) > 0 else asset.get("name"),
            "sampleRate": asset.get("sampleRate"),
            "durationSeconds": asset.get("durationSeconds"),
            "channels": len(asset.get("channels")) if isinstance(asset.get("channels"), (list, tuple)) else 0,
        }
        bindings[node_id] = asset
        parameters = dict(node["parameters"]) if is_record(node.get("parameters")) else {}
        parameters["sampleId"] = asset.get("handle")
        nodes.append({**node, "parameters": parameters})

    definition_sample_assets: dict = {}
    sample_handles: dict = {}
    missing_internal_samples: list = []
    remapped_definitions: list = []
    for definition in _as_list(project.get("subgraphDefinitions")):
        if not is_record(definition):
            remapped_definitions.append(definition)
            continue
        samples = _sample_bindings_of(definition)
        if len(samples) == 0:
            remapped_definitions.append(definition)
            continue
        remapped: list = []
        changed = False
        for sample in samples:
            if not is_record(sample) or "assetId" not in sample:
                remapped.append(sample)
                continue
            asset = resolve_asset(sample["assetId"])
            if asset is None:
                if sample["assetId"] not in missing_internal_samples:
                    missing_internal_samples.append(sample["assetId"])
                remapped.append(sample)
                continue
            definition_sample_assets[asset.get("assetId")] = asset
            key = (
                f"{_js_string(definition.get('id'))}@{_js_string(definition.get('version'))}"
                f"\u0000{_js_string(sample.get('localNodeId'))}"
            )
            sample_handles[key] = asset.get("handle")
            if asset.get("assetId") == sample["assetId"]:
                remapped.append(sample)
            else:
                changed = True
                remapped.append({**sample, "assetId": asset.get("assetId")})
        if not changed:
            remapped_definitions.append(definition)
        else:
            remapped_definitions.append({**definition, "samples": remapped})

    usage = {
        "nodes": nodes,
        "bindings": bindings,
        "resolvedBindings": resolved_bindings,
        "remappedDefinitions": remapped_definitions,
        "definitionSampleAssets": definition_sample_assets,
        "sampleHandles": sample_handles,
        "missingInternalSamples": missing_internal_samples,
    }
    if missing_binding is not None:
        usage["missingBinding"] = missing_binding
    return usage


__all__ = [
    "MAX_PROJECT_ASSET_BYTES",
    "definition_format_key",
    "detect_project_file",
    "document_to_v4_project",
    "is_v4_project_text",
    "migrate_document_definitions",
    "normalize_document_definition",
    "normalize_document_definitions",
    "parse_v4_project",
    "preserved_definitions",
    "project_definition_facts",
    "project_sample_closure",
    "resolve_v4_project_assets",
    "resolve_v4_project_samples",
    "serialize_v4_project",
    "v4_project_to_document",
]
