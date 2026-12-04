<p align="center">
  <img src="docs/assets/anae-studio-logo.png" alt="ANAE Studio — Agent-Native Audio Engine" width="720">
</p>

# ANAE — An Open-Source, Agent-Native Programmable Audio Engine.

**ANAE Studio — The Shader Graph for Sound.**

ANAE stands for Agent-Native Audio Engine. ANAE Core is the audio engine. ANAE Agent will design and revise sound programs. ANAE Studio is the visual sound programming workbench, and ANAE Runtime will execute sound assets in external hosts.

ANAE starts with game sound effects and procedural game audio. The engine is designed for sound programs across games, film, electronic music, product interaction, and audio experiments. Users can build sounds from DSP nodes today. The roadmap adds reusable subgraphs, exposed parameters, and authoring through natural language or code.

The architecture follows a programming model. Basic DSP is the instruction set, SoundGraph is the programming language, ANAE Core is the execution environment, ANAE Studio is the IDE, ANAE Agent is the programmer, and the community sound library is the standard library.

ANAE Literature Review and Technical Report：https://persona.yuris.top/entry/3062fa86-5765-4cf5-a12f-4fe5c5613219

## Repository status

The browser editor is the current ANAE Studio prototype and the default application. It edits SoundGraph projects, previews the actual stereo output with peak, waveform and spectrum monitoring, and exports WAV or MP3. Projects can carry their WAV and MP3 assets. The [SoundGraph upgrade proposal](docs/development/soundgraph-upgrade.md) is under review. The [status page](docs/STATUS.md) records verification and open issues.

## Try the ANAE editor

Use Node.js 24 and run from the repository root.

```sh
npm ci
npm run dev
```

Once the server is running, open the [ANAE editor on port 5173](http://127.0.0.1:5173/). If port 5173 is already in use, startup reports the conflict.

For the editor deployment and smoke-test steps, see the [Developer B handoff](docs/development/developer-b-handoff.md#from-main-deploy). For the model service, see the [Agent backend guide](services/README.md).

Add modules from the left palette, connect their ports, adjust parameters, then click `试听`. The output monitor shows left and right peaks, a fixed-scale waveform, and a logarithmic spectrum. `导出` saves a `.soundgraph` project or renders a WAV or MP3 file. `导入素材` adds a WAV or MP3 sample player.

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
- [SoundGraph upgrade overview for project owners](docs/development/soundgraph-upgrade-overview.md)
- [Public contracts and local checks](docs/contracts/README.md)
- [SoundGraph specification](docs/contracts/soundgraph.md) and [Plugin SDK specification](docs/contracts/plugin-sdk.md)
- [Roadmap](docs/ROADMAP.md) and [development tasks](docs/development/tasks/README.md)
- [Contributor guide](CONTRIBUTING.md) and [Coding Agent instructions](AGENTS.md)
- [Research references and license review](docs/research/paper-analysis.md)
