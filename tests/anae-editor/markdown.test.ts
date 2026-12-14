import assert from "node:assert/strict";
import { test } from "node:test";
import { renderMarkdown } from "../../apps/anae-editor/src/studio/markdown.ts";

test("bold, italic and inline code render", () => {
  const html = renderMarkdown("这是 **加粗** 和 *斜体* 与 `code`。");
  assert.match(html, /<strong>加粗<\/strong>/);
  assert.match(html, /<em>斜体<\/em>/);
  assert.match(html, /<code>code<\/code>/);
});

test("lists, headings and blockquotes render", () => {
  const html = renderMarkdown("# 标题\n\n- 一\n- 二\n\n1. 甲\n\n> 引用");
  assert.match(html, /<h1>标题<\/h1>/);
  assert.match(html, /<ul><li>一<\/li><li>二<\/li><\/ul>/);
  assert.match(html, /<ol><li>甲<\/li><\/ol>/);
  assert.match(html, /<blockquote>引用<\/blockquote>/);
});

test("fenced code keeps its body verbatim and escapes HTML", () => {
  const html = renderMarkdown("```python\nprint('<x>')\n```");
  assert.match(html, /class="language-python"/);
  assert.match(html, /print\(&#39;&lt;x&gt;&#39;\)/);
});

test("raw HTML and script tags are escaped, never executed", () => {
  const html = renderMarkdown('<img src=x onerror="alert(1)"> <script>alert(2)</script>');
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;img/);
  assert.match(html, /&lt;script&gt;/);
});

test("links are limited to http(s) and mailto", () => {
  const ok = renderMarkdown("[文档](https://example.com/a?b=1)");
  assert.match(ok, /<a href="https:\/\/example.com\/a\?b=1"/);
  const bad = renderMarkdown("[点我](javascript:alert(1))");
  assert.equal(bad.includes("href="), false);
  assert.match(bad, /点我/);
});

test("streaming-friendly incomplete markers stay literal until they close", () => {
  assert.match(renderMarkdown("**加粗"), /\*\*加粗/);
  assert.doesNotMatch(renderMarkdown("**加粗"), /<strong>/);
  assert.match(renderMarkdown("**加粗**"), /<strong>加粗<\/strong>/);
  const unclosedFence = renderMarkdown("```js\nconst a = 1");
  assert.match(unclosedFence, /<pre><code class="language-js">const a = 1<\/code><\/pre>/);
});

test("table and horizontal rule render", () => {
  const html = renderMarkdown("| a | b |\n| --- | --- |\n| 1 | 2 |\n\n---");
  assert.match(html, /<table>/);
  assert.match(html, /<td>1<\/td>/);
  assert.match(html, /<hr>/);
});
