"""Real Studio UI three-entry acceptance (M2.5-10g-03, hardened in 10i and 10k).

For each project (the seven baseline groups plus one definition-change group):

1. build and save it with the public ``anae`` SDK;
2. in a real Chrome, open it from 文件 > 最近打开, apply one real UI edit (a
   parameter command, or a subgraph wrap that changes the definitions), read the
   project before/after the edit and before/after the save, save with 文件 > 保存,
   export with 导出 > WAV, close, reload and open it again;
3. re-open the Studio-saved file through a fresh HTTP service and a fresh SDK;
4. compare graph, definitions, definition layouts, metadata, asset content,
   graph/definition revision semantics, render window and WAV digests with the
   shared checks in ``scripts/three_entry_checks.py``.

Usage::

    .venv/Scripts/python.exe -B scripts/verify-three-entry-ui.py \
        --out work/m2-5-closeout/10k/three-entry
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import importlib.util
import io
import json
import subprocess
import sys
import wave
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "packages" / "anae-core" / "python"))
sys.path.insert(0, str(ROOT / "scripts"))

import anae  # noqa: E402

import three_entry_checks as checks  # noqa: E402

DUAL_PATH = ROOT / "scripts" / "verify-dual-entry.py"
BASELINE_PROJECTS = (
    "A-plain", "B-filter-modulation", "C-layers-mix", "D-timeline-envelope",
    "E-subgraph-instances", "F-embedded-sample", "G-subgraph-sample",
)
SPECIAL_PROJECT = "H-definition-change"

# One meaningful UI edit per project.
UI_EDITS: Dict[str, Dict[str, Any]] = {
    "A-plain": {"kind": "graph-command", "nodeId": "osc", "value": 331.0},
    "B-filter-modulation": {"kind": "graph-command", "nodeId": "low", "value": 1500.0},
    "C-layers-mix": {"kind": "graph-command", "nodeId": "tone", "value": 440.0},
    "D-timeline-envelope": {"kind": "graph-command", "nodeId": "osc", "value": 200.0},
    "E-subgraph-instances": {"kind": "graph-command", "nodeId": "pulse-a", "value": 275.0},
    "F-embedded-sample": {"kind": "graph-command", "nodeId": "amp", "value": 0.65},
    "G-subgraph-sample": {"kind": "graph-command", "nodeId": "pan-a", "value": 0.25},
    SPECIAL_PROJECT: {"kind": "document-edit", "nodeIds": ["osc", "amp"],
                      "wrapName": "Acceptance Wrap"},
}


def load_dual():
    spec = importlib.util.spec_from_file_location("anae_dual_entry_ui", DUAL_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def normalise_assets(assets: Any) -> List[Dict[str, Any]]:
    """Content view of one entry's assets: id, name, mime, length and sha256."""

    view: List[Dict[str, Any]] = []
    for asset in assets or []:
        if not isinstance(asset, Mapping):
            continue
        raw_bytes = asset.get("bytes")
        content: Optional[bytes] = None
        if isinstance(raw_bytes, str) and raw_bytes:
            try:
                content = base64.b64decode(raw_bytes, validate=True)
            except Exception:
                content = None
        view.append({
            "assetId": asset.get("assetId"),
            "name": asset.get("name"),
            "mimeType": asset.get("mimeType"),
            "bytesLength": len(content) if content is not None else 0,
            "contentSha256": hashlib.sha256(content).hexdigest() if content is not None else None,
        })
    return view


def build_special_project(directory: Path) -> Any:
    """Two connected nodes so the Studio can wrap them into a real definition."""

    project = anae.Project(graph_id="h-definition-change")
    with project.edit() as graph:
        osc = graph.add("sine", id="osc", frequency=220)
        amp = graph.add("gain", id="amp", gain=0.5)
        graph.connect(osc, amp)
        graph.output(amp)
    return project


