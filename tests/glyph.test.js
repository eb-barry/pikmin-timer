import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { GRID, loadTemplates, readCountdownGlyphs } from "../js/glyph-read.js";
import { GLYPH_TEMPLATES } from "../js/glyph-templates.js";

const templates = loadTemplates(GLYPH_TEMPLATES);
const shapes = new Map();
for (const item of GLYPH_TEMPLATES) {
  if (!shapes.has(item.label)) shapes.set(item.label, item);
}

function gridOf(item) {
  const text = Buffer.from(item.grid, "base64").toString("binary");
  return Array.from(text, (char) => char.charCodeAt(0) / 255);
}

// White glyphs on a green meadow, laid out like the battle line.
function drawLine(text, { lineHeight = 30, width = 420, height = 70, top = 20 } = {}) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < data.length; index += 4) {
    data[index] = 60;
    data[index + 1] = 150;
    data[index + 2] = 70;
    data[index + 3] = 255;
  }
  let x = 12;
  for (const label of text) {
    if (label === " ") {
      x += Math.round(lineHeight * 0.3);
      continue;
    }
    const item = shapes.get(label);
    const grid = gridOf(item);
    const size = Math.round(item.height * lineHeight);
    const y0 = top + Math.round(item.top * lineHeight);
    let used = 0;
    for (let gx = 0; gx < GRID; gx += 1) {
      for (let gy = 0; gy < GRID; gy += 1) if (grid[gy * GRID + gx] > 0.2) used = Math.max(used, gx + 1);
    }
    let first = GRID;
    for (let gx = 0; gx < GRID; gx += 1) {
      for (let gy = 0; gy < GRID; gy += 1) if (grid[gy * GRID + gx] > 0.2) first = Math.min(first, gx);
    }
    const scale = size / GRID;
    for (let py = 0; py < size; py += 1) {
      for (let px = Math.floor(first * scale); px < Math.ceil(used * scale); px += 1) {
        const value = grid[Math.min(GRID - 1, Math.floor(py / scale)) * GRID + Math.min(GRID - 1, Math.floor(px / scale))];
        if (value < 0.35) continue;
        const at = ((y0 + py) * width + x + px - Math.floor(first * scale)) * 4;
        data[at] = data[at + 1] = data[at + 2] = 255;
      }
    }
    x += Math.ceil((used - first) * scale) + Math.round(lineHeight * 0.12);
  }
  return { data, width, height };
}

describe("readCountdownGlyphs", () => {
  it("reads minutes and seconds", () => {
    const { data, width, height } = drawLine("剩下3分0秒");
    const read = readCountdownGlyphs(data, width, height, templates);
    assert.deepEqual(read?.value, { hours: 0, minutes: 3, seconds: 0 });
  });

  it("reads two-digit groups", () => {
    const { data, width, height } = drawLine("剩下16 分 17 秒", { width: 520 });
    const read = readCountdownGlyphs(data, width, height, templates);
    assert.deepEqual(read?.value, { hours: 0, minutes: 16, seconds: 17 });
  });

  it("reads hours", () => {
    const { data, width, height } = drawLine("剩下1小時2分48秒", { width: 560 });
    const read = readCountdownGlyphs(data, width, height, templates);
    assert.deepEqual(read?.value, { hours: 1, minutes: 2, seconds: 48 });
  });

  it("gives no value for a line without the countdown", () => {
    const { data, width, height } = drawLine("分分秒", { width: 300 });
    assert.equal(readCountdownGlyphs(data, width, height, templates), null);
  });

  it("gives no value for an empty meadow", () => {
    const { data, width, height } = drawLine("");
    assert.equal(readCountdownGlyphs(data, width, height, templates), null);
  });

  it("does not accept 75 seconds", () => {
    const { data, width, height } = drawLine("剩下75秒");
    assert.equal(readCountdownGlyphs(data, width, height, templates), null);
  });
});
