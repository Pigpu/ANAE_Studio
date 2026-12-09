"""Production module catalog (M2.5-08).

The 28 accepted ``id@version`` definitions are data owned by the TypeScript
registry in ``packages/sdk/src/builtin-modules.ts``. This module ships the
canonical JSON export next to the SDK so the Python service and SDK callers do
not load a test fixture: ``module-catalog.json`` here, plus this loader. The
``tests/python-core/module-catalog.json`` fixture and a Node export check keep
the two copies in sync (see ``scripts/export-module-catalog.mts``).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Optional, Sequence

DEFAULT_CATALOG = Path(__file__).resolve().with_name("module-catalog.json")


def load_module_catalog(path: Optional[str | Path] = None) -> list[dict]:
    """Load the production module catalog (detached list of definitions)."""

    source = Path(path) if path is not None else DEFAULT_CATALOG
    try:
        payload = json.loads(source.read_text(encoding="utf-8"))
    except FileNotFoundError as error:
        raise FileNotFoundError(
            f"The ANAE module catalog was not found at {source}. Restore "
            "packages/anae-core/python/anae_sdk/module-catalog.json or set "
            "ANAE_MODULE_CATALOG."
        ) from error
    if not isinstance(payload, list):
        raise ValueError(f"module catalog {source} must contain an array of definitions")
    return [dict(item) for item in payload]
