import {
  DOC_SECTIONS,
  MODULE_REFERENCE_ROWS,
  type DocBlock,
  type DocSection,
  type ModuleFilterCategory,
  type ModuleReferenceRow,
} from "./pythonSdkContent.ts";

export interface DocSearchResult {
  readonly id: string;
  readonly sectionId: string;
  readonly sectionNumber: string;
  readonly title: string;
  readonly subtitle: string;
  readonly badge: string;
}

export interface OutlineEntry {
  readonly id: string;
  readonly text: string;
  readonly level: 2 | 3;
}

function stripInlineMarkdown(raw: string): string {
  return raw.replace(/`([^`]+)`/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1");
}

function blockSearchText(block: DocBlock): string {
  switch (block.kind) {
    case "paragraph":
    case "subheading":
    case "callout":
      return stripInlineMarkdown(block.text);
    case "list":
      return block.items.map(stripInlineMarkdown).join(" ");
    case "code":
      return block.code;
    case "code-tabs":
      return block.tabs.map((t) => `${t.label} ${t.code}`).join(" ");
    case "table":
      return block.rows.map((r) => r.map(stripInlineMarkdown).join(" ")).join(" ");
    case "module-table":
      return block.rows
        .map((r) => `${r.shortName} ${r.canonicalId} ${r.description} ${r.parameters} ${r.ports}`)
        .join(" ");
    case "faq":
      return block.items.map((f) => `${f.question} ${stripInlineMarkdown(f.answer)}`).join(" ");
  }
}

/** Filters Chapter 12's module table by category and free-text query across names, params, and ports. */
export function filterModuleReference(
  rows: readonly ModuleReferenceRow[],
  category: ModuleFilterCategory,
  query: string,
): readonly ModuleReferenceRow[] {
  const q = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (category !== "all" && row.category !== category) return false;
    if (q === "") return true;
    const hay = `${row.shortName} ${row.canonicalId} ${row.description} ${row.parameters} ${row.ports}`
      .replace(/`/g, "")
      .toLowerCase();
    return hay.includes(q);
  });
}

/** Searches across chapters, subsections, modules, and FAQ items for instant Ctrl+K jump navigation. */
export function searchSdkDocs(
  query: string,
  sections: readonly DocSection[] = DOC_SECTIONS,
  modules: readonly ModuleReferenceRow[] = MODULE_REFERENCE_ROWS,
): readonly DocSearchResult[] {
  const q = query.trim().toLowerCase();
  if (q === "") return [];

  const results: DocSearchResult[] = [];
  const seen = new Set<string>();

  for (const section of sections) {
    const titleMatch = section.title.toLowerCase().includes(q) || section.summary.toLowerCase().includes(q);
    if (titleMatch) {
      results.push({
        id: `sec-${section.id}`,
        sectionId: section.id,
        sectionNumber: section.number,
        title: `${section.number}. ${section.title}`,
        subtitle: section.summary,
        badge: "章节",
      });
      seen.add(section.id);
    }

    for (const block of section.blocks) {
      if (block.kind === "subheading" && block.text.toLowerCase().includes(q)) {
        results.push({
          id: `sub-${block.id}`,
          sectionId: block.id,
          sectionNumber: section.number,
          title: block.text,
          subtitle: `${section.number}. ${section.title}`,
          badge: "小节",
        });
      } else if (block.kind === "faq") {
        for (const item of block.items) {
          const hay = `${item.question} ${stripInlineMarkdown(item.answer)}`.toLowerCase();
          if (hay.includes(q)) {
            results.push({
              id: `faq-${item.id}`,
              sectionId: item.id,
              sectionNumber: section.number,
              title: item.question,
              subtitle: stripInlineMarkdown(item.answer).slice(0, 72),
              badge: "FAQ",
            });
          }
        }
      }
    }
  }

  for (const mod of modules) {
    const hay = `${mod.shortName} ${mod.canonicalId} ${mod.description} ${mod.parameters}`.replace(/`/g, "").toLowerCase();
    if (hay.includes(q)) {
      results.push({
        id: `mod-${mod.canonicalId}`,
        sectionId: "module-reference",
        sectionNumber: "12",
        title: `${stripInlineMarkdown(mod.shortName)} — ${mod.description}`,
        subtitle: `${stripInlineMarkdown(mod.canonicalId)} · ${stripInlineMarkdown(mod.parameters)}`,
        badge: "模块",
      });
    }
  }

  // Fallback body content match for chapters not yet added
  if (results.length < 8) {
    for (const section of sections) {
      if (seen.has(section.id)) continue;
      const body = section.blocks.map(blockSearchText).join(" ").toLowerCase();
      if (body.includes(q)) {
        results.push({
          id: `body-${section.id}`,
          sectionId: section.id,
          sectionNumber: section.number,
          title: `${section.number}. ${section.title}`,
          subtitle: section.summary,
          badge: "正文",
        });
      }
    }
  }

  return results.slice(0, 12);
}

/** Builds flat H2 + H3 anchor outline for right-side scroll-spy navigation. */
export function buildDocOutline(sections: readonly DocSection[] = DOC_SECTIONS): readonly OutlineEntry[] {
  const entries: OutlineEntry[] = [];
  for (const section of sections) {
    entries.push({ id: section.id, text: `${section.number}. ${section.title}`, level: 2 });
    for (const block of section.blocks) {
      if (block.kind === "subheading") {
        entries.push({ id: block.id, text: block.text, level: 3 });
      }
    }
  }
  return entries;
}
