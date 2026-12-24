import assert from "node:assert/strict";
import test from "node:test";

import { normalizeTargets, parseThemeCss } from "../lib/css.mjs";

test("plain CSS becomes one untargeted section", () => {
  const result = parseThemeCss("\n  .a { color: red; }\n");
  assert.equal(result.wrapped, false);
  assert.deepEqual(result.sections, [
    { code: ".a { color: red; }", domains: [], urls: [], urlPrefixes: [], regexps: [] },
  ]);
});

test("stylustheme wrapper is unwrapped and keeps its domain", () => {
  const result = parseThemeCss(
    '@-moz-document domain("www.roblox.com") {\n  .a { color: red; }\n}\n',
  );
  assert.equal(result.wrapped, true);
  assert.equal(result.sections.length, 1);
  assert.equal(result.sections[0].code, ".a { color: red; }");
  assert.deepEqual(result.sections[0].domains, ["www.roblox.com"]);
  assert.deepEqual(result.sections[0].urls, []);
});

test("multiple @-moz-document targets and nested blocks parse safely", () => {
  const css = `
    @-moz-document domain("a.test"), url-prefix("https://b.test/app/"),
      regexp("https://c\\\\.test/.*"), url("https://d.test/exact") {
      /* braces in comments } { */
      .x::before { content: "} {"; }
      @media (min-width: 1px) { .y { color: blue; } }
    }
    @-moz-document domain('e.test') { .z { color: green; } }
  `;
  const result = parseThemeCss(css);
  assert.equal(result.sections.length, 2);
  assert.deepEqual(result.sections[0].domains, ["a.test"]);
  assert.deepEqual(result.sections[0].urlPrefixes, ["https://b.test/app/"]);
  assert.deepEqual(result.sections[0].regexps, ["https://c\\.test/.*"]);
  assert.deepEqual(result.sections[0].urls, ["https://d.test/exact"]);
  assert.match(result.sections[0].code, /@media/);
  assert.deepEqual(result.sections[1].domains, ["e.test"]);
});

test("target lists normalize and deduplicate", () => {
  assert.deepEqual(normalizeTargets({ domains: [" roblox.com ", "roblox.com", ""] }), {
    domains: ["roblox.com"],
    urls: [],
    urlPrefixes: [],
    regexps: [],
  });
});
