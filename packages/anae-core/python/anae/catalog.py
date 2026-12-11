"""Module catalog for the :mod:`anae` script facade.

The accepted production catalog is the 28-version JSON shipped with
``anae_sdk`` (``packages/anae-core/python/anae_sdk/module-catalog.json``). This
module adds:

* short, script-friendly module names (``noise.white``, ``filter.lowpass``,
  ``gain``, ``lfo``, ...) resolved to canonical ``id@version`` definitions;
* a deterministic version policy (latest registered version unless the caller
  writes ``id@version``);
* detached copies so callers cannot mutate the SDK's registered catalog.

No new module definition, Schema or engine module is introduced here.
"""

from __future__ import annotations

import copy
import re
from dataclasses import dataclass
from typing import Any, Iterable, Iterator, List, Mapping, Optional, Sequence, Tuple

from .errors import UnknownModule

__all__ = ["Catalog", "CatalogEntry", "default_catalog", "SHORT_NAMES"]

#: Script names for the 28 accepted definitions. The canonical ``id`` and
#: ``id@version`` forms are always accepted as well; unknown aliases are
#: rejected rather than guessed. New plugin namespaces should be reviewed
#: before being added here (a public naming decision, not engine behaviour).
SHORT_NAMES = {
    # oscillators
    "sine": "anae.sine",
    "oscillator.sine": "anae.sine",
    "osc.sine": "anae.sine",
    "fm": "anae.fm",
    "oscillator.fm": "anae.fm",
    "triangle": "anae.triangle",
    "oscillator.triangle": "anae.triangle",
    "square": "anae.square",
    "oscillator.square": "anae.square",
    "sawtooth": "anae.sawtooth",
    "oscillator.sawtooth": "anae.sawtooth",
    # noise sources
    "noise": "anae.white-noise",
    "noise.white": "anae.white-noise",
    "noise.pink": "anae.pink-noise",
    "noise.burst": "anae.noise-burst",
    # filters
    "lowpass": "anae.lowpass",
    "filter.lowpass": "anae.lowpass",
    "highpass": "anae.highpass",
    "filter.highpass": "anae.highpass",
    "bandpass": "anae.bandpass",
    "filter.bandpass": "anae.bandpass",
    "notch": "anae.notch",
    "filter.notch": "anae.notch",
    "parametric-eq": "anae.parametric-eq",
    "filter.parametric-eq": "anae.parametric-eq",
    "eq": "anae.parametric-eq",
    # drive / effects
    "distortion": "anae.distortion",
    "drive.distortion": "anae.distortion",
    "saturation": "anae.saturation",
    "drive.saturation": "anae.saturation",
    "delay": "anae.delay",
    "effect.delay": "anae.delay",
    "reverb": "anae.reverb",
    "effect.reverb": "anae.reverb",
    "modal": "anae.modal-resonator",
    "modal-resonator": "anae.modal-resonator",
    "effect.modal": "anae.modal-resonator",
    # dynamics
    "compressor": "anae.compressor",
    "dynamics.compressor": "anae.compressor",
    "limiter": "anae.limiter",
    "dynamics.limiter": "anae.limiter",
    # routing / modulation / events / samples
    "gain": "anae.gain",
    "pan": "anae.pan",
    "mixer": "anae.mixer",
    "lfo": "anae.lfo",
    "control.lfo": "anae.lfo",
    "gate": "anae.gate",
    "event.gate": "anae.gate",
    "event-source": "anae.event-source",
    "event.source": "anae.event-source",
    "sample.player": "anae.sample-player",
    "sample-player": "anae.sample-player",
}

_VERSION_PATTERN = re.compile(r"^\d+(?:\.\d+)*$")


def _version_tuple(version: str) -> Tuple[int, ...]:
    return tuple(int(part) for part in str(version).split(".") if part.isdigit()) or (0,)


@dataclass(frozen=True)
class CatalogEntry:
    """One resolved ``id@version`` definition."""

    definition: Mapping[str, Any]
    requested: str

    @property
    def module_id(self) -> str:
        return str(self.definition.get("id"))

    @property
    def version(self) -> str:
        return str(self.definition.get("version"))

    @property
    def key(self) -> str:
        return f"{self.module_id}@{self.version}"


