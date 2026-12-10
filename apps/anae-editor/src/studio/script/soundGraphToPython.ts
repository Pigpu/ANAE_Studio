import type {
  ModuleDefinition,
  NodeInstance,
  SoundGraph,
} from "../../../../../packages/anae-api-client/src/index.ts";
import type { AgentAttachment } from "../agent/types.ts";

export interface PythonToken {
  readonly kind: "keyword" | "string" | "number" | "comment" | "call" | "ident" | "punct" | "plain";
  readonly text: string;
}

const PYTHON_KEYWORDS = new Set([
  "False",
  "None",
  "True",
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield",
]);

function pyString(value: string): string {
  return JSON.stringify(value);
}

function pyNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  if (Object.is(value, -0)) return "0";
  const rounded = Math.round(value * 1e6) / 1e6;
  return String(rounded);
}

/** Convert any arbitrary SoundGraph node id into a clean, collision-free Python identifier. */
export function toPythonIdentifier(rawId: string, used: Set<string>): string {
  let base = rawId
    .trim()
    .replace(/[^a-zA-Z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (base === "" || /^[0-9]/.test(base)) {
    base = `node_${base || "item"}`;
  }
  if (PYTHON_KEYWORDS.has(base)) {
    base = `${base}_node`;
  }
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${base}_${suffix}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

function findModuleDefinition(
  node: NodeInstance,
  modules: readonly ModuleDefinition[],
): ModuleDefinition | undefined {
  return (
    modules.find((mod) => mod.id === node.moduleId && mod.version === node.moduleVersion) ??
    modules.find((mod) => mod.id === node.moduleId)
  );
}

function formatEndpointRef(
  varName: string,
  portId: string,
  direction: "in" | "out",
  definition: ModuleDefinition | undefined,
): string {
  const ports = direction === "out" ? definition?.outputs : definition?.inputs;
  const isDefaultPort =
    (direction === "out" && portId === "audioOut") ||
    (direction === "in" && portId === "audioIn") ||
    (ports !== undefined && ports.length === 1 && ports[0]?.id === portId);

  if (isDefaultPort) {
    return varName;
  }
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(portId)) {
    return `${varName}.${portId}`;
  }
  return `${varName}.port(${pyString(portId)})`;
}

/**
 * Dynamically projects the live authoritative SoundGraph into clean, idiomatic
 * ANAE target Python SDK code (`import anae / with project.edit() as graph:`).
 *
 * Strictly dynamic: reads all nodes, moduleIds, parameters, connections, timeline
 * events, and output directly from SoundGraph + server module catalog without
 * hardcoding module counts or module names.
 */
export function generateProjectPython(
  graph: SoundGraph | null,
  modules: readonly ModuleDefinition[],
): string {
  if (graph === null) {
    return [
      "import anae",
      "",
      "# No open project yet. Create or open a SoundGraph to sync live Python SDK code.",
      "project = anae.Project(\"untitled\", seed=42)",
      "",
      "with project.edit() as graph:",
      "    pass",
    ].join("\n");
  }

  const lines: string[] = [];
  lines.push("import anae");
  lines.push("");
  lines.push(
    `project = anae.Project(${pyString(graph.graphId)}, seed=${pyNumber(graph.seed)})  # rev ${graph.revision}`,
  );
  lines.push("");
  lines.push("with project.edit() as graph:");

  if (graph.nodes.length === 0) {
    lines.push("    # Empty SoundGraph — add modules from the catalog or ask Agent");
    lines.push("    pass");
  } else {
    const usedVars = new Set<string>(["anae", "project", "graph", "audio"]);
    const nodeVars = new Map<string, string>();
    const nodeDefs = new Map<string, ModuleDefinition | undefined>();

    for (const node of graph.nodes) {
      const varName = toPythonIdentifier(node.id, usedVars);
      const def = findModuleDefinition(node, modules);
      nodeVars.set(node.id, varName);
      nodeDefs.set(node.id, def);

      const args: string[] = [pyString(node.moduleId)];
      if (node.layerId !== undefined && node.layerId !== "" && node.layerId !== "main") {
        args.push(`layer=${pyString(node.layerId)}`);
      }
      if (node.locked === true) {
        args.push("locked=True");
      }

      const paramKeys = Object.keys(node.parameters);
      for (const key of paramKeys) {
        const value = node.parameters[key];
        if (value === undefined) continue;
        if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key) && !PYTHON_KEYWORDS.has(key)) {
          args.push(`${key}=${pyNumber(value)}`);
        } else {
          args.push(`**{${pyString(key)}: ${pyNumber(value)}}`);
        }
      }

      lines.push(`    ${varName} = graph.add(${args.join(", ")})`);
    }

    if (graph.connections.length > 0 || graph.output !== null) {
      lines.push("");
    }

    for (const conn of graph.connections) {
      const fromVar = nodeVars.get(conn.from.nodeId);
      const toVar = nodeVars.get(conn.to.nodeId);
      if (fromVar === undefined || toVar === undefined) continue;
      const fromRef = formatEndpointRef(fromVar, conn.from.portId, "out", nodeDefs.get(conn.from.nodeId));
      const toRef = formatEndpointRef(toVar, conn.to.portId, "in", nodeDefs.get(conn.to.nodeId));
      lines.push(`    graph.connect(${fromRef}, ${toRef})`);
    }

    if (graph.timeline.length > 0) {
      lines.push("");
      for (const ev of graph.timeline) {
        if (ev.type === "trigger") {
          const targetVar = nodeVars.get(ev.target.nodeId);
          if (targetVar === undefined) continue;
          const targetRef = formatEndpointRef(targetVar, ev.target.portId, "in", nodeDefs.get(ev.target.nodeId));
          lines.push(`    graph.schedule(${pyNumber(ev.timeSeconds)}, ${targetRef})`);
        } else {
          const targetVar = nodeVars.get(ev.nodeId);
          if (targetVar === undefined) continue;
          lines.push(
            `    graph.automate(${pyNumber(ev.timeSeconds)}, ${targetVar}, ${pyString(ev.parameterId)}, ${pyNumber(ev.value)})`,
          );
        }
      }
    }

    if (graph.output !== null) {
      const outVar = nodeVars.get(graph.output.nodeId);
      if (outVar !== undefined) {
        const outRef = formatEndpointRef(outVar, graph.output.portId, "out", nodeDefs.get(graph.output.nodeId));
        lines.push(`    graph.output(${outRef})`);
      }
    }
  }

  lines.push("");
  lines.push("audio = project.render(duration=0.5, sample_rate=48000)");
  lines.push(`project.save(${pyString(`${graph.graphId}.soundgraph.json`)})`);

  return lines.join("\n");
}

