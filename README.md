# Sonic Kiln — An Agent-Native Framework for Procedural Audio Synthesis and Sound Design.

面向程序化音频合成与声音设计的 Agent 原生开源框架。

Sonic Kiln is a framework for editable, reusable, programmable sound projects. Its first playable slice uses ANAE Core and a SoundGraph to synthesize a tone or a descending sweep in the browser. Visual graph editing, agent orchestration, feedback-driven refinement, and an open plugin ecosystem are planned.

The core is designed for sound work across film, music and synthesizer patches, product interaction, sound art, research, education, and games. The first prototypes use a small set of science-fiction and mechanical effects, electronic timbres, and interaction cues.

## Repository status

The local Engine Lab can read, edit, and play one graph. Its changes are stored in memory for the current page session. See [status](docs/STATUS.md) for implemented and pending work.

## Try the Engine Lab

Use Node.js 24 and run from the repository root.

```sh
npm ci
npm run dev
```

Open the local address shown by Vite. Play the default 440 Hz tone, save 880 Hz as a tone, and play again. Open the SoundGraph JSON and the Core event to inspect the saved change. Save 9000 Hz to see a rejected edit, or save 1200 Hz as a laser to hear a descending sweep. Playback starts from the Play button.

The local command field also accepts short Chinese instructions such as `把频率改成 880 Hz`, `把音量调到 40%`, and `做一个激光音`. Click `运行并试听` to apply the edit and hear it. The generated graph patch is available below the field. This feature uses local rules.

Click `下载当前工程 WAV` to render the saved graph and duration to a 48 kHz, 16-bit mono WAV. The file name includes the graph revision. Export uses the graph's gain and runs without playback.

For a custom laser, enter the start and end frequencies, duration, gain, and decay start as a percentage of the clip. Click `保存激光音`, then play or download the saved result.

Use the SoundGraph validation demo to run four example graphs and read the validator's result. The demo validates a copy of each example.

The **声音图** panel draws the saved signal path. Select a node to see its ports and parameter ranges. Switch the **声音工程** selector to the triangle-wave example and play it to hear the registered module.

Run `npm test` for the engine slice and `npm run build` for type-checking and the production build.

- [Product scope](docs/PROJECT.md) and [architecture](docs/ARCHITECTURE.md)
- [Public contracts and local checks](docs/contracts/README.md)
- [Roadmap](docs/ROADMAP.md) and [development tasks](docs/development/tasks/README.md)
- [Contributor guide](CONTRIBUTING.md) and [Coding Agent instructions](AGENTS.md)
- [Research references and license review](docs/research/paper-analysis.md)

### ANAE editor

Run `npm run dev:editor` from the repository root and open the local URL printed by Vite. Edit the oscillator frequency, add Gain, and drag from the oscillator output to the gain input. Drag from the gain output to the output input, adjust gain, then preview or export a WAV. The graph is kept in memory and resets when the page is reloaded.
