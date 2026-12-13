"""Compare one saved project through the Studio page, the HTTP API and the SDK.

M2.5-10e-03. Seven representative projects are built with the public ``anae``
facade and saved; then:

* **Studio leg** - the saved file is opened and rendered by the Studio page's own
  HTTP client inside a real Chrome (``--scenario three-entry``). The native open
  dialog cannot be automated, so the page client is used instead of the menu.
* **HTTP leg** - a fresh service process opens the same file and renders it.
* **SDK leg** - a fresh ``anae`` project opens the same file and renders it.

The comparison covers the graph, definitions, definition layouts, sample
bindings, assets, revision and the WAV SHA-256 of all three renders.

Usage (from the repository root, with the venv that has FastAPI installed)::

    .venv/Scripts/python.exe -B scripts/verify-three-entry.py
    .venv/Scripts/python.exe -B scripts/verify-three-entry.py --out work/m2-5-closeout/10e/three-entry
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Dict, List

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "packages" / "anae-core" / "python"))

import anae  # noqa: E402

DUAL_PATH = ROOT / "scripts" / "verify-dual-entry.py"


def load_dual():
    spec = importlib.util.spec_from_file_location("anae_dual_entry", DUAL_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def canonical(value: Any) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False)


def without_revision(graph: Dict[str, Any]) -> Dict[str, Any]:
    copy = dict(graph)
    copy.pop("revision", None)
    return copy


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default="work/m2-5-closeout/10e/three-entry")
    arguments = parser.parse_args()
    out = (ROOT / arguments.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    sessions = out / "sessions"
    sessions.mkdir(exist_ok=True)
    projects_dir = sessions / "projects"
    projects_dir.mkdir(exist_ok=True)

    dual = load_dual()
    entries: List[Dict[str, Any]] = []
    manifest: Dict[str, Any] = {"projects": []}

    # 1) Build and save the seven projects through the public facade.
    for name, builder in dual.BUILDERS.items():
        directory = out / "build" / name
        directory.mkdir(parents=True, exist_ok=True)
        project = builder(directory)
        try:
            path = projects_dir / f"{name}.anae"
            project.save(path)
            entries.append({"name": name, "path": path, "absolute": path})
        finally:
            project.close()

    # 2) Start a fresh service and read every project over HTTP.
    process, http, log = dual.start_service(sessions)
    try:
        for entry in entries:
            relative = entry["path"].relative_to(sessions).as_posix()
            opened = http.json("POST", "/projects/open", {"path": relative})
            session_id = opened["sessionId"]
            info = http.json("GET", f"/projects/{session_id}")
            status, wav = http.request("POST", f"/projects/{session_id}/render", dual.RENDER)
            if status != 200:
                raise AssertionError(f"HTTP render failed for {entry['name']}: {status}")
            entry["http"] = {
                "revision": opened["revision"],
                "graph": info["snapshot"]["graph"],
                "definitions": info["snapshot"].get("subgraphDefinitions") or [],
                "definitionLayouts": info["snapshot"].get("definitionLayouts") or {},
                "metadata": info["snapshot"].get("metadata") or {},
                "assets": [
                    {"assetId": asset.get("assetId"), "name": asset.get("name"),
                     "mimeType": asset.get("mimeType")}
                    for asset in info["snapshot"].get("assets") or []
                ],
                "sha256": hashlib.sha256(wav).hexdigest(),
            }
            http.json("POST", f"/projects/{session_id}/close")
            manifest["projects"].append({
                "name": entry["name"], "path": relative, "options": dual.RENDER,
            })
    finally:
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()

    # 3) The SDK leg opens the same files in this process.
    for entry in entries:
        project = anae.open(entry["path"])
        try:
            audio = project.render(**dual.RENDER_SDK)
            snapshot = project.session.snapshot()
            entry["sdk"] = {
                "revision": {
                    "graphId": project.revision.graph_id,
                    "graphRevision": project.revision.graph_revision,
                    "definitionRevision": project.revision.definition_revision,
                },
                "graph": project.session.read_graph(),
                "definitions": snapshot.get("subgraphDefinitions") or [],
                "definitionLayouts": snapshot.get("definitionLayouts") or {},
                "metadata": snapshot.get("metadata") or {},
                "assets": [
                    {"assetId": asset.get("assetId"), "name": asset.get("name"),
                     "mimeType": asset.get("mimeType")}
                    for asset in snapshot.get("assets") or []
                ],
                "sha256": audio.wav_sha256,
            }
        finally:
            project.close()

    # 4) The Studio page leg: a real Chrome opens and renders each project.
    manifest_path = out / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    browser_out = out / "browser"
    browser_out.mkdir(exist_ok=True)
    service_again, http_again, log_again = dual.start_service(sessions, ui=True)
    try:
        command = [
            "node", str(ROOT / "scripts" / "browser-verify.mjs"),
            "--scenario", "three-entry",
            "--base", http_again.base.rsplit("/api/anae/v1", 1)[0],
            "--out", str(browser_out),
            "--sessions", str(sessions),
            "--report", str(browser_out / "results.json"),
            "--manifest", str(manifest_path),
        ]
        completed = subprocess.run(command, cwd=str(ROOT), capture_output=True, text=True,
                                   timeout=900)
        (out / "browser.log").write_text(completed.stdout + completed.stderr, encoding="utf-8")
        if completed.returncode != 0:
            raise AssertionError(f"the browser leg failed; see {out / 'browser.log'}")
        page = json.loads((browser_out / "three-entry.json").read_text(encoding="utf-8"))
    finally:
        service_again.terminate()
        try:
            service_again.wait(timeout=10)
        except subprocess.TimeoutExpired:
            service_again.kill()

    page_by_name = {item["name"]: item for item in page["projects"]}

    # 5) Compare the three legs.
    results: List[Dict[str, Any]] = []
    for entry in entries:
        studio = page_by_name.get(entry["name"])
        record: Dict[str, Any] = {"project": entry["name"]}
        if studio is None:
            record["error"] = "the Studio page leg returned no reading"
            record["ok"] = False
            results.append(record)
            continue
        record["graphEqual"] = (
            canonical(without_revision(studio["graph"]))
            == canonical(without_revision(entry["sdk"]["graph"]))
            == canonical(without_revision(entry["http"]["graph"])))
        record["definitionsEqual"] = (
            canonical(studio["definitions"]) == canonical(entry["sdk"]["definitions"])
            == canonical(entry["http"]["definitions"]))
        record["layoutsEqual"] = (
            canonical(studio["definitionLayouts"]) == canonical(entry["sdk"]["definitionLayouts"])
            == canonical(entry["http"]["definitionLayouts"]))
        record["metadataEqual"] = (
            canonical(studio["metadata"]) == canonical(entry["sdk"]["metadata"])
            == canonical(entry["http"]["metadata"]))
        record["assetsEqual"] = (
            canonical(studio["assets"]) == canonical(entry["sdk"]["assets"])
            == canonical(entry["http"]["assets"]))
        record["revisionEqual"] = (
            studio["revision"]["graphRevision"] == entry["sdk"]["revision"]["graphRevision"]
            == entry["http"]["revision"]["graphRevision"])
        record["sha256"] = {
            "studio": studio["sha256"], "http": entry["http"]["sha256"],
            "sdk": entry["sdk"]["sha256"],
        }
        record["wavEqual"] = len(set(record["sha256"].values())) == 1
        record["ok"] = all(record[key] for key in (
            "graphEqual", "definitionsEqual", "layoutsEqual", "metadataEqual",
            "assetsEqual", "revisionEqual", "wavEqual"))
        results.append(record)
        print(f"{entry['name']:<22} ok={record['ok']} graph={record['graphEqual']} "
              f"wav={record['wavEqual']} sha={record['sha256']['sdk'][:16]}…")

    payload = {
        "environment": {"python": sys.version.split()[0], "platform": sys.platform,
                        "render": dual.RENDER},
        "projects": results,
        "ok": all(record["ok"] for record in results),
    }
    (out / "results.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
                                      encoding="utf-8")
    print(json.dumps({"ok": payload["ok"], "projects": len(results),
                      "passed": sum(record["ok"] for record in results)}, ensure_ascii=False))
    return 0 if payload["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
