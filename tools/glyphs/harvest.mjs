// Usage: node tools/glyphs/harvest.mjs STRIPS_JSON OUT_JSON
// Cuts each glyph out of countdown lines whose text is known and saves its
// shape in the same form as the font shapes. build.mjs adds these to
// js/glyph-templates.js.
import fs from "node:fs";
import { encodeGrid, glyphGrid, inkFromRgba, loadTemplates, readGlyphLine } from "../../js/glyph-read.js";
import { GLYPH_TEMPLATES } from "../../js/glyph-templates.js";

const KANJI = new Set("剩下小時分秒");
const INK_LEVELS = [[110, 130], [180, 60], [200, 45], [215, 35]];
const templates = loadTemplates(GLYPH_TEMPLATES.filter((item) => !item.source));
const strips = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const samples = [];

for (const strip of strips) {
  const pattern = [...strip.text.replace(/\s/g, "")];
  const data = Buffer.from(strip.rgba, "hex");
  let best = null;
  for (const [floor, span] of INK_LEVELS) {
    const ink = inkFromRgba(data, strip.w, strip.h, floor, span);
    const read = readGlyphLine({ width: strip.w, height: strip.h, ink }, templates, [pattern]);
    if (read && (!best || read.weakest > best.read.weakest)) best = { read, ink };
  }
  if (!best || best.read.weakest < 0.3) {
    console.warn(`${strip.name}: glyphs not found, skipped`);
    continue;
  }
  const kanji = best.read.glyphs.filter((glyph) => KANJI.has(glyph.label));
  const lineTop = Math.min(...kanji.map((glyph) => glyph.box.y0));
  const lineHeight = Math.max(...kanji.map((glyph) => glyph.box.y1)) - lineTop;
  for (const glyph of best.read.glyphs) {
    const { box } = glyph;
    samples.push({
      label: glyph.label,
      height: Number(((box.y1 - box.y0) / lineHeight).toFixed(3)),
      top: Number(((box.y0 - lineTop) / lineHeight).toFixed(3)),
      grid: encodeGrid(glyphGrid(best.ink, strip.w, strip.h, box)),
      source: strip.name
    });
  }
  console.log(`${strip.name}: ${best.read.glyphs.map((glyph) => `${glyph.label}${glyph.score.toFixed(2)}`).join(" ")}`);
}
fs.writeFileSync(process.argv[3], `${JSON.stringify(samples, null, 1)}\n`);
console.log(`${samples.length} glyphs`);
