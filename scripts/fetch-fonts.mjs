// One-shot dev utility: downloads the woff2 subsets used by the renderer from
// Google Fonts and writes them (plus a generated fonts.css with unicode-range)
// into src/renderer/assets/fonts/. The launcher bundles these files locally —
// it never contacts fonts.googleapis.com at runtime.
//
// Usage: node scripts/fetch-fonts.mjs

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const OUT_DIR = path.resolve("src/renderer/assets/fonts");
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const FAMILIES = [
  { css: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap", slug: "inter", subsets: ["latin", "latin-ext", "cyrillic", "cyrillic-ext"] },
  { css: "https://fonts.googleapis.com/css2?family=Felipa&display=swap", slug: "felipa", subsets: ["latin", "latin-ext"] },
  { css: "https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@1,600&display=swap", slug: "cormorant-garamond", subsets: ["latin", "latin-ext"] },
];

async function fetchText(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

async function fetchBuffer(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

// Google Fonts css2 emits `/* <subset> */` comments before each @font-face.
function parseFaces(css) {
  const faces = [];
  const re = /\/\*\s*([a-z-]+)\s*\*\/\s*@font-face\s*\{([^}]+)\}/g;
  for (const [, subset, body] of css.matchAll(re)) {
    const grab = (prop) => {
      const m = body.match(new RegExp(`${prop}\\s*:\\s*([^;]+);`));
      return m ? m[1].trim() : "";
    };
    const url = body.match(/url\((https:[^)]+\.woff2)\)/);
    if (!url) continue;
    faces.push({
      subset,
      family: grab("font-family"),
      style: grab("font-style") || "normal",
      weight: grab("font-weight") || "400",
      unicodeRange: grab("unicode-range"),
      url: url[1],
    });
  }
  return faces;
}

await mkdir(OUT_DIR, { recursive: true });
const cssOut = [];
let totalBytes = 0;

for (const family of FAMILIES) {
  const css = await fetchText(family.css);
  const faces = parseFaces(css);
  if (faces.length === 0) throw new Error(`No @font-face blocks parsed for ${family.slug}`);
  for (const face of faces) {
    if (!family.subsets.includes(face.subset)) continue;
    const italic = face.style === "italic" ? "-italic" : "";
    const file = `${family.slug}-${face.subset}-${face.weight}${italic}.woff2`;
    const buf = await fetchBuffer(face.url);
    if (buf.length < 1000) throw new Error(`Suspiciously small font file: ${file} (${buf.length}B)`);
    await writeFile(path.join(OUT_DIR, file), buf);
    totalBytes += buf.length;
    cssOut.push(
      [
        "/* prettier-ignore */",
        `@font-face {`,
        `  font-family: "${face.family}";`,
        `  font-style: ${face.style};`,
        `  font-weight: ${face.weight};`,
        `  font-display: swap;`,
        `  src: url("./${file}") format("woff2");`,
        face.unicodeRange ? `  unicode-range: ${face.unicodeRange};` : null,
        `}`,
      ]
        .filter(Boolean)
        .join("\n"),
    );
    console.log(`✓ ${file} (${(buf.length / 1024).toFixed(1)} KB)`);
  }
}

await writeFile(path.join(OUT_DIR, "fonts.css"), `${cssOut.join("\n\n")}\n`, "utf8");
console.log(`\nDone: ${FAMILIES.length} families, ${(totalBytes / 1024).toFixed(0)} KB total → ${path.relative(process.cwd(), OUT_DIR)}`);
