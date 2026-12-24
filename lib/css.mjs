const TARGET_KEYS = ["domains", "urls", "urlPrefixes", "regexps"];
const TARGET_FUNCTIONS = {
  domain: "domains",
  url: "urls",
  "url-prefix": "urlPrefixes",
  regexp: "regexps",
};

export function emptyTargets() {
  return { domains: [], urls: [], urlPrefixes: [], regexps: [] };
}

export function normalizeTargets(targets = {}) {
  const result = emptyTargets();
  for (const key of TARGET_KEYS) {
    const value = targets[key];
    if (value == null) continue;
    const list = Array.isArray(value) ? value : [value];
    result[key] = [...new Set(list.map(String).map((item) => item.trim()).filter(Boolean))];
  }
  return result;
}

export function hasTargets(targets) {
  return TARGET_KEYS.some((key) => (targets[key] || []).length > 0);
}

function skipSpaceAndComments(text, index) {
  while (index < text.length) {
    if (/\s/.test(text[index])) {
      index++;
      continue;
    }
    if (text.startsWith("/*", index)) {
      const end = text.indexOf("*/", index + 2);
      if (end < 0) throw new Error("Unterminated CSS comment");
      index = end + 2;
      continue;
    }
    break;
  }
  return index;
}

function findBlockEnd(text, openIndex) {
  let depth = 0;
  let quote = null;
  let inComment = false;
  for (let i = openIndex; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];
    if (inComment) {
      if (char === "*" && next === "/") {
        inComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (char === "\\") {
        i++;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === "/" && next === "*") {
      inComment = true;
      i++;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "{") depth++;
    if (char === "}" && --depth === 0) return i;
  }
  throw new Error("Unterminated @-moz-document block");
}

function parseTargets(header) {
  const targets = emptyTargets();
  const rx = /\b(domain|url|url-prefix|regexp)\s*\(\s*(["'])((?:\\.|(?!\2).)*)\2\s*\)/g;
  for (const match of header.matchAll(rx)) {
    const key = TARGET_FUNCTIONS[match[1]];
    const value = match[3].replace(/\\(["'\\])/g, "$1");
    targets[key].push(value);
  }
  return normalizeTargets(targets);
}

/**
 * Split a userstyle into Stylus sections. A normal stylesheet becomes one
 * untargeted section; @-moz-document wrappers become targeted sections.
 */
export function parseThemeCss(css) {
  if (typeof css !== "string") throw new TypeError("CSS must be a string");
  const text = css.replace(/^\uFEFF/, "");
  let index = skipSpaceAndComments(text, 0);
  if (!/@-moz-document\b/i.test(text.slice(index, index + 14))) {
    return { wrapped: false, sections: [{ code: text.trim(), ...emptyTargets() }] };
  }

  const sections = [];
  while (index < text.length) {
    index = skipSpaceAndComments(text, index);
    if (index >= text.length) break;
    if (!/@-moz-document\b/i.test(text.slice(index, index + 14))) {
      throw new Error(`Unexpected content after @-moz-document blocks at offset ${index}`);
    }
    const headerStart = index + "@-moz-document".length;
    const open = text.indexOf("{", headerStart);
    if (open < 0) throw new Error("@-moz-document is missing its opening brace");
    const close = findBlockEnd(text, open);
    const targets = parseTargets(text.slice(headerStart, open));
    sections.push({ code: text.slice(open + 1, close).trim(), ...targets });
    index = close + 1;
  }
  if (!sections.length) throw new Error("No sections found in @-moz-document stylesheet");
  return { wrapped: true, sections };
}
