/**
 * A small, dependency-free Markdown renderer for the Agent transcript.
 *
 * Safety: the whole source is HTML-escaped before any formatting is applied and
 * only a fixed set of tags is ever produced. Raw HTML in model output therefore
 * stays visible text. Links are limited to http(s) and mailto URLs.
 *
 * Streaming: incomplete markers are not treated as errors. An unclosed `**`
 * stays literal until its partner arrives; an unclosed fenced block renders as
 * a code block of the remaining text, so text never jumps back to raw markdown.
 */

const FENCE = /```([A-Za-z0-9_+-]*)?\r?\n?([\s\S]*?)(?:```|$)/g;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeUrl(url: string): string | null {
  const trimmed = url.trim();
  if (/^https?:\/\/[^\s]+$/i.test(trimmed) || /^mailto:[^\s]+$/i.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  return null;
}

function renderInline(source: string, escaped: boolean): string {
  let text = escaped ? source : escapeHtml(source);
  // Inline code first: its contents must not receive emphasis or links.
  text = text.replace(/`([^`\n]+)`/g, (_match, code: string) =>
    `<code>${escapeHtml(code)}</code>`);
  // Links (only safe schemes; a rejected link keeps its label text).
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label: string, url: string) => {
    const safe = sanitizeUrl(url);
    return safe === null ? label : `<a href="${safe}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  // Bold before italic so `**x**` is not parsed as two italics.
  text = text.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
  text = text.replace(/(^|[^_])_([^_\n]+)_(?!_)/g, "$1<em>$2</em>");
  text = text.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  return text;
}

function renderTable(lines: string[]): string | null {
  if (lines.length < 2) return null;
  const header = lines[0]!.trim();
  const separator = lines[1]!.trim();
  if (!header.startsWith("|") || !/^\|[\s:|-]+\|$/.test(separator)) return null;
  const cells = (line: string): string[] =>
    line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
  const head = cells(header);
  if (head.length === 0) return null;
  const body = lines.slice(2).map(cells);
  const html = [`<table><thead><tr>${head.map((cell) =>
    `<th>${renderInline(cell, false)}</th>`).join("")}</tr></thead>`];
  if (body.length > 0) {
    html.push("<tbody>", ...body.map((row) =>
      `<tr>${row.map((cell) => `<td>${renderInline(cell, false)}</td>`).join("")}</tr>`), "</tbody>");
  }
  html.push("</table>");
  return html.join("");
}

/** Render one Markdown source into safe HTML. */
export function renderMarkdown(source: string): string {
  if (!source) return "";
  const placeholders: string[] = [];
  const keep = (html: string): string => {
    const token = `\u0000${placeholders.length}\u0000`;
    placeholders.push(html);
    return token;
  };
  const text = source.replace(/\u0000/g, "");
  // Fenced code blocks: also accept an unclosed fence while streaming.
  const withoutFences = text.replace(FENCE, (_match, language: string, body: string) => {
    const lang = (language ?? "").trim();
    const cls = lang ? ` class="language-${escapeHtml(lang)}"` : "";
    return keep(`<pre><code${cls}>${escapeHtml(body.replace(/\n$/, ""))}</code></pre>`);
  });
  const lines = withoutFences.split(/\r?\n/);
  const blocks: string[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let quote: string[] = [];
  let table: string[] | null = null;

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return;
    blocks.push(`<p>${paragraph.map((line) => renderInline(line, false)).join("<br>")}</p>`);
    paragraph = [];
  };
  const flushList = (): void => {
    if (list === null || list.items.length === 0) { list = null; return; }
    const tag = list.ordered ? "ol" : "ul";
    blocks.push(`<${tag}>${list.items.map((item) => `<li>${renderInline(item, false)}</li>`).join("")}</${tag}>`);
    list = null;
  };
  const flushQuote = (): void => {
    if (quote.length === 0) return;
    blocks.push(`<blockquote>${quote.map((line) => renderInline(line, false)).join("<br>")}</blockquote>`);
    quote = [];
  };
  const flushTable = (): void => {
    if (table === null) return;
    const rendered = renderTable(table);
    if (rendered !== null) blocks.push(rendered);
    table = null;
  };
  const flushAll = (): void => {
    flushParagraph();
    flushList();
    flushQuote();
    flushTable();
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    if (trimmed === "") {
      flushAll();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading !== null) {
      flushAll();
      const level = heading[1]!.length;
      blocks.push(`<h${level}>${renderInline(heading[2]!, false)}</h${level}>`);
      continue;
    }
    if (/^[-*_]{3,}$/.test(trimmed)) {
      flushAll();
      blocks.push("<hr>");
      continue;
    }
    if (trimmed.startsWith("|")) {
      if (table === null) { flushParagraph(); flushList(); flushQuote(); table = []; }
      table.push(trimmed);
      continue;
    }
    flushTable();
    const unordered = /^[-*+]\s+(.*)$/.exec(trimmed);
    const ordered = /^\d+[.)]\s+(.*)$/.exec(trimmed);
    if (unordered !== null || ordered !== null) {
      flushParagraph();
      flushQuote();
      const isOrdered = ordered !== null;
      if (list === null || list.ordered !== isOrdered) {
        flushList();
        list = { ordered: isOrdered, items: [] };
      }
      list.items.push((ordered ?? unordered)![1]!);
      continue;
    }
    flushList();
    if (trimmed.startsWith("> ")) {
      quote.push(trimmed.slice(2));
      continue;
    }
    flushQuote();
    paragraph.push(line);
  }
  flushAll();

  let html = blocks.join("\n");
  html = html.replace(/\u0000(\d+)\u0000/g, (_match, index: string) =>
    placeholders[Number(index)] ?? "");
  return html;
}
