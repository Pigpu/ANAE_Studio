"""ANAE Python 脚本门面（`import anae`）快速开始示例 · M2.5-11.

与卡片里的参考写法一致：短模块名、关键字参数、上下文事务、端口推断、
`Audio` 对象、`.anae` 工程保存与重开。

从迁移根目录运行：

    python -B examples/python-sdk/quick-start.py
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "packages" / "anae-core" / "python"))

import anae  # noqa: E402

OUT = Path(__file__).resolve().parent / "out"
PROJECT_PATH = OUT / "quick-start.anae"
WAV_PATH = OUT / "quick-start.wav"
DURATION = 0.5
SAMPLE_RATE = 48000


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    print("== ANAE Python SDK / bpy-style facade ==")

    project = anae.Project()
    with project.edit() as graph:
        noise = graph.add("noise.white")
        lowpass = graph.add("filter.lowpass", cutoff=1200)
        gain = graph.add("gain", value=0.5)
        lfo = graph.add("lfo", rate=0.9)

        graph.connect(noise, lowpass)
        graph.connect(lowpass, gain)
        graph.connect(lfo, gain.modulation)
        graph.output(gain)

    print("graph          :", project.graph)
    print("revision       :", project.revision)
    print("nodes          :", [(node.id, node.module) for node in project.graph])
    print("connections    :", [(item["from"]["portId"], item["to"]["portId"])
                              for item in project.graph.connections])

    audio = project.render(duration=DURATION, sample_rate=SAMPLE_RATE)
    analysis = audio.analyze()
    print("audio          :", f"{audio.frames} frames / {audio.channels} ch / "
                              f"{audio.duration_seconds:.3f} s")
    print("wav sha256     :", audio.wav_sha256)
    print("render alloc   :", audio.render_allocations)
    print("peak / rms     :", f"{analysis.peak:.6f} / {analysis.rms:.6f}")
    audio.save(WAV_PATH)
    print("wav            :", WAV_PATH.relative_to(ROOT))

    project.save(PROJECT_PATH)
    print("project        :", PROJECT_PATH.relative_to(ROOT), project.revision)
    project.close()

    reopened = anae.open(PROJECT_PATH)
    first = reopened.render(duration=DURATION, sample_rate=SAMPLE_RATE)
    print("reopened       :", reopened.revision)
    print("same wav       :", first.wav_sha256 == audio.wav_sha256)
    reopened.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
