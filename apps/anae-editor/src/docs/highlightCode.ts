import { tokenizePythonLine, type PythonToken } from "../studio/script/soundGraphToPython.ts";

export type CodeLanguage = "python" | "powershell" | "bash";

export type CodeTokenKind = PythonToken["kind"];

export interface CodeToken {
  readonly kind: CodeTokenKind;
  readonly text: string;
}

const SHELL_KEYWORDS = new Set([
  "export",
  "python",
  "powershell",
  "print",
  "import",
]);

function tokenizeShellLine(line: string): readonly CodeToken[] {
  const tokens: CodeToken[] = [];
  let i = 0;

  while (i < line.length) {
    const ch = line[i]!;

    if (ch === "#") {
      tokens.push({ kind: "comment", text: line.slice(i) });
      break;
    }

    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < line.length && line[j] !== ch) {
        if (line[j] === "\\") j += 1;
        j += 1;
      }
      j = Math.min(line.length, j + 1);
      tokens.push({ kind: "string", text: line.slice(i, j) });
      i = j;
      continue;
    }

    if (ch === "$") {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_:]/.test(line[j]!)) j += 1;
      tokens.push({ kind: "call", text: line.slice(i, j) });
      i = j;
      continue;
    }

    if (ch === "-" && (i === 0 || /\s/.test(line[i - 1]!)) && i + 1 < line.length && /[A-Za-z-]/.test(line[i + 1]!)) {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_-]/.test(line[j]!)) j += 1;
      tokens.push({ kind: "number", text: line.slice(i, j) });
      i = j;
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_.-]/.test(line[j]!)) j += 1;
      const word = line.slice(i, j);
      if (SHELL_KEYWORDS.has(word)) {
        tokens.push({ kind: "keyword", text: word });
      } else {
        tokens.push({ kind: "plain", text: word });
      }
      i = j;
      continue;
    }

    tokens.push({ kind: "plain", text: ch });
    i += 1;
  }

  return tokens;
}

export function highlightCodeBlock(code: string, language: CodeLanguage): readonly (readonly CodeToken[])[] {
  const lines = code.replace(/\r\n/g, "\n").split("\n");
  if (language === "python") {
    return lines.map((line) => tokenizePythonLine(line));
  }
  return lines.map((line) => tokenizeShellLine(line));
}
