"""Audio and analysis values returned by the :mod:`anae` script facade.

``Audio`` is a plain offline buffer: the facade never opens an audio device and
never applies playback gain. Hosts (browser Studio, desktop shell) still own
user-gesture playback; scripts can inspect, analyze, save or hand the WAV bytes
to any host.
"""

from __future__ import annotations

from array import array
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Mapping, Optional, Sequence

from anae_sdk import analysis as sdk_analysis

from .models import Revision

__all__ = ["Audio", "Analysis"]


@dataclass(frozen=True)
class Analysis:
    """Objective readings for one offline render (peak, RMS, estimate)."""

    frame_count: int
    sample_rate: int
    channels: int
    duration_seconds: float
    peak: float
    rms: float
    frequency_estimate_hz: Optional[float]
    readings: Mapping[str, Any] = field(default_factory=dict, repr=False)

    @classmethod
    def from_plain(cls, value: Mapping[str, Any]) -> "Analysis":
        frequency = value.get("frequencyEstimateHz")
        return cls(
            frame_count=int(value.get("frames", 0) or 0),
            sample_rate=int(value.get("sampleRate", 0) or 0),
            channels=int(value.get("channels", 0) or 0),
            duration_seconds=float(value.get("durationSeconds", 0.0) or 0.0),
            peak=float(value.get("peak", 0.0) or 0.0),
            rms=float(value.get("rms", 0.0) or 0.0),
            frequency_estimate_hz=float(frequency) if isinstance(frequency, (int, float)) else None,
            readings=dict(value),
        )


@dataclass
class Audio:
    """One offline render (or preview) returned by ``project.render``."""

    samples: Sequence[float]
    sample_rate: int
    channels: int
    frames: int
    wav_bytes: Optional[bytes] = None
    wav_sha256: Optional[str] = None
    stats: Mapping[str, Any] = field(default_factory=dict, repr=False)
    render_allocations: int = 0
    revision: Optional[Revision] = None
    revision_after: Optional[Revision] = None
    readings: Mapping[str, Any] = field(default_factory=dict, repr=False)

    @classmethod
    def from_plain(cls, value: Mapping[str, Any]) -> "Audio":
        samples = value.get("samples")
        if not isinstance(samples, (array, list, tuple)):
            samples = ()
        revision = value.get("revision")
        revision_after = value.get("revisionAfter")
        return cls(
            samples=samples,
            sample_rate=int(value.get("sampleRate", 0) or 0),
            channels=int(value.get("channels", 1) or 1),
            frames=int(value.get("frames", 0) or 0),
            wav_bytes=value.get("wav") if isinstance(value.get("wav"), (bytes, bytearray)) else None,
            wav_sha256=value.get("wavSha256") if isinstance(value.get("wavSha256"), str) else None,
            stats=dict(value.get("stats") or {}),
            render_allocations=int(value.get("renderAllocations", 0) or 0),
            revision=Revision.from_plain(revision) if isinstance(revision, Mapping) else None,
            revision_after=(Revision.from_plain(revision_after)
                            if isinstance(revision_after, Mapping) else None),
            readings=dict(value),
        )

    # -- convenience --------------------------------------------------------
    @property
    def duration_seconds(self) -> float:
        if not self.sample_rate:
            return 0.0
        return self.frames / float(self.sample_rate)

    def __len__(self) -> int:
        return self.frames

    def channel(self, index: int) -> list[float]:
        """Interleaved -> one channel as a Python float list."""

        if not 0 <= index < self.channels:
            raise IndexError(f"channel {index} out of range (channels={self.channels})")
        return [float(self.samples[frame * self.channels + index])
                for frame in range(self.frames)]

    def to_wav(self) -> bytes:
        """The 16-bit PCM WAV bytes (rendered by the accepted SDK encoder)."""

        if self.wav_bytes is not None:
            return bytes(self.wav_bytes)
        if not self.samples:
            raise ValueError("this Audio has neither WAV bytes nor samples")
        return sdk_analysis.encode_wav_bytes(self.samples, self.sample_rate, self.channels)

    def save(self, path: str | Path) -> Path:
        target = Path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(self.to_wav())
        return target

    def analyze(self) -> Analysis:
        """Objective readings for this buffer."""

        def _unwrap(result: Any) -> Mapping[str, Any]:
            if isinstance(result, Mapping) and result.get("ok") and \
                    isinstance(result.get("value"), Mapping):
                return result["value"]
            return result if isinstance(result, Mapping) else {}

        if self.samples:
            reading = sdk_analysis.analyze_samples(
                self.samples, self.sample_rate, self.channels)
            return Analysis.from_plain(_unwrap(reading))
        wav = self.to_wav()
        parsed = _unwrap(sdk_analysis.parse_pcm16_wav(wav))
        samples = parsed.get("samples") or []
        channels = int(parsed.get("channels", self.channels) or 1)
        sample_rate = int(parsed.get("sampleRate", self.sample_rate) or self.sample_rate)
        reading = sdk_analysis.analyze_samples(samples, sample_rate, channels)
        return Analysis.from_plain(_unwrap(reading))
