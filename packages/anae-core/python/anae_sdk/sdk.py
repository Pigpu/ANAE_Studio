"""Process-scoped SDK assembly for ANAE (M2.5-07).

``Sdk`` owns the registered module catalog, one lazily-loaded native library and
the open :class:`~anae_sdk.session.ProjectSession` instances. It is the formal
Python authoring entry point: every capability goes through the existing
``anae_core`` Core/Workspace/project/native-plan/binding modules; this package
adds the session, file, event, render/export/analysis and error boundary around
them.

Typical use::

    import sys
    sys.path.insert(0, "packages/anae-core/python")
    from anae_sdk import create_sdk, unwrap

    sdk = create_sdk(modules)                    # registered NodeDefinition list
    session = unwrap(sdk.create_project("demo"))
    unwrap(session.apply_operations([...]))      # graph.apply semantics
    unwrap(session.export("out.wav"))            # real native DLL → WAV
"""

from __future__ import annotations

import copy
import hashlib
import json
import threading
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Sequence

from anae_core import project_v4, unwrap as core_unwrap
from anae_core.errors import failure
from anae_core.native_binding import NativeLibrary, load_library
from anae_core.workspace import create_subgraph_workspace

from . import project_io
from .errors import internal_error, invalid_schema, not_found, public_boundary, sdk_failure
from .session import ProjectSession


def _clone(value: Any) -> Any:
    return copy.deepcopy(value)


