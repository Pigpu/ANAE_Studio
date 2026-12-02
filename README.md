# Sonic Kiln — An Agent-Native Framework for Procedural Audio Synthesis and Sound Design.

面向程序化音频合成与声音设计的 Agent 原生开源框架。

Sonic Kiln is a framework for editable, reusable, programmable sound projects. Its first playable slice uses ANAE Core and a SoundGraph to synthesize and process audio in the browser. Visual graph editing, agent orchestration, feedback-driven refinement, and an open plugin ecosystem are planned.

The core is designed for sound work across film, music and synthesizer patches, product interaction, sound art, research, education, and games. The first prototypes use a small set of science-fiction and mechanical effects, electronic timbres, and interaction cues.

## Repository status

The ANAE editor is the default application. It edits SoundGraph projects, previews the actual stereo output with peak, waveform and spectrum monitoring, and exports WAV or MP3. Projects can carry their WAV and MP3 assets. See [status](docs/STATUS.md) for implemented and pending work.

## Try the ANAE editor

Use Node.js 24 and run from the repository root.

```sh
npm ci
npm run dev
```

Open the local address printed by Vite. Add modules from the left palette, connect their ports, adjust parameters, then click `试听`. The output monitor shows left and right peaks, a fixed-scale waveform, and a logarithmic spectrum. `导出` saves a `.soundgraph` project or renders a WAV or MP3 file. `导入素材` adds a WAV or MP3 sample player.

The editor also supports undo and redo, node and layer locks, timeline gate events, stereo panning, effects, portable projects with embedded assets, and browser import of version 1 and version 2 project files.

## Commands

```sh
npm run dev          # ANAE editor development server
npm run build        # type-check and build the ANAE editor
npm test             # full TypeScript regression suite
npm run dev:editor   # same editor command used by existing scripts
npm run build:editor # editor build used by existing scripts
npm run dev:clap     # CLAP laser renderer on http://127.0.0.1:5174/
```

The editor and CLAP renderer use separate Vite dependency caches (`node_modules/.vite-editor` and `node_modules/.vite-clap`). To run both at once, start one normally and add `--bypass-lock` to the second command. For example:

```sh
npm run dev
npm run dev:clap -- --bypass-lock
```

The CLAP experiment has its own browser entry and Python scoring flow. See [benchmarks/clap/README.md](benchmarks/clap/README.md).

## Documents

- [Product scope](docs/PROJECT.md) and [architecture](docs/ARCHITECTURE.md)
- [Public contracts and local checks](docs/contracts/README.md)
- [Roadmap](docs/ROADMAP.md) and [development tasks](docs/development/tasks/README.md)
- [Contributor guide](CONTRIBUTING.md) and [Coding Agent instructions](AGENTS.md)
- [Research references and license review](docs/research/paper-analysis.md)