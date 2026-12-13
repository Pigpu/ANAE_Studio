"""Three-entry acceptance checks (M2.5-10i, hardened in 10k).

Every check validates the evidence structure first and then compares an explicit
set of required entries. A missing entry or field is reported as ``MISSING`` with
the exact entry/field path; it never silently shrinks the comparison or counts as
a pass. The verifier and its negative tests share these functions.

Record shape (one project)::

    name, editKind ("graph-command" | "document-edit"), expectedDefinitionEdits,
    edit, options,
    studioOpened / studioEdited / studioBeforeSave / studioReopened,
    http, sdk, studioSaved, saved, download

Session entries carry ``sessionRevision``; reopened entries carry ``revision``.
All entries carry graph, definitions, definitionLayouts, metadata, assets,
wavSha256, frames and channels.

Contract semantics used here (docs/contracts/core-sdk.md, anae-http-api.md):

* ``graphRevision`` is persisted in the v4 project file and is identical in the
  Studio edit session, the reopened Studio session, HTTP, SDK and the file.
* ``definitionRevision`` is session-local: it advances only on document edits,
  resets to 0 when a project is reopened and is not written to the file.
* Assets are content-addressed: the content digest is the identity evidence,
  not the name or the path.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

PASS = "PASS"
FAIL = "FAIL"
MISSING = "MISSING"

GRAPH_KEYS_IGNORED = ("revision",)
SHA256_PATTERN = re.compile(r"^[0-9a-f]{64}$")

SESSION_ENTRIES = ("studioOpened", "studioEdited", "studioBeforeSave", "studioReopened")
REOPENED_ENTRIES = ("studioReopened", "http", "sdk")
COMPARED_ENTRIES = ("studioEdited", "studioReopened", "http", "sdk")


def canonical(value: Any) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False)


def graph_content(graph: Any) -> Any:
    if not isinstance(graph, Mapping):
        return None
    return {key: value for key, value in graph.items() if key not in GRAPH_KEYS_IGNORED}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def is_int(value: Any, *, minimum: int = 0) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value >= minimum


def is_sha256(value: Any) -> bool:
    return isinstance(value, str) and SHA256_PATTERN.match(value) is not None


@dataclass
class Check:
    name: str
    status: str
    detail: str
    required: bool = True

    @property
    def ok(self) -> bool:
        return self.status == PASS


@dataclass
class ProjectReport:
    name: str
    checks: List[Check] = field(default_factory=list)
    data: Dict[str, Any] = field(default_factory=dict)

    def add(self, name: str, status: str, detail: str, required: bool = True) -> None:
        self.checks.append(Check(name, status, detail, required))

    @property
    def ok(self) -> bool:
        return all(check.ok or not check.required for check in self.checks)

    def failures(self) -> List[Check]:
        return [check for check in self.checks if check.required and not check.ok]


# ---------------------------------------------------------------------------
# evidence structure
# ---------------------------------------------------------------------------

ASSET_FIELDS = ("assetId", "name", "mimeType", "bytesLength", "contentSha256")


def _validate_asset(asset: Any) -> List[str]:
    problems: List[str] = []
    if not isinstance(asset, Mapping):
        return ["asset is not an object"]
    if not isinstance(asset.get("assetId"), str) or not asset.get("assetId"):
        problems.append("assetId missing")
    if not isinstance(asset.get("name"), str):
        problems.append("name missing")
    if not isinstance(asset.get("mimeType"), str):
        problems.append("mimeType missing")
    if not is_int(asset.get("bytesLength")):
        problems.append("bytesLength missing or invalid")
    if not is_sha256(asset.get("contentSha256")):
        problems.append("contentSha256 missing or not a sha256")
    return problems


def _validate_entry(label: str, entry: Any, *, session: bool) -> List[str]:
    problems: List[str] = []
    if not isinstance(entry, Mapping):
        return [f"{label} missing"]
    graph = entry.get("graph")
    if not isinstance(graph, Mapping):
        problems.append(f"{label}.graph missing")
    else:
        for key, kind in (("nodes", list), ("connections", list), ("layers", list),
                          ("seed", int)):
            if not isinstance(graph.get(key), kind):
                problems.append(f"{label}.graph.{key} missing or invalid")
        if not isinstance(graph.get("graphId"), str):
            problems.append(f"{label}.graph.graphId missing")
    if not isinstance(entry.get("definitions"), list):
        problems.append(f"{label}.definitions missing")
    if not isinstance(entry.get("definitionLayouts"), dict):
        problems.append(f"{label}.definitionLayouts missing")
    if not isinstance(entry.get("metadata"), dict):
        problems.append(f"{label}.metadata missing")
    assets = entry.get("assets")
    if not isinstance(assets, list):
        problems.append(f"{label}.assets missing")
    else:
        for index, asset in enumerate(assets):
            for problem in _validate_asset(asset):
                problems.append(f"{label}.assets[{index}].{problem}")
    if not is_sha256(entry.get("wavSha256")):
        problems.append(f"{label}.wavSha256 missing or not a sha256")
    if not is_int(entry.get("frames")):
        problems.append(f"{label}.frames missing or invalid")
    if not is_int(entry.get("channels"), minimum=1):
        problems.append(f"{label}.channels missing or invalid")
    revision = entry.get("sessionRevision") if session else entry.get("revision")
    revision_label = f"{label}.sessionRevision" if session else f"{label}.revision"
    if not isinstance(revision, Mapping):
        problems.append(f"{revision_label} missing")
    else:
        if not is_int(revision.get("graphRevision")):
            problems.append(f"{revision_label}.graphRevision missing or invalid")
        if not is_int(revision.get("definitionRevision")):
            problems.append(f"{revision_label}.definitionRevision missing or invalid")
        if not session and not isinstance(revision.get("graphId"), str):
            problems.append(f"{revision_label}.graphId missing")
    return problems


def validate_evidence(project: Mapping[str, Any]) -> List[str]:
    """Structural problems of one project record (empty means complete)."""

    problems: List[str] = []
    name = project.get("name")
    if not isinstance(name, str) or not name:
        problems.append("name missing")
    if project.get("editKind") not in ("graph-command", "document-edit"):
        problems.append("editKind missing or unknown")
    if not is_int(project.get("expectedDefinitionEdits")):
        problems.append("expectedDefinitionEdits missing or invalid")
    options = project.get("options")
    if not isinstance(options, Mapping):
        problems.append("options missing")
    else:
        for key, kind in (("durationSeconds", (int, float)), ("sampleRate", int),
                          ("channels", int), ("blockFrames", int), ("seed", int)):
            if not isinstance(options.get(key), kind):
                problems.append(f"options.{key} missing or invalid")
    if not isinstance(project.get("edit"), Mapping):
        problems.append("edit missing")
    for label in SESSION_ENTRIES:
        problems.extend(_validate_entry(label, project.get(label), session=True))
    for label in ("http", "sdk"):
        problems.extend(_validate_entry(label, project.get(label), session=False))
    saved = project.get("saved")
    if not isinstance(saved, Mapping):
        problems.append("saved missing")
    else:
        if not is_sha256(saved.get("sha256")):
            problems.append("saved.sha256 missing or not a sha256")
        if not is_sha256(saved.get("pageSha256")):
            problems.append("saved.pageSha256 missing or not a sha256")
        if not is_int(saved.get("bytes"), minimum=1):
            problems.append("saved.bytes missing or invalid")
        if not isinstance(saved.get("project"), Mapping):
            problems.append("saved.project missing")
        revision = saved.get("revision")
        if not isinstance(revision, Mapping) or not is_int(revision.get("graphRevision")):
            problems.append("saved.revision.graphRevision missing or invalid")
        if not isinstance(saved["project"].get("graph"), Mapping):
            problems.append("saved.project.graph missing")
        if not isinstance(saved["project"].get("subgraphDefinitions"), list):
            problems.append("saved.project.subgraphDefinitions missing")
        if not isinstance(saved["project"].get("layout", {}), Mapping):
            problems.append("saved.project.layout invalid")
        if "definitionLayouts" in saved["project"] \
                and not isinstance(saved["project"]["definitionLayouts"], Mapping):
            problems.append("saved.project.definitionLayouts invalid")
        if not isinstance(saved.get("assets"), list):
            problems.append("saved.assets missing")
        else:
            for index, asset in enumerate(saved.get("assets") or []):
                for problem in _validate_asset(asset):
                    problems.append(f"saved.assets[{index}].{problem}")
    download = project.get("download")
    if not isinstance(download, Mapping):
        problems.append("download missing")
    else:
        if not is_sha256(download.get("sha256")):
            problems.append("download.sha256 missing or not a sha256")
        if not is_int(download.get("bytes"), minimum=1):
            problems.append("download.bytes missing or invalid")
    return problems


# ---------------------------------------------------------------------------
# per-field views
# ---------------------------------------------------------------------------


def asset_view(assets: Any) -> List[Dict[str, Any]]:
    view: List[Dict[str, Any]] = []
    for asset in assets or []:
        if not isinstance(asset, Mapping):
            continue
        view.append({key: asset.get(key) for key in ASSET_FIELDS})
    return sorted(view, key=lambda entry: str(entry["assetId"]))


def assets_by_id(assets: Any) -> Dict[str, Dict[str, Any]]:
    return {str(asset["assetId"]): asset for asset in asset_view(assets)}


def definition_view(definitions: Any) -> List[Any]:
    return sorted(
        (dict(definition) for definition in definitions or [] if isinstance(definition, Mapping)),
        key=lambda definition: f"{definition.get('id')}@{definition.get('version')}",
    )


def metadata_view(metadata: Any) -> Dict[str, Any]:
    metadata = metadata if isinstance(metadata, Mapping) else {}
    return {
        "layout": metadata.get("layout"),
        "nodeNames": metadata.get("nodeNames"),
        "sampleBindings": metadata.get("sampleBindings"),
    }


def revision_of(project: Mapping[str, Any], label: str) -> Optional[Mapping[str, Any]]:
    entry = project.get(label)
    if not isinstance(entry, Mapping):
        return None
    revision = entry.get("sessionRevision") if label in SESSION_ENTRIES else entry.get("revision")
    return revision if isinstance(revision, Mapping) else None


def _sample_references(metadata: Any, definitions: Any) -> Dict[str, Any]:
    references: Dict[str, Any] = {}
    if isinstance(metadata, Mapping):
        bindings = metadata.get("sampleBindings")
        if isinstance(bindings, Mapping):
            references["bindings"] = {
                str(node_id): str(binding.get("assetId"))
                for node_id, binding in bindings.items()
                if isinstance(binding, Mapping)
            }
    slots: Dict[str, List[str]] = {}
    for definition in definitions or []:
        if not isinstance(definition, Mapping):
            continue
        key = f"{definition.get('id')}@{definition.get('version')}"
        samples = definition.get("samples") or []
        if isinstance(samples, list) and samples:
            slots[key] = sorted(str(sample.get("assetId")) for sample in samples
                                if isinstance(sample, Mapping))
    references["definitionSamples"] = slots
    return references


# ---------------------------------------------------------------------------
# comparisons
# ---------------------------------------------------------------------------


def _comparison(report: ProjectReport, name: str, label: str,
                entries: Sequence[Tuple[str, Any]]) -> None:
    """All expected entries must be present and equal; missing is MISSING."""

    missing = [entry_label for entry_label, value in entries if value is None]
    if missing:
        report.add(name, MISSING, f"{label}: missing entries {missing}")
        return
    first_label, first = entries[0]
    first_text = canonical(first)
    differing = [entry_label for entry_label, value in entries
                 if canonical(value) != first_text]
    if differing:
        report.add(name, FAIL, f"{label}: {differing} differ from {first_label}")
    else:
        report.add(name, PASS, f"{label}: {len(entries)} entries identical")


def _entry_value(project: Mapping[str, Any], label: str, getter) -> Any:
    entry = project.get(label)
    return getter(entry) if isinstance(entry, Mapping) else None


def evaluate_project(project: Mapping[str, Any]) -> ProjectReport:
    report = ProjectReport(name=str(project.get("name", "?")))

    # 1) Evidence structure: every required field is checked before comparing.
    problems = validate_evidence(project)
    report.add("evidence", PASS if not problems else MISSING,
               "evidence complete" if not problems else "; ".join(problems))
    if problems:
        # Content comparisons would only repeat the same missing fields; keep the
        # report short but still fail every required check that lacks evidence.
        report.add("content", MISSING, "skipped because required evidence is missing")
        return report

    options = project["options"]
    edited = project["studioEdited"]
    opened = project["studioOpened"]
    reopened = project["studioReopened"]
    http = project["http"]
    sdk = project["sdk"]
    saved = project["saved"]
    download = project["download"]

    # 2) Graph, definitions, definition layouts and editor metadata.
    _comparison(report, "graph", "graph content", [
        (label, graph_content(project[label].get("graph"))) for label in COMPARED_ENTRIES
    ] + [("saved", graph_content(saved["project"].get("graph")))])
    _comparison(report, "definitions", "subgraph definitions", [
        (label, definition_view(project[label].get("definitions"))) for label in COMPARED_ENTRIES
    ])
    # The v4 file stores the compact definition record; the session snapshot
    # exposes the expanded form. Persistence is therefore checked by identity
    # here and by content in the two independent reopen readers above.
    saved_identities = sorted(
        f"{definition.get('id')}@{definition.get('version')}"
        for definition in saved["project"].get("subgraphDefinitions", [])
        if isinstance(definition, Mapping))
    entry_identities = sorted(
        f"{definition.get('id')}@{definition.get('version')}"
        for definition in edited.get("definitions", [])
        if isinstance(definition, Mapping))
    report.add("savedDefinitionIdentities",
               PASS if saved_identities == entry_identities else FAIL,
               f"the file persists definitions {saved_identities}"
               if saved_identities == entry_identities
               else f"file definitions {saved_identities} != session {entry_identities}")
    _comparison(report, "definitionLayouts", "definition layouts", [
        (label, project[label].get("definitionLayouts")) for label in COMPARED_ENTRIES
    ] + [("saved", saved["project"].get("definitionLayouts", {}))])
    _comparison(report, "metadata", "editor metadata", [
        (label, metadata_view(project[label].get("metadata"))) for label in COMPARED_ENTRIES
    ] + [("saved", metadata_view({
        "layout": saved["project"].get("layout"),
        "nodeNames": saved["project"].get("nodeNames"),
        "sampleBindings": saved["project"].get("sampleBindings"),
    }))])

    # 3) Asset content: ids, names, MIME, byte length and decoded SHA-256.
    asset_entries: List[Tuple[str, Any]] = []
    for label in COMPARED_ENTRIES:
        asset_entries.append((label, assets_by_id(project[label].get("assets"))))
    asset_entries.append(("saved", assets_by_id(saved.get("assets"))))
    _comparison(report, "assets", "asset content", asset_entries)
    duplicate_ids: List[str] = []
    for label in COMPARED_ENTRIES:
        seen: set = set()
        for asset in project[label].get("assets") or []:
            asset_id = str(asset.get("assetId"))
            if asset_id in seen:
                duplicate_ids.append(f"{label}:{asset_id}")
            seen.add(asset_id)
    report.add("assetIdsUnique", PASS if not duplicate_ids else FAIL,
               "no duplicate asset ids" if not duplicate_ids
               else f"duplicate ids {duplicate_ids}")
    known_ids = set(assets_by_id(edited.get("assets")).keys())
    references = _sample_references(edited.get("metadata"), edited.get("definitions"))
    unresolved: List[str] = []
    for node_id, asset_id in (references.get("bindings") or {}).items():
        if asset_id not in known_ids:
            unresolved.append(f"binding {node_id}->{asset_id}")
    for key, asset_ids in (references.get("definitionSamples") or {}).items():
        for asset_id in asset_ids:
            if asset_id not in known_ids:
                unresolved.append(f"definition {key}->{asset_id}")
    report.add("assetReferences", PASS if not unresolved else FAIL,
               "all sample references resolve" if not unresolved
               else f"unresolved {unresolved}")

    # 4) graphRevision is persisted and identical in all entries and the file.
    revision_entries: List[Tuple[str, Any]] = [
        (label, revision_of(project, label).get("graphRevision")) for label in COMPARED_ENTRIES
    ] + [("saved", saved["revision"].get("graphRevision"))]
    _comparison(report, "graphRevision", "persisted graph revision", revision_entries)
    embedded = [(label, project[label]["graph"].get("revision")) for label in COMPARED_ENTRIES]
    embedded.append(("saved", saved["project"]["graph"].get("revision")))
    _comparison(report, "graphRevisionEmbedded", "graph payload revision", embedded)
    if all(isinstance(value, int) for _, value in revision_entries) \
            and all(isinstance(value, int) for _, value in embedded):
        session_values = {value for _, value in revision_entries}
        payload_values = {value for _, value in embedded}
        report.add("graphRevisionConsistent",
                   PASS if session_values == payload_values else FAIL,
                   "session and payload graph revisions agree"
                   if session_values == payload_values
                   else f"session {sorted(session_values)} != payload {sorted(payload_values)}")

    # 5) definitionRevision semantics: session-local, reset on reopen, and its
    #    change matches the operation kind declared by the scenario.
    expected_edits = int(project.get("expectedDefinitionEdits", 0))
    opened_definition = revision_of(project, "studioOpened").get("definitionRevision")
    edited_definition = revision_of(project, "studioEdited").get("definitionRevision")
    reopened_definitions = {
        label: revision_of(project, label).get("definitionRevision")
        for label in REOPENED_ENTRIES
    }
    if opened_definition != 0:
        report.add("definitionRevisionStart", FAIL,
                   f"a reopened session must start at definition revision 0, got {opened_definition}")
    else:
        report.add("definitionRevisionStart", PASS, "the Studio session starts at definition revision 0")
    if edited_definition != expected_edits:
        report.add("definitionRevisionSession", FAIL,
                   f"editKind {project.get('editKind')} expects definition revision "
                   f"{expected_edits}, got {edited_definition}")
    else:
        report.add("definitionRevisionSession", PASS,
                   f"Studio edit session definition revision {edited_definition} matches "
                   f"the {project.get('editKind')} operation")
    wrong_resets = {label: value for label, value in reopened_definitions.items() if value != 0}
    report.add("definitionRevisionReset", PASS if not wrong_resets else FAIL,
               "reopened Studio/HTTP/SDK reset definition revision to 0"
               if not wrong_resets else f"reopened definition revision must be 0: {wrong_resets}")
    persisted = "definitionRevision" in json.dumps(saved["project"])
    report.add("definitionRevisionPersisted", PASS if not persisted else FAIL,
               "the v4 file does not persist definitionRevision" if not persisted
               else "the v4 file persisted definitionRevision")
    graph_delta = (revision_of(project, "studioEdited").get("graphRevision")
                   - revision_of(project, "studioOpened").get("graphRevision"))
    report.add("graphRevisionDelta", PASS if graph_delta == 1 else FAIL,
               f"the Studio edit advanced graphRevision by {graph_delta}, expected 1")

    # 6) Render consistency and the requested frames/channels.
    render_entries: List[Tuple[str, Any]] = [
        ("download", download.get("sha256")),
        *((label, project[label].get("wavSha256")) for label in COMPARED_ENTRIES),
    ]
    _comparison(report, "render", "WAV sha256", render_entries)
    expected_frames = int(round(float(options["durationSeconds"]) * int(options["sampleRate"])))
    frame_problems = []
    for label in COMPARED_ENTRIES:
        if project[label].get("frames") != expected_frames:
            frame_problems.append(f"{label}.frames={project[label].get('frames')}")
        if project[label].get("channels") != options["channels"]:
            frame_problems.append(f"{label}.channels={project[label].get('channels')}")
    report.add("renderWindow", PASS if not frame_problems else FAIL,
               f"{expected_frames} frames, {options['channels']} channel(s) in every entry"
               if not frame_problems else f"render window mismatch: {frame_problems}")

    # 7) The saved v4 file: digest, format and persisted document.
    file_sha = sha256_bytes(json.dumps(saved["project"], ensure_ascii=False,
                                       sort_keys=True).encode("utf-8"))
    report.add("savedFileFormat", PASS if saved["project"].get("fileVersion") == 4
               and saved["project"].get("format") == "anae-project" else FAIL,
               f"format {saved['project'].get('format')} v{saved['project'].get('fileVersion')}")
    page_sha = saved.get("pageSha256")
    report.add("savedFileDigest",
               PASS if page_sha == saved.get("sha256") else FAIL,
               f"Studio-reported and on-disk sha256 agree ({str(saved.get('sha256'))[:16]}…, "
               f"{saved.get('bytes')} bytes)" if page_sha == saved.get("sha256")
               else f"Studio reported {page_sha}, on disk {saved.get('sha256')}")

    # 8) The requested edit really happened.
    edit = project["edit"]
    edit_kind = project.get("editKind")
    if edit_kind == "graph-command":
        node_id = edit.get("nodeId")
        value = edit.get("value")
        node = next((node for node in edited["graph"].get("nodes", [])
                     if node.get("id") == node_id), None)
        matched = node is not None and isinstance(value, (int, float)) and any(
            isinstance(candidate, (int, float))
            and abs(float(candidate) - float(value)) < 1e-6
            for candidate in (node.get("parameters") or {}).values())
        report.add("editApplied", PASS if matched else FAIL,
                   f"{node_id} carries the requested value {value}" if matched
                   else f"{node_id} does not carry {value}")
    else:
        opened_definitions = definition_view(opened.get("definitions"))
        edited_definitions = definition_view(edited.get("definitions"))
        changed = canonical(opened_definitions) != canonical(edited_definitions)
        call_nodes = [node for node in edited["graph"].get("nodes", [])
                      if str(node.get("moduleId", "")).startswith("anae.subgraph.")]
        report.add("editApplied", PASS if changed and call_nodes else FAIL,
                   f"the Studio edit created a subgraph definition and {len(call_nodes)} call node(s)"
                   if changed and call_nodes
                   else "the Studio edit did not change the definitions or add a call node")

    return report


# ---------------------------------------------------------------------------
# summary and CLI semantics
# ---------------------------------------------------------------------------


def summarise(reports: Iterable[ProjectReport],
              expected_projects: Optional[Sequence[str]] = None) -> Dict[str, Any]:
    """Aggregate project reports and validate the project set itself."""

    report_list = list(reports)
    problems: List[str] = []
    if len(report_list) == 0:
        problems.append("no project reports were produced")
    names = [report.name for report in report_list]
    duplicates = sorted({name for name in names if names.count(name) > 1})
    if duplicates:
        problems.append(f"duplicate project names: {duplicates}")
    if expected_projects is not None:
        missing = [name for name in expected_projects if name not in names]
        if missing:
            problems.append(f"missing projects: {missing}")
        extra = [name for name in names if name not in expected_projects]
        if extra:
            problems.append(f"unexpected projects: {extra}")
    projects = []
    for report in report_list:
        projects.append({
            "project": report.name,
            "ok": report.ok,
            "checks": [
                {"name": check.name, "status": check.status, "detail": check.detail,
                 "required": check.required}
                for check in report.checks
            ],
            "failures": [check.name for check in report.failures()],
        })
    ok = not problems and all(entry["ok"] for entry in projects) and bool(projects)
    return {"ok": ok, "problems": problems, "projects": projects}


def exit_code(summary: Mapping[str, Any]) -> int:
    """0 only when every required check of every expected project passed."""

    return 0 if summary.get("ok") is True and summary.get("projects") else 1