class Sdk:
    """One process's catalog + native library + open project sessions."""

    def __init__(self, modules: Sequence[Mapping[str, Any]], *,
                 library: Optional[NativeLibrary] = None,
                 library_path: Optional[str] = None,
                 allow_node_lock: bool = False,
                 allow_layer_lock: bool = False) -> None:
        if not isinstance(modules, (list, tuple)):
            raise TypeError("Sdk modules must be a list of NodeDefinition objects.")
        self._modules: List[dict] = [_clone(dict(module)) for module in modules]
        self._module_keys = {
            (module.get("id"), module.get("version")) for module in self._modules
        }
        self._library = library
        self._library_path = library_path
        self._allow_node_lock = bool(allow_node_lock)
        self._allow_layer_lock = bool(allow_layer_lock)
        self._sessions: Dict[str, ProjectSession] = {}
        self._lock = threading.RLock()
        self._counter = 0
        self._closed = False

    # -- identifiers -----------------------------------------------------

    def next_id(self, prefix: str = "sdk") -> str:
        with self._lock:
            self._counter += 1
            return f"{prefix}-{self._counter}"

    # -- module catalog --------------------------------------------------

    def base_modules(self) -> List[dict]:
        """The registered catalog without document definitions (detached)."""

        return _clone(self._modules)

    def list_modules(self) -> dict:
        return {"ok": True, "value": _clone(self._modules)}

    def describe_module(self, module_id: str, version: str) -> dict:
        for module in self._modules:
            if module.get("id") == module_id and module.get("version") == version:
                return {"ok": True, "value": _clone(module)}
        return not_found("describe_module",
                         f"module {module_id}@{version} is not registered.")

    def register_modules(self, definitions: Sequence[Mapping[str, Any]]) -> dict:
        """Register additional module definitions for *future* sessions.

        Existing sessions keep the catalog captured at creation (the workspace
        holds its own validated copy), which is the documented extension
        boundary: L1 subgraph definitions are data, L0 native DSP modules need an
        engine rebuild.
        """

        if not isinstance(definitions, (list, tuple)) or len(definitions) == 0:
            return invalid_schema("register_modules", "at least one module definition is required.")
        staged: List[dict] = []
        staged_keys = set(self._module_keys)
        for index, definition in enumerate(definitions):
            if not isinstance(definition, Mapping):
                return invalid_schema("register_modules",
                                      f"definition {index} is not an object.")
            definition = _clone(dict(definition))
            if not isinstance(definition.get("id"), str) or not definition["id"]:
                return invalid_schema("register_modules",
                                      f"definition {index} has no string id.")
            if not isinstance(definition.get("version"), str) or not definition["version"]:
                return invalid_schema("register_modules",
                                      f"definition {index} has no string version.")
            key = (definition["id"], definition["version"])
            if key in staged_keys:
                existing = next((item for item in [*self._modules, *staged]
                                 if (item.get("id"), item.get("version")) == key), None)
                if existing is not None and existing == definition:
                    continue
                return failure(
                    "INVALID_GRAPH",
                    f"module {definition['id']}@{definition['version']} is already "
                    "registered with different content.",
                    f"/definitions/{index}",
                )
            staged_keys.add(key)
            staged.append(definition)
        with self._lock:
            self._modules.extend(staged)
            self._module_keys = staged_keys
        return {"ok": True, "value": {"registered": len(staged),
                                      "modules": _clone(self._modules)}}

    # -- native library --------------------------------------------------

    def library(self) -> dict:
        """Load the native library lazily and cache it (control side only)."""

        with self._lock:
            if self._library is not None:
                return {"ok": True, "value": self._library}
            try:
                library = load_library(self._library_path)
            except FileNotFoundError as error:
                return sdk_failure(
                    "INTERNAL",
                    "the native engine library is missing; build it with "
                    "`powershell -File packages/native-engine/build.ps1` or set "
                    "ANAE_NATIVE_LIBRARY / library_path. (" + str(error) + ")",
                )
            except OSError as error:
                return internal_error("load_library", error)
            self._library = library
            return {"ok": True, "value": library}

    def native_library(self) -> dict:
        library = self.library()
        if not library["ok"]:
            return library
        path = getattr(library["value"], "path", None) or getattr(library["value"], "_path", None)
        sha256 = None
        if path is not None:
            try:
                sha256 = hashlib.sha256(Path(path).read_bytes()).hexdigest()
            except OSError:
                sha256 = None
        return {"ok": True, "value": {
            "path": str(path) if path is not None else None,
            "sha256": sha256,
            "loaded": True,
        }}

    # -- sessions --------------------------------------------------------

    def _workspace_options(self) -> dict:
        return {
            "modules": self.base_modules(),
            "allowNodeLock": self._allow_node_lock,
            "allowLayerLock": self._allow_layer_lock,
        }

    def _register_session(self, workspace: Any, *, session_id: Optional[str] = None,
                          path: Optional[str] = None,
                          diagnostics: Optional[Sequence[dict]] = None) -> ProjectSession:
        with self._lock:
            identifier = session_id or self.next_id("session")
            if identifier in self._sessions:
                raise ValueError(f"session {identifier} is already open")
            session = ProjectSession(self, workspace, identifier, self._modules,
                                     path=path, diagnostics=diagnostics)
            self._sessions[identifier] = session
            return session

    def create_project(self, graph_id: str = "project", *, seed: int = 42,
                       layers: Optional[Sequence[dict]] = None,
                       session_id: Optional[str] = None) -> dict:
        if self._closed:
            return sdk_failure("INTERNAL", "the SDK is closed.")
        if not isinstance(graph_id, str) or not graph_id:
            return invalid_schema("create_project", "graphId must be a non-empty string.")
        if isinstance(seed, bool) or not isinstance(seed, int):
            return invalid_schema("create_project", "seed must be an integer.")
        document = project_io.default_document(graph_id, seed, layers)
        created = create_subgraph_workspace(document, self._workspace_options())
        if not created["ok"]:
            return created
        session = self._register_session(created["value"], session_id=session_id)
        session._events.append("project.created", session.revision(),
                               {"graphId": graph_id, "seed": seed})
        return {"ok": True, "value": session}

    def open_project_text(self, text: str, *, path: Optional[str] = None,
                          session_id: Optional[str] = None) -> dict:
        if self._closed:
            return sdk_failure("INTERNAL", "the SDK is closed.")
        parsed = project_io.document_from_project_text(text, self._modules)
        if not parsed["ok"]:
            return parsed
        created = create_subgraph_workspace(parsed["value"]["document"],
                                            self._workspace_options())
        if not created["ok"]:
            return created
        session = self._register_session(
            created["value"], session_id=session_id, path=path,
            diagnostics=parsed["value"]["diagnostics"])
        session._events.append("project.opened", session.revision(),
                               {"path": path,
                                "diagnostics": parsed["value"]["diagnostics"]})
        return {"ok": True, "value": session}

    def open_project(self, path: str, *, session_id: Optional[str] = None) -> dict:
        read = project_io.read_project_text(path)
        if not read["ok"]:
            return read
        return self.open_project_text(read["value"]["text"], path=read["value"]["path"],
                                      session_id=session_id)

    def create_session(self, document: Mapping[str, Any], *,
                       session_id: Optional[str] = None) -> dict:
        if self._closed:
            return sdk_failure("INTERNAL", "the SDK is closed.")
        if not isinstance(document, Mapping):
            return invalid_schema("create_session", "the document must be an object.")
        created = create_subgraph_workspace(_clone(dict(document)),
                                            self._workspace_options())
        if not created["ok"]:
            return created
        session = self._register_session(created["value"], session_id=session_id)
        session._events.append("project.opened", session.revision(), {"source": "document"})
        return {"ok": True, "value": session}

    def sessions(self) -> dict:
        with self._lock:
            return {"ok": True, "value": [
                {
                    "sessionId": session.session_id,
                    "graphId": session.revision()["graphId"],
                    "revision": session.revision(),
                    "path": session.path,
                    "closed": session.closed,
                }
                for session in self._sessions.values()
            ]}

    def session(self, session_id: str) -> dict:
        with self._lock:
            session = self._sessions.get(session_id)
        if session is None:
            return not_found("session", f"session {session_id} is not open.")
        return {"ok": True, "value": session}

    def close_session(self, session_id: str) -> dict:
        with self._lock:
            session = self._sessions.pop(session_id, None)
        if session is None:
            return not_found("close_session", f"session {session_id} is not open.")
        session.close()
        return {"ok": True, "value": {"sessionId": session_id, "closed": True}}

    def close(self) -> None:
        with self._lock:
            sessions = list(self._sessions.values())
            self._sessions.clear()
            self._closed = True
        for session in sessions:
            session.close()

    def __enter__(self) -> "Sdk":
        return self

    def __exit__(self, *_exc: Any) -> None:
        self.close()

    # -- convenience passthroughs ---------------------------------------

    def create_and_edit(self, operations: Sequence[Mapping[str, Any]], *,
                        graph_id: str = "project") -> dict:
        """Create a project session and apply the first graph command."""

        created = self.create_project(graph_id)
        if not created["ok"]:
            return created
        session = created["value"]
        applied = session.apply_operations(list(operations))
        if not applied["ok"]:
            self.close_session(session.session_id)
            return applied
        return {"ok": True, "value": {"session": session, "graph": applied["value"]}}


def create_sdk(modules: Sequence[Mapping[str, Any]], **options: Any) -> Sdk:
    """Formal Python authoring entry: build an :class:`Sdk`."""

    return Sdk(modules, **options)


# Public results normalise Core/Workspace diagnostic paths at the SDK boundary.
for _public_method in (
    "list_modules", "describe_module", "register_modules", "library",
    "native_library", "create_project", "open_project", "open_project_text",
    "create_session", "sessions", "session", "close_session", "create_and_edit",
):
    setattr(Sdk, _public_method, public_boundary(getattr(Sdk, _public_method)))
