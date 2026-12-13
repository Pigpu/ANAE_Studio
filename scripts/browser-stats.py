"""Browser evidence statistics (M2.5-10g-02).

A single browser run writes one results JSON. This script reads one or more of
them and derives the numbers the reports quote, refusing to produce a number
from inconsistent data:

* every check id is unique inside a run;
* every status is one of the six exclusive classes;
* MANUAL_REQUIRED / NOT_AUTOMATED / BLOCKED / KNOWN_DEFECT never count as passed;
* environment records (timing, preparation) are counted apart from functional
  assertions;
* the functional pass count of a run is computed from its raw entries, never by
  adding counts from different runs.

Usage::

    python -B scripts/browser-stats.py work/m2-5-closeout/10g/browser/results-*.json
    python -B scripts/browser-stats.py --json work/m2-5-closeout/10g/browser/all.json
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, List

STATUSES = ("PASS", "FAIL", "KNOWN_DEFECT", "BLOCKED", "MANUAL_REQUIRED", "NOT_AUTOMATED")


def load(path: Path) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def analyse(path: Path) -> Dict[str, Any]:
    report = load(path)
    checks = report.get("checks")
    if not isinstance(checks, list):
        raise SystemExit(f"{path}: no checks array")
    ids: set = set()
    by_status = {status: 0 for status in STATUSES}
    functional_by_status = {status: 0 for status in STATUSES}
    environment = 0
    scenarios = set()
    problems: List[str] = []
    for check in checks:
        check_id = check.get("id")
        status = check.get("status")
        if not isinstance(check_id, str) or check_id == "":
            problems.append(f"entry without id: {check!r}")
            continue
        if check_id in ids:
            problems.append(f"duplicate check id {check_id}")
        ids.add(check_id)
        if status not in STATUSES:
            problems.append(f"unknown status {status!r} for {check_id}")
            continue
        by_status[status] += 1
        scenarios.add(check.get("scenario") or report.get("scenario"))
        if check.get("kind") == "environment":
            environment += 1
        else:
            functional_by_status[status] += 1
    summary = {
        "file": str(path),
        "scenario": report.get("scenario"),
        "uniqueChecks": len(ids),
        "functionalPassed": functional_by_status["PASS"],
        "functionalFailed": functional_by_status["FAIL"],
        "functionalTotal": sum(functional_by_status.values()),
        "knownDefects": functional_by_status["KNOWN_DEFECT"],
        "notAutomated": functional_by_status["NOT_AUTOMATED"],
        "blocked": functional_by_status["BLOCKED"],
        "manualRequired": functional_by_status["MANUAL_REQUIRED"],
        "environmentChecks": environment,
        "isolatedScenarios": sorted(
            name for name in scenarios if name not in ("studio", "ui", "all", "meta", None)),
        "byStatus": by_status,
        "problems": problems,
    }
    summary["ok"] = not problems
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", nargs="+")
    parser.add_argument("--json", action="store_true", help="print the analysis as JSON")
    arguments = parser.parse_args()
    analyses = [analyse(Path(name)) for name in arguments.files]
    if arguments.json:
        print(json.dumps(analyses, ensure_ascii=False, indent=2))
    else:
        for entry in analyses:
            print(f"{entry['file']}")
            print(f"  scenario={entry['scenario']} checks={entry['uniqueChecks']}")
            print(f"  functional: pass={entry['functionalPassed']} fail={entry['functionalFailed']} "
                  f"known={entry['knownDefects']} not_automated={entry['notAutomated']} "
                  f"blocked={entry['blocked']} manual={entry['manualRequired']}")
            print(f"  environment={entry['environmentChecks']} "
                  f"scenarios={len(entry['isolatedScenarios'])}")
            if entry["problems"]:
                for problem in entry["problems"]:
                    print(f"  PROBLEM {problem}")
    return 0 if all(entry["ok"] for entry in analyses) else 1


if __name__ == "__main__":
    sys.exit(main())
