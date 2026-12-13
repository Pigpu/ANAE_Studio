"""Real Studio UI three-entry acceptance (M2.5-10g-03, hardened in 10i).

For each of the seven projects:

1. build and save it with the public ``anae`` SDK;
2. in a real Chrome, open it from 文件 > 最近打开, edit one parameter, save with
   文件 > 保存, export with 导出 > WAV, close, reload and open it again;
3. re-open the Studio-saved file through a fresh HTTP service and a fresh SDK;
4. compare graph, definitions, definition layouts, metadata, asset content,
   graph/definition revision semantics and WAV digests with the shared checks in
   ``scripts/three_entry_checks.py`` (the same functions the negative tests use).

Usage::

    .venv/Scripts/python.exe -B scripts/verify-three-entry-ui.py \
        --out work/m2-5-closeout/10i/three-entry
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import importlib.util
import json
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "packages" / "anae-core" / "python"))
sys.path.insert(0, str(ROOT / "scripts"))

import anae  # noqa: E402

import three_entry_checks as checks  # noqa: E402

DUAL_PATH = ROOT / "scripts" / "verify-dual-entry.py"

# One meaningful UI edit per project: node card id and a value inside the range.
UI_EDITS = {
    "A-plain": ("osc", 331.0),
    "B-filter-modulation": ("low", 1500.0),
    "C-layers-mix": ("tone", 440.0),
    "D-timeline-envelope": ("osc", 200.0),
    "E-subgraph-instances": ("pulse-a", 275.0),
    "F-embedded-sample": ("amp", 0.65),
    "G-subgraph-sample": ("pan-a", 0.25),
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
        content_sha = hashlib.sha256(content).hexdigest() if content is not None else None
        view.append({
            "assetId": asset.get("assetId"),
            "name": asset.get("name"),
            "mimeType": asset.get("mimeType"),
            "bytesLength": len(content) if content is not None else 0,
            "contentSha256": content_sha,
        })
    return view


def saved_project_view(path: Path) -> Dict[str, Any]:
    """Read the Studio-saved v4 file: identity, revision and parsed document."""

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
            duration=options["durationSeconds"], sample_rate=options["sampleRate"],
            channels=options["channels"], seed=options["seed"],
            block_frames=options["blockFrames"])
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
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default="work/m2-5-closeout/10i/three-entry")
    arguments = parser.parse_args()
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
    for name, builder in dual.BUILDERS.items():
        directory = out / "build" / name
        directory.mkdir(parents=True, exist_ok=True)
        project = builder(directory)
        try:
            path = projects_dir / f"{name}.soundgraph.json"
            project.save(path)
            saved[name] = path
            node_id, value = UI_EDITS[name]
            manifest["projects"].append({
                "name": name,
                "path": path.relative_to(sessions).as_posix(),
                "absolutePath": str(path),
                "graphId": project.graph_id,
                "editNodeId": node_id,
                "editValue": value,
            })
        finally:
            project.close()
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
        ], cwd=str(ROOT), capture_output=True, text=True, timeout=1800)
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
            record: Dict[str, Any] = {"name": name, "edit": {
                "nodeId": entry["editNodeId"], "value": entry["editValue"]}}
            if page_entry is None:
                record["studioEdited"] = None
            else:
                options = page_entry["options"]
                record["studioEdited"] = {
                    "sessionRevision": page_entry["edited"]["sessionRevision"],
                    "graph": page_entry["edited"]["graph"],
                    "definitions": page_entry["edited"]["definitions"],
                    "definitionLayouts": page_entry["edited"]["definitionLayouts"],
                    "metadata": page_entry["edited"]["metadata"],
                    "assets": page_entry["edited"]["assets"],
                    "wavSha256": page_entry["edited"]["wavSha256"],
                }
                record["studioReopened"] = {
                    "sessionRevision": page_entry["reopened"]["sessionRevision"],
                    "graph": page_entry["reopened"]["graph"],
                    "definitions": page_entry["reopened"]["definitions"],
                    "definitionLayouts": page_entry["reopened"]["definitionLayouts"],
                    "metadata": page_entry["reopened"]["metadata"],
                    "assets": page_entry["reopened"]["assets"],
                    "wavSha256": page_entry["reopened"]["wavSha256"],
                }
                record["download"] = {
                    "sha256": page_entry["downloadedSha256"],
                    "bytes": page_entry["downloadedBytes"],
                }
                record["saved"] = saved_project_view(path)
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

    summary = checks.summarise(reports)
    payload = {
        "environment": {"python": sys.version.split()[0], "platform": sys.platform},
        "projects": summary["projects"],
        "ok": summary["ok"],
    }
    (out / "results.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
                                      encoding="utf-8")

    header = f"{'project':<22} {'graph':<6}{'defs':<6}{'layout':<7}{'meta':<6}{'assets':<7}" \
             f"{'gRev':<6}{'dRev':<6}{'render':<7}{'saved':<6}{'edit':<5}"
    print(header)
    for report in reports:
        status = {check.name: check.status for check in report.checks}
        row = "".join(
            f"{status.get(key, '-'):<{width}}"
            for key, width in (("graph", 6), ("definitions", 6), ("definitionLayouts", 7),
                               ("metadata", 6), ("assets", 7), ("graphRevision", 6),
                               ("definitionRevision", 6), ("render", 7), ("savedFile", 6),
                               ("editApplied", 5))
        )
        print(f"{report.name:<22} {row}{'ok' if report.ok else 'FAIL'}")
        for failure in report.failures():
            print(f"  - {failure.name}: {failure.detail}")
    print(json.dumps({"ok": payload["ok"], "projects": len(reports),
                      "passed": sum(report.ok for report in reports)}, ensure_ascii=False))
    return 0 if payload["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