def saved_project_view(path: Path) -> Dict[str, Any]:
    raw = path.read_bytes()
    parsed = json.loads(raw.decode("utf-8"))
    graph = parsed.get("graph") or {}
    return {
        "sha256": hashlib.sha256(raw).hexdigest(),
        "bytes": len(raw),
        "project": parsed,
        "revision": {
            "graphId": graph.get("graphId"),
            "graphRevision": graph.get("revision"),
        },
        "assets": normalise_assets(parsed.get("assets")),
    }


def sdk_reading(path: Path, options: Mapping[str, Any]) -> Dict[str, Any]:
    project = anae.open(path)
    try:
        snapshot = project.session.snapshot()
        audio = project.render(
            duration_seconds=options["durationSeconds"],
            sample_rate=options["sampleRate"], channels=options["channels"],
            seed=options["seed"], block_frames=options["blockFrames"])
        return {
            "revision": {
                "graphId": project.revision.graph_id,
                "graphRevision": project.revision.graph_revision,
                "definitionRevision": project.revision.definition_revision,
            },
            "graph": project.session.read_graph(),
            "definitions": snapshot.get("subgraphDefinitions") or [],
            "definitionLayouts": snapshot.get("definitionLayouts") or {},
            "metadata": snapshot.get("metadata") or {},
            "assets": normalise_assets(snapshot.get("assets")),
            "wavSha256": audio.wav_sha256,
            "frames": audio.frames,
            "channels": audio.channels,
        }
    finally:
        project.close()


def http_reading(http, relative: str, options: Mapping[str, Any]) -> Dict[str, Any]:
    opened = http.json("POST", "/projects/open", {"path": relative})
    session_id = opened["sessionId"]
    info = http.json("GET", f"/projects/{session_id}")
    status, wav = http.request("POST", f"/projects/{session_id}/render", {
        "durationSeconds": options["durationSeconds"],
        "sampleRate": options["sampleRate"],
        "channels": options["channels"],
        "seed": options["seed"],
        "blockFrames": options["blockFrames"],
    })
    if status != 200:
        raise AssertionError(f"HTTP render failed for {relative}: {status}")
    http.json("POST", f"/projects/{session_id}/close")
    with wave.open(io.BytesIO(wav), "rb") as decoded:
        frames = decoded.getnframes()
        channels = decoded.getnchannels()
    snapshot = info["snapshot"]
    return {
        "revision": {
            "graphId": opened["revision"]["graphId"],
            "graphRevision": opened["revision"]["graphRevision"],
            "definitionRevision": opened["revision"]["definitionRevision"],
        },
        "graph": snapshot["graph"],
        "definitions": snapshot.get("subgraphDefinitions") or [],
        "definitionLayouts": snapshot.get("definitionLayouts") or {},
        "metadata": snapshot.get("metadata") or {},
        "assets": normalise_assets(snapshot.get("assets")),
        "wavSha256": hashlib.sha256(wav).hexdigest(),
        "frames": frames,
        "channels": channels,
    }


def page_assets(assets: Any) -> List[Dict[str, Any]]:
    """Asset evidence from the page: it already computed the content digest."""

    view: List[Dict[str, Any]] = []
    for asset in assets or []:
        if not isinstance(asset, Mapping):
            continue
        view.append({
            "assetId": asset.get("assetId"),
            "name": asset.get("name"),
            "mimeType": asset.get("mimeType"),
            "bytesLength": asset.get("bytesLength"),
            "contentSha256": asset.get("contentSha256"),
        })
    return view


def entry_from_page(page_entry: Mapping[str, Any], label: str) -> Dict[str, Any]:
    value = page_entry[label]
    return {
        "sessionRevision": value.get("sessionRevision"),
        "graph": value.get("graph"),
        "definitions": value.get("definitions"),
        "definitionLayouts": value.get("definitionLayouts", {}),
        "metadata": value.get("metadata"),
        "assets": page_assets(value.get("assets")),
        "wavSha256": value.get("wavSha256"),
        "frames": value.get("frames"),
        "channels": value.get("channels"),
    }


