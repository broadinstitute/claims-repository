import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fillPlaceholders, outline, plainText, safeHref, slugify, splitTitle } from "../src/lib/markdown";

const VALUES = { api: "https://api.example.org/claims", site: "https://site.example", collection: "pigean" };

test("placeholders are filled in prose and code; \\{{name}} stays literal", () => {
  assert.equal(fillPlaceholders("curl '{{api}}/v1/collections/{{collection}}'", VALUES), "curl 'https://api.example.org/claims/v1/collections/pigean'");
  assert.equal(fillPlaceholders("Go to {{ site }}/device", VALUES), "Go to https://site.example/device");
  assert.equal(fillPlaceholders("Write \\{{api}} in your page", VALUES), "Write {{api}} in your page");
  assert.equal(fillPlaceholders("{{collection}} and {{unknown}}", { api: "a", site: "s" }), "{{collection}} and {{unknown}}");
});

test("links: http(s), site-relative and anchors only", () => {
  for (const ok of ["https://example.org/x", "http://example.org", "/docs/cli", "#query-examples", "guide", "../docs/x.md", "docs/guide.md#top"]) {
    assert.equal(safeHref(ok), ok, ok);
  }
  for (const bad of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", " javascript:alert(1)", "data:text/html,x", "mailto:a@b.org", "vbscript:x",
    "//evil.example", "/\\evil.example", "\\\\evil", "ftp://x", "file:///etc/passwd", "java\nscript:alert(1)", "", null, undefined]) {
    assert.equal(safeHref(bad as string), "", JSON.stringify(bad));
  }
});

test("headings get stable anchors and an outline", () => {
  assert.equal(slugify("Query examples"), "query-examples");
  assert.equal(slugify("Install `claims` (macOS & Linux)"), "install-claims-macos-linux");
  assert.equal(plainText("The [`claims`](/docs/cli) **CLI**"), "The claims CLI");
  const md = "# Title\n\nIntro\n\n## First part\n\n```bash\n## not a heading\n```\n\n## Second `part`\n### Sub\n";
  const { title, body } = splitTitle(md);
  assert.equal(title, "Title");
  assert.ok(!body.includes("# Title"));
  assert.deepEqual(outline(body), [{ id: "first-part", text: "First part" }, { id: "second-part", text: "Second part" }]);
});

test("docs content: one H1, no raw HTML, only allowed links", () => {
  const dirs = [path.resolve("content", "docs"), path.resolve("..", "tests", "fixtures", "collections", "pigean", "docs")];
  for (const dir of dirs) {
    let files: string[] = [];
    try { files = readdirSync(dir).filter(f => f.endsWith(".md")); } catch { continue; }
    for (const file of files) {
      const text = readFileSync(path.join(dir, file), "utf8");
      const prose = text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
      assert.ok(splitTitle(text).title, `${file} starts with # Title`);
      assert.doesNotMatch(prose, /<\/?[a-z][a-z0-9-]*(\s[^>]*)?>/i, `${file} has raw HTML`);
      for (const [, href] of prose.matchAll(/\]\(([^)\s]+)[^)]*\)/g)) {
        assert.notEqual(safeHref(fillPlaceholders(href, VALUES)), "", `${file}: link ${href}`);
      }
    }
  }
});