class Catalog:
    """Detached production catalog plus script-name resolution."""

    def __init__(self, definitions: Sequence[Mapping[str, Any]]) -> None:
        self._definitions: List[dict] = [copy.deepcopy(dict(item)) for item in definitions]
        self._by_id: dict[str, List[dict]] = {}
        for definition in self._definitions:
            module_id = definition.get("id")
            if not isinstance(module_id, str) or not module_id:
                raise ValueError("every module definition needs a non-empty string id")
            self._by_id.setdefault(module_id, []).append(definition)
        for versions in self._by_id.values():
            versions.sort(key=lambda item: _version_tuple(str(item.get("version", "0"))))

    # -- container behaviour ------------------------------------------------
    def __len__(self) -> int:
        return len(self._definitions)

    def __iter__(self) -> Iterator[dict]:
        for definition in self._definitions:
            yield copy.deepcopy(definition)

    def __getitem__(self, name: str) -> CatalogEntry:
        return self.resolve(name)

    @property
    def definitions(self) -> List[dict]:
        return [copy.deepcopy(definition) for definition in self._definitions]

    @property
    def module_ids(self) -> List[str]:
        return sorted(self._by_id)

    # -- resolution ---------------------------------------------------------
    def resolve(self, name: str) -> CatalogEntry:
        """Resolve a canonical id, ``id@version`` or registered short name."""

        if not isinstance(name, str) or not name.strip():
            raise UnknownModule("the module name must be a non-empty string")
        requested = name.strip()
        identifier, version = requested, None
        if "@" in requested:
            identifier, version = requested.rsplit("@", 1)
            if not _VERSION_PATTERN.match(version):
                raise UnknownModule(f"{requested!r} is not a known module name; "
                                    "use 'module.name' or 'anae.module-id@x.y.z'")
        canonical = SHORT_NAMES.get(identifier.lower())
        if canonical is None:
            lowered = identifier.lower()
            if lowered in self._by_id:
                canonical = lowered
            elif identifier in self._by_id:
                canonical = identifier
            elif lowered.startswith("anae.") and lowered in self._by_id:
                canonical = lowered
            else:
                known = ", ".join(sorted(SHORT_NAMES)[:8])
                raise UnknownModule(
                    f"{requested!r} is not a known module name (examples: {known})"
                )
        versions = self._by_id.get(canonical)
        if not versions:
            raise UnknownModule(f"{requested!r} resolved to {canonical}, which is not registered")
        if version is None:
            chosen = versions[-1]
        else:
            matches = [item for item in versions if str(item.get("version")) == version]
            if not matches:
                available = ", ".join(str(item.get("version")) for item in versions)
                raise UnknownModule(
                    f"{canonical}@{version} is not registered (available: {available})"
                )
            chosen = matches[0]
        return CatalogEntry(definition=copy.deepcopy(chosen), requested=requested)

    def versions(self, module_id: str) -> List[str]:
        canonical = SHORT_NAMES.get(str(module_id).lower(), module_id)
        return [str(item.get("version")) for item in self._by_id.get(canonical, [])]

    def find(self, text: Optional[str] = None, *, kind: Optional[str] = None,
             module_id: Optional[str] = None) -> List[CatalogEntry]:
        """Search definitions by id/description/port kind (case-insensitive)."""

        needle = (text or "").strip().lower()
        results: List[CatalogEntry] = []
        for definition in self._definitions:
            if module_id is not None and definition.get("id") != module_id:
                continue
            if kind is not None:
                ports = list(definition.get("inputs") or []) + list(definition.get("outputs") or [])
                if not any(port.get("kind") == kind for port in ports):
                    continue
            if needle:
                haystack = " ".join([
                    str(definition.get("id", "")),
                    str(definition.get("description", "")),
                    " ".join(str(parameter.get("id", ""))
                             for parameter in definition.get("parameters") or []),
                ]).lower()
                if needle not in haystack:
                    continue
            results.append(CatalogEntry(definition=copy.deepcopy(definition),
                                        requested=str(definition.get("id"))))
        return results

    def describe(self, name: str) -> dict:
        return copy.deepcopy(dict(self.resolve(name).definition))


def default_catalog() -> Catalog:
    """The production 28-version catalog shipped with ``anae_sdk``."""

    from anae_sdk.module_catalog import load_module_catalog

    return Catalog(load_module_catalog())
