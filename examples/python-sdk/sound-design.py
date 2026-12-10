"""ANAE 完整声音设计示例 · M2.5-13.

Covered in one script:

* a subgraph definition with a public parameter and an internal envelope;
* a second graph layer;
* an embedded sample imported from a WAV file;
* subgraph call nodes and a normal rendering chain;
* graph -> code (with extracted sample assets) -> graph round-trip.

Run from the migration worktree root:

    python -B examples/python-sdk/sound-design.py
"""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "packages" / "anae-core" / "python"))

import anae  # noqa: E402

OUT = Path(__file__).resolve().parent / "out"


def make_sample_wav() -> Path:
    OUT.mkdir(parents=True, exist_ok=True)
    target = OUT / "sound-design-sample.wav"
    seed_project = anae.Project(graph_id="sample-source")
    with seed_project.edit() as graph:
        source = graph.add("sine", frequency=330)
        gain = graph.add("gain", value=0.25)
        graph.connect(source, gain)
        graph.output(gain)
    seed_project.render(duration=0.4).save(target)
    seed_project.close()
    return target


def main() -> int:
    print("== ANAE sound design: subgraph + layers + envelopes + samples ==")
    sample_path = make_sample_wav()

    project = anae.Project(graph_id="sound-design-demo")

    # 1) subgraph definition with public parameter and internal envelope
    pulse = project.subgraph("energy-pulse", description="Short pitched pulse")
    with pulse.edit() as sub:
        osc = sub.add("sine")
        amp = sub.add("gain", gain=0.8)
        sub.connect(osc, amp)
        sub.output(amp)
        sub.expose(osc, "frequency", name="pitchHz", minimum=40,
                   maximum=2000, default=440)
        sub.expose(amp, "gain", name="intensity", minimum=0, maximum=1,
                   default=0.8)
        amp.envelope("gain", [(0.0, 0.8), (0.12, 0.0)])

    # 2) sample + second layer + call nodes
    sample = project.add_sample(sample_path, name="tone.wav")
    with project.edit() as graph:
        drums = graph.add_layer("Drums", id="drums")
        pulse_a = graph.add(pulse, id="pulse-a", pitchHz=550, intensity=0.4)
        pulse_b = graph.add(pulse, id="pulse-b", pitchHz=330, intensity=0.6)
        player = graph.add("sample.player", id="tone", sample=sample, layer=drums)
        mix = graph.add("mixer", id="mix", inputs=3)
        graph.connect(pulse_a, mix, target_port="in1")
        graph.connect(pulse_b, mix, target_port="in2")
        graph.connect(player, mix, target_port="in3")
        master = graph.add("gain", id="master", value=0.2)
        graph.connect(mix, master)
        graph.output(master)

    print("layers         :", [layer["id"] for layer in
                                 project.session.read_graph()["layers"]])
    print("subgraphs      :", [definition["id"] for definition in project.subgraph_definitions])
    print("samples        :", [item.name for item in project.samples])
    print("nodes          :", [(node.id, node.module) for node in project.graph])
    audio = project.render(duration=0.5)
    print("render         :", audio.frames, "frames /", audio.wav_sha256[:16],
          "/ peak", round(audio.analyze().peak, 4))

    code = project.code
    path = project.save_code(OUT / "sound-design-view.py")
    print("code file      :", path.relative_to(ROOT))
    print("extracted      :", [item.name for item in (OUT / "assets").iterdir()])

    rebuilt = anae.from_code(code, base_dir=OUT)
    print("rebuilt        :", rebuilt.revision)
    print("graph equal    :", rebuilt.session.read_graph() == project.session.read_graph())
    print("defs equal     :", rebuilt.subgraph_definitions == project.subgraph_definitions)
    print("wav equal      :", rebuilt.render(duration=0.5).wav_sha256 == audio.wav_sha256)

    project.close()
    rebuilt.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
