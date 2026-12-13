"""Three-entry acceptance checks (M2.5-10i).

The verifier and its negative tests share these functions, so a broken check can
never pass silently: every comparison returns an explicit PASS/FAIL/MISSING
result, and the project verdict requires every required check to pass.

Contract semantics used here (docs/contracts/core-sdk.md, anae-http-api.md):

* ``graphRevision`` is persisted in the v4 project file and is the same when the
  same file is read by the Studio, HTTP or the SDK.
* ``definitionRevision`` is session-local: it advances on document edits inside
  one session and resets to 0 when a project is reopened.
* Assets are content-addressed: the ``assetId`` is the SHA-256 of the PCM bytes,
  so the same asset must have the same name, MIME type, byte length and content
  digest in every entry.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence

PASS = "PASS"
FAIL = "FAIL"
MISSING = "MISSING"

GRAPH_KEYS_IGNORED = ("revision",)


def canonical(value: Any) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False)


def graph_content(graph: Any) -> Any:
    if not isinstance(graph, Mapping):
        return None
    return {key: value for key, value in graph.items() if key not in GRAPH_KEYS_IGNORED}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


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

    def add_comparison(self, name: str, label: str, values: Sequence[Any]) -> None:
        """PASS when every non-None entry is equal; MISSING when no evidence."""

        present = [value for value in values if value is not None]
        if not present:
            self.add(name, MISSING, f"{label}: no evidence from any entry")
            return
        first = canonical(present[0])
        if all(canonical(value) == first for value in present):
            self.add(name, PASS, f"{label}: {len(present)} entries identical")
        else:
            differing = [index for index, value in enumerate(present) if canonical(value) != first]
            self.add(name, FAIL, f"{label}: entries {differing} differ from entry 0")

    @property
    def ok(self) -> bool:
        return all(check.ok or not check.required for check in self.checks)

    def failures(self) -> List[Check]:
        return [check for check in self.checks if check.required and not check.ok]


# ---------------------------------------------------------------------------
# per-field views
# ---------------------------------------------------------------------------


def asset_view(assets: Any) -> Optional[List[Dict[str, Any]]]:
    if assets is None:
        return None
    view = []
    for asset in assets or []:
        if not isinstance(asset, Mapping):
            continue
        content = asset.get("contentSha256")
        if content is None:
            content = asset.get("bytesSha256")
        view.append({
            "assetId": asset.get("assetId"),
            "name": asset.get("name"),
            "mimeType": asset.get("mimeType"),
            "bytesLength": asset.get("bytesLength", asset.get("bytes")),
            "contentSha256": content,
        })
    return sorted(view, key=lambda entry: str(entry["assetId"]))


def definition_view(definitions: Any) -> Optional[List[Any]]:
    if definitions is None:
        return None
    return sorted(
        (dict(definition) for definition in definitions if isinstance(definition, Mapping)),
        key=lambda definition: f"{definition.get('id')}@{definition.get('version')}",
    )


def metadata_view(metadata: Any) -> Optional[Dict[str, Any]]:
    if metadata is None:
        return None
    if not isinstance(metadata, Mapping):
        return {"invalid": True}
    return {
        "layout": metadata.get("layout"),
        "nodeNames": metadata.get("nodeNames"),
        "sampleBindings": metadata.get("sampleBindings"),
    }


def definition_layouts_view(layouts: Any) -> Any:
    return layouts


def revision_view(revision: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(revision, Mapping):
        return None
    return {
        "graphId": revision.get("graphId"),
        "graphRevision": revision.get("graphRevision"),
        "definitionRevision": revision.get("definitionRevision"),
    }


# ---------------------------------------------------------------------------
# project evaluation
# ---------------------------------------------------------------------------


def _entry(project: Mapping[str, Any], key: str) -> Optional[Mapping[str, Any]]:
    entry = project.get(key)
    return entry if isinstance(entry, Mapping) else None


def _assets_by_id(assets: Any) -> Optional[Dict[str, Dict[str, Any]]]:
    view = asset_view(assets)
    if view is None:
        return None
    return {str(asset["assetId"]): asset for asset in view}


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
    if isinstance(definitions, list):
        slots: Dict[str, List[str]] = {}
        for definition in definitions:
            if not isinstance(definition, Mapping):
                continue
            key = f"{definition.get('id')}@{definition.get('version')}"
            samples = definition.get("samples") or []
            if isinstance(samples, list) and samples:
                slots[key] = sorted(
                    str(sample.get("assetId")) for sample in samples if isinstance(sample, Mapping)
                )
        references["definitionSamples"] = slots
    return references


def evaluate_project(project: Mapping[str, Any]) -> ProjectReport:
    """Compare one project across Studio UI, HTTP and SDK readings.

    The record shape is produced by ``scripts/verify-three-entry-ui.py`` and the
    browser leg; missing keys are reported as MISSING rather than ignored.
    """

    report = ProjectReport(name=str(project.get("name", "?")))
    edited = _entry(project, "studioEdited")
    reopened = _entry(project, "studioReopened")
    http = _entry(project, "http")
    sdk = _entry(project, "sdk")
    saved = _entry(project, "saved") or {}
    download = _entry(project, "download") or {}

    # 0) Every entry the comparison needs must be present; a missing reading is
    #    reported as MISSING instead of silently shrinking the comparison.
    missing_evidence = [
        key for key, value in (("studioEdited", edited), ("studioReopened", reopened),
                               ("http", http), ("sdk", sdk), ("saved", saved or None),
                               ("download", download or None))
        if value is None
    ]
    report.add("evidenceComplete", PASS if not missing_evidence else MISSING,
               "all six readings present" if not missing_evidence
               else f"missing readings: {missing_evidence}")

    # 1) Graph content: edited, reopened, HTTP and SDK agree.
    report.add_comparison("graph", "graph content", [
        graph_content(edited.get("graph")) if edited is not None else None,
        graph_content(reopened.get("graph")) if reopened is not None else None,
        graph_content(http.get("graph")) if http is not None else None,
        graph_content(sdk.get("graph")) if sdk is not None else None,
    ])

    # 2) Definitions and definition layouts.
    report.add_comparison("definitions", "subgraph definitions", [
        definition_view(edited.get("definitions")) if edited is not None else None,
        definition_view(reopened.get("definitions")) if reopened is not None else None,
        definition_view(http.get("definitions")) if http is not None else None,
        definition_view(sdk.get("definitions")) if sdk is not None else None,
    ])
    report.add_comparison("definitionLayouts", "definition layouts", [
        definition_layouts_view(edited.get("definitionLayouts")) if edited is not None else None,
        definition_layouts_view(reopened.get("definitionLayouts")) if reopened is not None else None,
        definition_layouts_view(http.get("definitionLayouts")) if http is not None else None,
        definition_layouts_view(sdk.get("definitionLayouts")) if sdk is not None else None,
    ])

    # 3) Editor metadata (layout, names, sample bindings).
    report.add_comparison("metadata", "editor metadata", [
        metadata_view(edited.get("metadata")) if edited is not None else None,
        metadata_view(reopened.get("metadata")) if reopened is not None else None,
        metadata_view(http.get("metadata")) if http is not None else None,
        metadata_view(sdk.get("metadata")) if sdk is not None else None,
    ])

    # 4) Asset content: same ids, names, MIME types, byte length and digest.
    studio_assets = _assets_by_id(edited.get("assets")) if edited is not None else None
    reopened_assets = _assets_by_id(reopened.get("assets")) if reopened is not None else None
    http_assets = _assets_by_id(http.get("assets")) if http is not None else None
    sdk_assets = _assets_by_id(sdk.get("assets")) if sdk is not None else None
    file_assets = _assets_by_id(saved.get("assets")) if saved else None
    if all(entry is None for entry in (studio_assets, reopened_assets, http_assets, sdk_assets)):
        report.add("assets", MISSING, "no entry reported assets")
    else:
        first = next(entry for entry in (studio_assets, reopened_assets, http_assets, sdk_assets)
                     if entry is not None)
        mismatched = []
        for label, entry in (("reopened", reopened_assets), ("http", http_assets),
                             ("sdk", sdk_assets), ("file", file_assets)):
            if entry is None:
                continue
            if canonical(entry) != canonical(first):
                mismatched.append(label)
        if mismatched:
            report.add("assets", FAIL, f"asset content differs in {mismatched}")
        else:
            report.add("assets", PASS, f"{len(first)} asset(s) identical by id/name/mime/length/sha256")
        duplicate_ids = []
        for label, assets in (("studio", edited.get("assets") if edited else None),
                              ("http", http.get("assets") if http else None),
                              ("sdk", sdk.get("assets") if sdk else None)):
            seen: set = set()
            for asset in assets or []:
                if not isinstance(asset, Mapping):
                    continue
                asset_id = str(asset.get("assetId"))
                if asset_id in seen:
                    duplicate_ids.append(f"{label}:{asset_id}")
                seen.add(asset_id)
        report.add("assetIdsUnique", PASS if not duplicate_ids else FAIL,
                   "no duplicate asset ids" if not duplicate_ids else f"duplicate ids {duplicate_ids}")

        # 5) Asset references resolve (bindings and definition sample slots).
        references = _sample_references(
            edited.get("metadata") if edited is not None else None,
            edited.get("definitions") if edited is not None else None,
        )
        known_ids = set(first.keys())
        unresolved = []
        for node_id, asset_id in (references.get("bindings") or {}).items():
            if asset_id not in known_ids:
                unresolved.append(f"binding {node_id}->{asset_id}")
        for key, asset_ids in (references.get("definitionSamples") or {}).items():
            for asset_id in asset_ids:
                if asset_id not in known_ids:
                    unresolved.append(f"definition {key}->{asset_id}")
        report.add("assetReferences", PASS if not unresolved else FAIL,
                   "all sample references resolve" if not unresolved else f"unresolved {unresolved}")

        # 6) Every asset has a real content digest, not only a name.
        no_digest = [asset["assetId"] for asset in first.values()
                     if not asset.get("contentSha256")]
        report.add("assetDigests", PASS if not no_digest else FAIL,
                   "every asset has a content digest" if not no_digest
                   else f"assets without content digest: {no_digest}")

    # 7) Graph revision is persisted and identical in every reopened entry.
    graph_revisions = []
    if edited is not None and isinstance(edited.get("sessionRevision"), Mapping):
        graph_revisions.append(edited["sessionRevision"].get("graphRevision"))
    if reopened is not None and isinstance(reopened.get("sessionRevision"), Mapping):
        graph_revisions.append(reopened["sessionRevision"].get("graphRevision"))
    if http is not None and isinstance(http.get("revision"), Mapping):
        graph_revisions.append(http["revision"].get("graphRevision"))
    if sdk is not None and isinstance(sdk.get("revision"), Mapping):
        graph_revisions.append(sdk["revision"].get("graphRevision"))
    if isinstance(saved.get("revision"), Mapping):
        graph_revisions.append(saved["revision"].get("graphRevision"))
    if not graph_revisions:
        report.add("graphRevision", MISSING, "no graph revision evidence")
    elif any(value is None for value in graph_revisions):
        report.add("graphRevision", FAIL, f"graph revision missing in some entries: {graph_revisions}")
    elif len(set(graph_revisions)) != 1:
        report.add("graphRevision", FAIL, f"graph revisions differ: {graph_revisions}")
    else:
        report.add("graphRevision", PASS, f"persisted graph revision {graph_revisions[0]} in every entry")

    # 8) Definition revision is session-local: reopened sessions report 0, the
    #    Studio edit session may hold a larger value, and the file must not
    #    persist it.
    reopened_definition_revisions = []
    for label, entry in (("studio", reopened), ("http", http), ("sdk", sdk)):
        if entry is None or not isinstance(entry.get("revision") or entry.get("sessionRevision"), Mapping):
            continue
        revision = entry.get("revision") or entry.get("sessionRevision")
        reopened_definition_revisions.append((label, revision.get("definitionRevision")))
    studio_session_revision = edited.get("sessionRevision") if edited is not None else None
    if not reopened_definition_revisions:
        report.add("definitionRevision", MISSING, "no reopened definition revision evidence")
    else:
        wrong = [f"{label}={value}" for label, value in reopened_definition_revisions if value != 0]
        if wrong:
            report.add("definitionRevision", FAIL,
                       f"reopened definition revision must reset to 0: {wrong}")
        else:
            report.add("definitionRevision", PASS,
                       "reopened Studio/HTTP/SDK definition revision resets to 0")
        if studio_session_revision is not None:
            session_value = studio_session_revision.get("definitionRevision")
            report.add("definitionRevisionSession", PASS,
                       f"Studio edit session definition revision {session_value} recorded separately")
    if saved:
        persisted = "definitionRevision" in json.dumps(saved.get("project") or {})
        report.add("definitionRevisionPersisted", PASS if not persisted else FAIL,
                   "the v4 file does not persist definitionRevision" if not persisted
                   else "the v4 file persisted definitionRevision")

    # 9) Render consistency: downloaded bytes, Studio, HTTP and SDK.
    render_shas = [download.get("sha256") if download else None,
                   edited.get("wavSha256") if edited is not None else None,
                   reopened.get("wavSha256") if reopened is not None else None,
                   http.get("wavSha256") if http is not None else None,
                   sdk.get("wavSha256") if sdk is not None else None]
    present = [value for value in render_shas if value is not None]
    if not present:
        report.add("render", MISSING, "no WAV digest evidence")
    elif len(set(present)) != 1:
        report.add("render", FAIL, f"WAV digests differ: {render_shas}")
    else:
        report.add("render", PASS, f"WAV sha256 {present[0][:16]}… in every entry")

    # 10) The saved file is a real v4 project with the expected graph.
    if not saved:
        report.add("savedFile", MISSING, "no saved-file evidence")
    else:
        saved_sha = saved.get("sha256")
        saved_bytes = saved.get("bytes")
        if not isinstance(saved_sha, str) or not saved_sha:
            report.add("savedFile", FAIL, "saved file digest missing")
        elif not isinstance(saved_bytes, int) or saved_bytes <= 0:
            report.add("savedFile", FAIL, f"saved file size invalid: {saved_bytes}")
        else:
            file_project = saved.get("project")
            if not isinstance(file_project, Mapping):
                report.add("savedFile", MISSING, "saved file content not parsed")
            else:
                report.add("savedFile", PASS,
                           f"{saved_bytes} bytes, sha256 {saved_sha[:16]}…, "
                           f"format {file_project.get('format')} v{file_project.get('fileVersion')}")

    # 11) The requested edit really happened.
    edit = project.get("edit") or {}
    if edited is None or not isinstance(edit, Mapping):
        report.add("editApplied", MISSING, "no edit evidence")
    else:
        node_id = edit.get("nodeId")
        value = edit.get("value")
        node = next((node for node in (edited.get("graph") or {}).get("nodes", [])
                     if node.get("id") == node_id), None)
        if node is None:
            report.add("editApplied", FAIL, f"edited node {node_id} missing")
        else:
            matched = any(
                isinstance(candidate, (int, float)) and abs(float(candidate) - float(value)) < 1e-6
                for candidate in (node.get("parameters") or {}).values()
            ) if isinstance(value, (int, float)) else False
            report.add("editApplied", PASS if matched else FAIL,
                       f"{node_id} carries the requested value {value}" if matched
                       else f"{node_id} does not carry {value}: {node.get('parameters')}")

    return report


def summarise(reports: Iterable[ProjectReport]) -> Dict[str, Any]:
    report_list = list(reports)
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
    return {
        "ok": all(entry["ok"] for entry in projects),
        "projects": projects,
    }