/**
 * Generates a realistic preview Python SDK script reflecting the user's Agent prompt
 * and multimodal attachments (pure frontend visual prototype awaiting M3 contract).
 */
export function generateAgentPreviewPython(
  prompt: string,
  attachments: readonly AgentAttachment[],
  graph: SoundGraph | null,
): string {
  const cleanPrompt = prompt.trim() || "Design a metallic energy charge pulse";
  const imageNames = attachments.filter((a) => a.kind === "image").map((a) => a.name);
  const audioNames = attachments.filter((a) => a.kind === "audio").map((a) => a.name);
  const graphId = graph?.graphId ?? "agent-draft";

  const lines: string[] = [
    "import anae",
    "",
    `# Agent Draft Preview · Prompt: ${cleanPrompt}`,
  ];
  if (imageNames.length > 0) {
    lines.push(`# Visual reference(s): ${imageNames.join(", ")}`);
  }
  if (audioNames.length > 0) {
    lines.push(`# Audio reference(s): ${audioNames.join(", ")}`);
  }
  lines.push(`project = anae.Project(${pyString(`${graphId}-draft`)}, seed=42)`);
  lines.push("");
  lines.push("with project.edit() as graph:");
  lines.push('    noise = graph.add("anae.white-noise")');
  lines.push('    lowpass = graph.add("anae.lowpass", frequency=1280, resonance=4.5)');
  lines.push('    carrier = graph.add("anae.fm", frequency=260, ratio=2.5, depth=3.2)');
  lines.push('    lfo = graph.add("anae.lfo", frequency=1.4)');
  lines.push('    mix = graph.add("anae.mixer", inputs=2)');
  lines.push('    amp = graph.add("anae.gain", gain=0.42)');
  lines.push("");
  lines.push("    graph.connect(noise, lowpass)");
  lines.push("    graph.connect(lowpass, mix.in1)");
  lines.push("    graph.connect(carrier, mix.in2)");
  lines.push("    graph.connect(mix, amp)");
  lines.push("    graph.connect(lfo, amp.modulationIn)");
  lines.push("    graph.output(amp)");
  lines.push("");
  lines.push("audio = project.render(duration=1.2, sample_rate=48000)");

  return lines.join("\n");
}

/** Lightweight, XSS-safe Python line tokenizer for clean syntax highlighting. */
export function tokenizePythonLine(line: string): readonly PythonToken[] {
  const tokens: PythonToken[] = [];
  let i = 0;
  const len = line.length;

  while (i < len) {
    const ch = line[i]!;

    // Comment
    if (ch === "#") {
      tokens.push({ kind: "comment", text: line.slice(i) });
      break;
    }

    // String literal (single or double quotes)
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < len) {
        if (line[j] === "\\" && j + 1 < len) {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      tokens.push({ kind: "string", text: line.slice(i, j) });
      i = j;
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch) || (ch === "-" && i + 1 < len && /[0-9]/.test(line[i + 1]!))) {
      let j = i + 1;
      while (j < len && /[0-9._eE+-]/.test(line[j]!)) j += 1;
      tokens.push({ kind: "number", text: line.slice(i, j) });
      i = j;
      continue;
    }

    // Identifier / keyword / function call
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[a-zA-Z0-9_]/.test(line[j]!)) j += 1;
      const word = line.slice(i, j);
      if (PYTHON_KEYWORDS.has(word)) {
        tokens.push({ kind: "keyword", text: word });
      } else if (line[j] === "(") {
        tokens.push({ kind: "call", text: word });
      } else {
        tokens.push({ kind: "ident", text: word });
      }
      i = j;
      continue;
    }

    // Punctuation
    if (/[()[\]{}.,:=*+-]/.test(ch)) {
      tokens.push({ kind: "punct", text: ch });
      i += 1;
      continue;
    }

    // Whitespace / other
    let j = i + 1;
    while (j < len && !/[#"'0-9a-zA-Z_()[\]{}.,:=*+-]/.test(line[j]!)) j += 1;
    tokens.push({ kind: "plain", text: line.slice(i, j) });
    i = j;
  }

  return tokens;
}
