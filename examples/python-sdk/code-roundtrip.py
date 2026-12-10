"""ANAE graph <-> Python code view demo · M2.5-12.

1. Build a graph through the script facade.
2. ``project.to_code()`` renders the same graph as readable Python.
3. ``anae.from_code()`` rebuilds a project from that code and the render is
   byte-identical.
4. A loop-authored script is imported; its generated code view is the expanded
   graph (loops are not decompiled).

Run from the migration worktree root:

    python -B examples/python-sdk/code-roundtrip.py
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "packages" / "anae-core" / "python"))

import anae  # noqa: E402

OUT = Path(__file__).resolve().parent / "out"


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    print("== ANAE Python SDK / graph <-> code view ==")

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

    code = project.code
    path = project.save_code(OUT / "graph-view.py")
    print("\n--- generated Python view ------------------------------------")
    print(code, end="")
    print("--------------------------------------------------------------")
    print("code file      :", path.relative_to(ROOT))

    rebuilt = anae.from_code(code)
    print("rebuilt        :", rebuilt.revision)
    print("graph equal    :", rebuilt.session.read_graph() == project.session.read_graph())
    if True:
        first = project.render(duration=0.1, sample_rate=48000)
        second = rebuilt.render(duration=0.1, sample_rate=48000)
        print("wav equal      :", first.wav_sha256 == second.wav_sha256)
        print("wav sha256     :", first.wav_sha256)

    loop_source = """import anae

project = anae.Project(graph_id="loop-demo")
with project.edit() as graph:
    mixer = graph.add("mixer", id="mix", inputs=3)
    gain = graph.add("gain", id="out", gain=0.5)
    graph.connect(mixer, gain)
    graph.output(gain)
    for index in range(3):
        osc = graph.add("sine", id=f"osc{index}", frequency=110 * (index + 1))
        graph.connect(osc, mixer, target_port=f"in{index + 1}")
"""
    looped = anae.from_code(loop_source)
    print("\nloop script    :", [node.id for node in looped.graph])
    print("expanded view  :", "for " not in looped.code)

    project.close()
    rebuilt.close()
    looped.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
