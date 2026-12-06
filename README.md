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

M2-R development continues on [`soundgraph`](https://github.com/cks-aoba/ANAE_Studio/tree/soundgraph). The [branch and milestone guide](docs/development/github-branches.md) maps GitHub branches to the development plan.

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

## Design

### ANAE Core

Core manages the editable graph and its revision history. Each edit is a structured transaction. Core checks module versions, parameters, connections, locks, and the expected revision before applying the batch. A rejected batch leaves the graph intact. The SDK takes a validated snapshot to the rendering backend. The browser prototype uses Web Audio for live preview and offline export. [Core technical report](docs/development/reports/anae-core.md) · [Core SDK](docs/contracts/core-sdk.md)

### SoundGraph and Sub SoundGraph

SoundGraph is the portable data model for a sound program. It describes versioned modules, typed connections, parameters, automation, timeline events, layers, and output. Studio displays and edits this graph. The renderer executes a plan derived from it.

A Sound Subgraph packages part of a graph behind named ports and exposed parameters. For example, a designer can package a filter and a gain stage, expose a tone control, and reuse the chain on different sounds. The current editor can open, edit, and save projects with reusable source subgraphs and independent instance parameters. M2-R is extending this to multiple audio inputs and outputs, control and event ports in both directions, nested definitions, and samples inside subgraphs. [SoundGraph technical report](docs/development/reports/soundgraph.md) · [Subgraph implementation plan](docs/development/m2-r-subgraph-implementation.md)

### Agent-Native Design

Studio and Agent edit the same SoundGraph through the public SDK. An Agent reads machine-readable module definitions, resolves ports and parameters by stable IDs, and proposes operations a person can inspect and edit in Studio. For example, two layers can share one modulation source. Because that relationship is represented by actual connections, a caller can find the shared source and change its rate without selecting nodes by display name. The SDK applies the same validation, lock, and revision rules to edits from either caller. [Architecture](docs/ARCHITECTURE.md) · [SoundGraph specification](docs/contracts/soundgraph.md)

### Agent Framework

The text prototype passes the request and project context to a local model service. It requests a sound plan, then asks the model for structured graph operations. Studio validates those operations and applies them to a draft copy through the SDK. The user can hear the rendered draft, export it, discard it, or apply it to the project. Once M2-R passes acceptance, M3 will compare complete structured graph generation, batched edits, and interactive tool calls on the same tasks. The comparison will measure how often the result runs and meets the design constraints, how much time and model usage it takes, and how the rendered sound is judged in listening tests. [Agent technical report](docs/development/reports/anae-agent.md) · [Agent SDK](docs/contracts/agent-sdk-specification.md)