def evaluate_records_only(records_dir: Path) -> int:
    """Re-run the acceptance checks on existing records; used by the CLI tests."""

    paths = sorted(records_dir.glob("*.record.json"))
    reports: List[checks.ProjectReport] = []
    for path in paths:
        record = json.loads(path.read_text(encoding="utf-8"))
        reports.append(checks.evaluate_project(record))
    summary = checks.summarise(reports, expected_projects=[report.name for report in reports])
    payload = {"mode": "records-only", "directory": str(records_dir),
               "projects": summary["projects"], "problems": summary["problems"],
               "ok": summary["ok"]}
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    for report in reports:
        for failure in report.failures():
            print(f"{report.name}: {failure.name}: {failure.detail}")
    return checks.exit_code(summary)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default="work/m2-5-closeout/10k/three-entry")
    parser.add_argument(
        "--records-only", default="",
        help="evaluate existing *.record.json files (no browser/HTTP run) and "
             "return the acceptance exit code")
    arguments = parser.parse_args()
    if arguments.records_only:
        return evaluate_records_only((ROOT / arguments.records_only).resolve())
    out = (ROOT / arguments.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    sessions = out / "sessions"
    projects_dir = sessions / "projects"
    projects_dir.mkdir(parents=True, exist_ok=True)
    browser_out = out / "browser"
    browser_out.mkdir(exist_ok=True)

    dual = load_dual()
    manifest: Dict[str, Any] = {"projects": []}
    saved: Dict[str, Path] = {}
    builders = dict(dual.BUILDERS)
    for name in BASELINE_PROJECTS:
        directory = out / "build" / name
        directory.mkdir(parents=True, exist_ok=True)
        project = builders[name](directory)
        try:
            path = projects_dir / f"{name}.soundgraph.json"
            project.save(path)
            saved[name] = path
            edit = UI_EDITS[name]
            manifest["projects"].append({
                "name": name,
                "path": path.relative_to(sessions).as_posix(),
                "absolutePath": str(path),
                "graphId": project.graph_id,
                "editKind": edit["kind"],
                "editNodeId": edit.get("nodeId"),
                "editValue": edit.get("value"),
            })
        finally:
            project.close()

    special_dir = out / "build" / SPECIAL_PROJECT
    special_dir.mkdir(parents=True, exist_ok=True)
    special = build_special_project(special_dir)
    try:
        special_path = projects_dir / f"{SPECIAL_PROJECT}.soundgraph.json"
        special.save(special_path)
        saved[SPECIAL_PROJECT] = special_path
        edit = UI_EDITS[SPECIAL_PROJECT]
        manifest["projects"].append({
            "name": SPECIAL_PROJECT,
            "path": special_path.relative_to(sessions).as_posix(),
            "absolutePath": str(special_path),
            "graphId": special.graph_id,
            "editKind": "definition-wrap",
            "editNodeIds": edit["nodeIds"],
            "wrapName": edit["wrapName"],
        })
    finally:
        special.close()
    manifest_path = out / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    # Studio UI leg.
    service, http, _log = dual.start_service(sessions, ui=True)
    try:
        completed = subprocess.run([
            "node", str(ROOT / "scripts" / "browser-verify.mjs"),
            "--scenario", "three-entry-ui",
            "--base", http.base.rsplit("/api/anae/v1", 1)[0],
            "--out", str(browser_out),
            "--sessions", str(sessions),
            "--report", str(browser_out / "results.json"),
            "--manifest", str(manifest_path),
        ], cwd=str(ROOT), capture_output=True, text=True, timeout=2400)
        (out / "browser.log").write_text(completed.stdout + completed.stderr, encoding="utf-8")
        if completed.returncode != 0:
            raise AssertionError(f"the Studio UI leg failed; see {out / 'browser.log'}")
        page = json.loads((browser_out / "three-entry.json").read_text(encoding="utf-8"))
    finally:
        service.terminate()
        try:
            service.wait(timeout=10)
        except subprocess.TimeoutExpired:
            service.kill()
    page_by_name = {item["name"]: item for item in page["projects"]}

    # Fresh HTTP + SDK legs and the shared comparison.
    reports: List[checks.ProjectReport] = []
    service2, http2, _log2 = dual.start_service(sessions)
    try:
        for entry in manifest["projects"]:
            name = entry["name"]
            path = saved[name]
            page_entry = page_by_name.get(name)
            page_kind = page_entry.get("editKind") if page_entry else entry.get("editKind")
            record: Dict[str, Any] = {
                "name": name,
                "editKind": "document-edit" if page_kind == "definition-wrap" else "graph-command",
                "expectedDefinitionEdits": 1 if page_kind == "definition-wrap" else 0,
                "options": page_entry.get("options") if page_entry else None,
                "edit": ({"nodeId": page_entry.get("editNodeId"),
                          "value": page_entry.get("editValue")}
                         if page_kind == "graph-command" else {"wrap": True}),
            }
            if page_entry is None:
                record["studioOpened"] = None
                report = checks.evaluate_project(record)
                reports.append(report)
                (out / f"{name}.record.json").write_text(
                    json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                continue
            record["studioOpened"] = entry_from_page(page_entry, "opened")
            record["studioEdited"] = entry_from_page(page_entry, "edited")
            record["studioBeforeSave"] = entry_from_page(page_entry, "beforeSave")
            record["studioSaved"] = {
                "sessionRevision": page_entry.get("afterSave", {}).get("sessionRevision"),
            }
            record["studioReopened"] = entry_from_page(page_entry, "reopened")
            record["download"] = {
                "sha256": page_entry.get("downloadedSha256"),
                "bytes": page_entry.get("downloadedBytes"),
                "path": Path(page_entry.get("downloadedPath") or "").name,
            }
            saved_view = saved_project_view(path)
            saved_view["pageSha256"] = page_entry.get("savedSha256")
            saved_view["pageBytes"] = page_entry.get("savedBytes")
            record["saved"] = saved_view
            options = page_entry["options"]
            record["http"] = http_reading(http2, entry["path"], options)
            record["sdk"] = sdk_reading(path, options)
            report = checks.evaluate_project(record)
            reports.append(report)
            (out / f"{name}.record.json").write_text(
                json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    finally:
        service2.terminate()
        try:
            service2.wait(timeout=10)
        except subprocess.TimeoutExpired:
            service2.kill()

    summary = checks.summarise(reports, expected_projects=[*BASELINE_PROJECTS, SPECIAL_PROJECT])
    payload = {
        "environment": {"python": sys.version.split()[0], "platform": sys.platform},
        "projects": summary["projects"],
        "problems": summary["problems"],
        "ok": summary["ok"],
    }
    (out / "results.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
                                      encoding="utf-8")

    header = (f"{'project':<22} {'evid':<6}{'graph':<6}{'defs':<6}{'layout':<7}{'meta':<6}"
              f"{'assets':<7}{'gRev':<6}{'dRev':<7}{'render':<7}{'file':<6}{'edit':<5}")
    print(header)
    for report in reports:
        status = {check.name: check.status for check in report.checks}
        row = "".join(
            f"{status.get(key, '-'):<{width}}"
            for key, width in (("evidence", 6), ("graph", 6), ("definitions", 6),
                               ("definitionLayouts", 7), ("metadata", 6), ("assets", 7),
                               ("graphRevision", 6), ("definitionRevisionSession", 7),
                               ("render", 7), ("savedFileDigest", 6), ("editApplied", 5))
        )
        print(f"{report.name:<22} {row}{'ok' if report.ok else 'FAIL'}")
        for failure in report.failures():
            print(f"  - {failure.name}: {failure.detail}")
    for problem in summary["problems"]:
        print(f"  ! {problem}")
    print(json.dumps({"ok": payload["ok"], "projects": len(reports),
                      "passed": sum(report.ok for report in reports)}, ensure_ascii=False))
    return checks.exit_code(summary)


if __name__ == "__main__":
    raise SystemExit(main())
