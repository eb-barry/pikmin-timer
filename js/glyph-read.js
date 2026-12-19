// Reads the white "剩下…分…秒" line by comparing each glyph with stored
// font shapes. The game draws this line in one fixed font and one fixed
// color, so a shape match is steadier than a general reader on a busy meadow.

export const GRID = 16;

const DIGITS = "0123456789";

export function inkFromRgba(data, width, height, floor = 110, span = 130) {
  const ink = new Float32Array(width * height);
  for (let index = 0, pixel = 0; pixel < ink.length; index += 4, pixel += 1) {
    const red = data[index];
    const green = data[index + 1];
    const blue = data[index + 2];
    const min = Math.min(red, green, blue);
    const chroma = Math.max(red, green, blue) - min;
    let value = (min - floor) / span;
    if (chroma > 70) value *= Math.max(0, (120 - chroma) / 50);
    ink[pixel] = value <= 0 ? 0 : value >= 1 ? 1 : value;
  }
  return ink;
}

function inkBox(ink, width, x0, y0, x1, y1, gate = 0.3) {
  let left = x1;
  let right = x0 - 1;
  let top = y1;
  let bottom = y0 - 1;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (ink[y * width + x] < gate) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < left || bottom < top) return null;
  return { x0: left, y0: top, x1: right + 1, y1: bottom + 1 };
}

function sample(ink, width, height, x, y) {
  const fx = Math.min(width - 1, Math.max(0, x));
  const fy = Math.min(height - 1, Math.max(0, y));
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const jx = Math.min(width - 1, ix + 1);
  const jy = Math.min(height - 1, iy + 1);
  const ax = fx - ix;
  const ay = fy - iy;
  const top = ink[iy * width + ix] * (1 - ax) + ink[iy * width + jx] * ax;
  const bottom = ink[jy * width + ix] * (1 - ax) + ink[jy * width + jx] * ax;
  return top * (1 - ay) + bottom * ay;
}

// The glyph keeps its width-to-height shape inside the square, so a narrow 1
// and a square 分 stay different after scaling.
export function glyphGrid(ink, width, height, box) {
  const grid = new Float32Array(GRID * GRID);
  const boxWidth = box.x1 - box.x0;
  const boxHeight = box.y1 - box.y0;
  const scale = (GRID - 2) / Math.max(boxWidth, boxHeight);
  const drawWidth = boxWidth * scale;
  const drawHeight = boxHeight * scale;
  const offsetX = (GRID - drawWidth) / 2;
  const offsetY = (GRID - drawHeight) / 2;
  const steps = 3;
  for (let gy = 0; gy < GRID; gy += 1) {
    for (let gx = 0; gx < GRID; gx += 1) {
      let sum = 0;
      for (let sy = 0; sy < steps; sy += 1) {
        for (let sx = 0; sx < steps; sx += 1) {
          const u = gx + (sx + 0.5) / steps - offsetX;
          const v = gy + (sy + 0.5) / steps - offsetY;
          if (u < 0 || v < 0 || u > drawWidth || v > drawHeight) continue;
          sum += sample(ink, width, height, box.x0 + u / scale - 0.5, box.y0 + v / scale - 0.5);
        }
      }
      grid[gy * GRID + gx] = sum / (steps * steps);
    }
  }
  return blur(grid);
}

function blur(grid) {
  const next = new Float32Array(grid.length);
  for (let y = 0; y < GRID; y += 1) {
    for (let x = 0; x < GRID; x += 1) {
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= GRID || ny >= GRID) continue;
          const weight = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
          sum += grid[ny * GRID + nx] * weight;
          count += weight;
        }
      }
      next[y * GRID + x] = sum / count;
    }
  }
  return next;
}

export function unitGrid(grid) {
  let mean = 0;
  for (const value of grid) mean += value;
  mean /= grid.length;
  let norm = 0;
  const next = new Float32Array(grid.length);
  for (let index = 0; index < grid.length; index += 1) {
    next[index] = grid[index] - mean;
    norm += next[index] * next[index];
  }
  norm = Math.sqrt(norm) || 1;
  for (let index = 0; index < next.length; index += 1) next[index] /= norm;
  return next;
}

function dot(left, right) {
  let sum = 0;
  for (let index = 0; index < left.length; index += 1) sum += left[index] * right[index];
  return sum;
}

export function encodeGrid(grid) {
  let text = "";
  for (const value of grid) text += String.fromCharCode(Math.round(Math.min(1, Math.max(0, value)) * 255));
  return typeof btoa === "function" ? btoa(text) : Buffer.from(text, "binary").toString("base64");
}

function decodeGrid(encoded) {
  const text = typeof atob === "function" ? atob(encoded) : Buffer.from(encoded, "base64").toString("binary");
  const grid = new Float32Array(text.length);
  for (let index = 0; index < text.length; index += 1) grid[index] = text.charCodeAt(index) / 255;
  return grid;
}

// Each stored shape carries its height and top edge as a share of the line,
// measured from the tallest characters in the same font.
export function loadTemplates(list) {
  return list.map((item) => ({
    label: item.label,
    height: item.height,
    top: item.top,
    vector: unitGrid(decodeGrid(item.grid))
  }));
}

function rowInk(ink, width, height) {
  const limit = Math.max(1, Math.round(width * 0.55));
  const rows = new Float32Array(height);
  for (let y = 0; y < height; y += 1) {
    let sum = 0;
    for (let x = 0; x < limit; x += 1) sum += ink[y * width + x];
    rows[y] = sum;
  }
  return rows;
}

// The line sits between the hit points and the flowers, both of which can be
// white. A band whose rows are full of ink while the rows just outside it are
// quiet is a text line. A few such bands are offered and the decoder keeps the
// one that reads best.
export function candidateBands(ink, width, height, count = 6) {
  const rows = rowInk(ink, width, height);
  const found = [];
  const shortest = Math.max(8, Math.round(height * 0.3));
  const tallest = Math.max(shortest, Math.round(height * 0.7));
  const heightStep = Math.max(1, Math.round(height * 0.04));
  for (let lineHeight = shortest; lineHeight <= tallest; lineHeight += heightStep) {
    const step = Math.max(1, Math.round(lineHeight * 0.08));
    for (let y0 = 0; y0 + lineHeight <= height; y0 += step) {
      const y1 = y0 + lineHeight;
      let inside = 0;
      for (let y = y0; y < y1; y += 1) inside += rows[y];
      inside /= lineHeight;
      const above = y0 > 0 ? rows[y0 - 1] : 0;
      const below = y1 < height ? rows[y1] : 0;
      found.push({ y0, y1, score: inside - (above + below) / 2 });
    }
  }
  found.sort((left, right) => right.score - left.score);
  const kept = [];
  for (const band of found) {
    if (band.score <= 0) break;
    const overlaps = kept.some((other) => {
      const shared = Math.min(band.y1, other.y1) - Math.max(band.y0, other.y0);
      return shared > 0.75 * Math.min(band.y1 - band.y0, other.y1 - other.y0)
        && Math.abs((band.y1 - band.y0) - (other.y1 - other.y0)) <= heightStep;
    });
    if (overlaps) continue;
    kept.push(band);
    if (kept.length >= count) break;
  }
  return kept;
}

// Only the ink joined to the line counts toward a glyph box, so a petal above
// a digit does not stretch the digit.
function glyphBox(ink, width, height, x0, x1, band) {
  const lineHeight = band.y1 - band.y0;
  const pad = Math.max(1, Math.round(lineHeight * 0.12));
  const top = Math.max(0, band.y0 - pad);
  const bottom = Math.min(height, band.y1 + pad);
  const gap = Math.max(1, Math.round(lineHeight * 0.1));
  const filled = [];
  for (let y = top; y < bottom; y += 1) {
    let any = false;
    for (let x = x0; x < x1; x += 1) {
      if (ink[y * width + x] >= 0.3) {
        any = true;
        break;
      }
    }
    filled.push(any);
  }
  let best = null;
  let start = -1;
  let last = -1;
  const close = () => {
    if (start < 0) return;
    const from = top + start;
    const to = top + last + 1;
    const shared = Math.min(to, band.y1) - Math.max(from, band.y0);
    if (shared > 0 && (!best || shared > best.shared || (shared === best.shared && to - from > best.to - best.from))) {
      best = { from, to, shared };
    }
    start = -1;
  };
  filled.forEach((any, index) => {
    if (!any) return;
    if (start >= 0 && index - last > gap + 1) close();
    if (start < 0) start = index;
    last = index;
  });
  close();
  if (!best) return null;
  return inkBox(ink, width, x0, best.from, x1, best.to);
}

export function findAtoms(ink, width, y0, y1, lineHeight) {
  const columns = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let y = y0; y < y1; y += 1) sum += ink[y * width + x];
    columns[x] = sum;
  }
  const on = Math.max(0.35, lineHeight * 0.04);
  const atoms = [];
  let start = -1;
  for (let x = 0; x <= width; x += 1) {
    const filled = x < width && columns[x] >= on;
    if (filled && start < 0) start = x;
    if (!filled && start >= 0) {
      atoms.push({ x0: start, x1: x });
      start = -1;
    }
  }
  // Two digits can touch at a small size. A thin waist inside a wide run is
  // also offered as a cut, and the decoder decides whether to use it.
  const split = [];
  for (const atom of atoms) {
    const runWidth = atom.x1 - atom.x0;
    if (runWidth < lineHeight * 0.75) {
      split.push(atom);
      continue;
    }
    let peak = 0;
    for (let x = atom.x0; x < atom.x1; x += 1) peak = Math.max(peak, columns[x]);
    let from = atom.x0;
    const margin = Math.max(2, Math.round(lineHeight * 0.25));
    for (let x = atom.x0 + margin; x < atom.x1 - margin; x += 1) {
      const value = columns[x];
      if (value <= peak * 0.22 && value <= columns[x - 1] && value <= columns[x + 1] && x - from >= margin) {
        split.push({ x0: from, x1: x });
        from = x;
      }
    }
    split.push({ x0: from, x1: atom.x1 });
  }
  return split;
}

const PATTERNS = (() => {
  const digits = [["D"], ["D", "D"]];
  const list = [];
  for (const seconds of digits) list.push(["剩", "下", ...seconds, "秒"]);
  for (const minutes of digits) {
    for (const seconds of digits) list.push(["剩", "下", ...minutes, "分", ...seconds, "秒"]);
  }
  for (const hours of digits) {
    for (const minutes of digits) {
      for (const seconds of digits) list.push(["剩", "下", ...hours, "小", "時", ...minutes, "分", ...seconds, "秒"]);
    }
  }
  return list;
})();

const BASE = 0.45;
const MIN_SCORE = 0.55;
const MIN_DIGIT_MARGIN = 0.03;
const MIN_TOTAL = 0.5;

// A known line can be passed as its only pattern, e.g. [..."剩下3分0秒"], to
// cut real glyphs out of a screenshot whose text is already known.
export function readGlyphLine(image, templates, patterns = PATTERNS) {
  const { width, height, ink } = image;
  const byLabel = new Map();
  for (const template of templates) {
    if (!byLabel.has(template.label)) byLabel.set(template.label, []);
    byLabel.get(template.label).push(template);
  }
  let best = null;
  for (const band of candidateBands(ink, width, height)) {
    const read = readBand(ink, width, height, band, byLabel, patterns);
    if (read && (!best || read.total > best.total)) best = read;
  }
  if (!best) return null;
  const { total, ...result } = best;
  return result;
}

function readBand(ink, width, height, band, byLabel, patterns) {
  const lineHeight = band.y1 - band.y0;
  const atoms = findAtoms(ink, width, band.y0, band.y1, lineHeight);
  if (atoms.length < 4) return null;

  const cache = new Map();
  const groupScores = (from, to) => {
    const key = `${from}:${to}`;
    if (cache.has(key)) return cache.get(key);
    let result = null;
    const box = glyphBox(ink, width, height, atoms[from].x0, atoms[to - 1].x1, band);
    if (box) {
      const vector = unitGrid(glyphGrid(ink, width, height, box));
      const relHeight = (box.y1 - box.y0) / lineHeight;
      const relTop = (box.y0 - band.y0) / lineHeight;
      const scores = {};
      for (const [label, list] of byLabel) {
        let bestScore = -1;
        for (const template of list) {
          const shape = dot(vector, template.vector);
          const penalty = Math.abs(relHeight - template.height) * 0.8 + Math.abs(relTop - template.top) * 0.6;
          bestScore = Math.max(bestScore, shape - penalty);
        }
        scores[label] = bestScore;
      }
      const ranked = [...DIGITS].map((digit) => ({ digit, score: scores[digit] ?? -1 }))
        .sort((left, right) => right.score - left.score);
      result = {
        box,
        scores,
        digit: ranked[0].digit,
        digitScore: ranked[0].score,
        digitMargin: ranked[0].score - ranked[1].score
      };
    }
    cache.set(key, result);
    return result;
  };

  const maxSpan = 5;
  let best = null;
  for (const pattern of patterns) {
    const steps = pattern.length;
    const table = Array.from({ length: steps + 1 }, () => new Array(atoms.length + 1).fill(null));
    for (let skip = 0; skip <= Math.min(2, atoms.length); skip += 1) {
      table[0][skip] = { total: -0.3 * skip, from: null };
    }
    for (let step = 0; step < steps; step += 1) {
      const token = pattern[step];
      for (let at = 0; at < atoms.length; at += 1) {
        const cell = table[step][at];
        if (!cell) continue;
        for (let end = at + 1; end <= Math.min(atoms.length, at + maxSpan); end += 1) {
          const spanWidth = atoms[end - 1].x1 - atoms[at].x0;
          const widest = token === "D" || DIGITS.includes(token) ? lineHeight * 0.95 : lineHeight * 1.3;
          if (spanWidth > widest) break;
          const scored = groupScores(at, end);
          if (!scored) continue;
          const score = token === "D" ? scored.digitScore : scored.scores[token];
          if (score == null) continue;
          const total = cell.total + score - BASE;
          const next = table[step + 1][end];
          if (!next || total > next.total) {
            table[step + 1][end] = { total, from: at, score, scored };
          }
        }
      }
    }
    for (let end = 1; end <= atoms.length; end += 1) {
      const cell = table[steps][end];
      if (!cell) continue;
      const total = cell.total - trailingPenalty(atoms, end, lineHeight);
      if (!best || total > best.total) best = { total, pattern, table, end };
    }
  }
  if (!best) return null;

  const picked = [];
  let end = best.end;
  for (let step = best.pattern.length; step > 0; step -= 1) {
    const cell = best.table[step][end];
    picked.unshift({ token: best.pattern[step - 1], ...cell });
    end = cell.from;
  }
  const weakest = Math.min(...picked.map((item) => item.score));
  const thinnest = Math.min(...picked.filter((item) => item.token === "D").map((item) => item.scored.digitMargin));
  const groups = [];
  let digits = "";
  for (const item of picked) {
    if (item.token === "D") {
      digits += item.scored.digit;
    } else if (digits) {
      groups.push(Number(digits));
      digits = "";
    }
  }
  const text = picked.map((item) => (item.token === "D" ? item.scored.digit : item.token)).join("");
  const value = groups.length === 3
    ? { hours: groups[0], minutes: groups[1], seconds: groups[2] }
    : groups.length === 2
      ? { hours: 0, minutes: groups[0], seconds: groups[1] }
      : { hours: 0, minutes: 0, seconds: groups[0] };
  const valid = value.minutes <= 59 && value.seconds <= 59;
  // Ink running on right after 秒 sinks the total, which is how a 分 misread as
  // 秒 shows up.
  const confident = valid && best.total > MIN_TOTAL
    && weakest >= MIN_SCORE && thinnest >= MIN_DIGIT_MARGIN;
  const glyphs = picked.map((item) => ({
    label: item.token === "D" ? item.scored.digit : item.token,
    box: item.scored.box,
    score: item.score
  }));
  return { total: best.total, text, confident, value: valid ? value : null, weakest, thinnest, glyphs };
}

// Ink right after 秒 is a flower only when a wide gap separates it from the line.
function trailingPenalty(atoms, end, lineHeight) {
  let penalty = 0;
  let previous = atoms[end - 1]?.x1 ?? 0;
  for (let index = end; index < atoms.length; index += 1) {
    if (atoms[index].x0 - previous > lineHeight * 0.9) break;
    penalty += 0.25;
    previous = atoms[index].x1;
  }
  return penalty;
}

// A pale petal behind the digits reads as ink at a soft whiteness cut, while a
// small anti-aliased line fades at a strict one, so several cuts are tried.
const INK_LEVELS = [[110, 130], [180, 60], [200, 45], [215, 35]];
// A cut that reads the whole line this well but differs, such as 11 against 15
// on a 12 pixel line, means one of the reads is wrong.
const SEEN_SCORE = 0.6;

export function readCountdownGlyphs(data, width, height, templates) {
  let best = null;
  const agreed = new Set();
  for (const [floor, span] of INK_LEVELS) {
    const ink = inkFromRgba(data, width, height, floor, span);
    const read = readGlyphLine({ width, height, ink }, templates);
    if (!read?.value || read.weakest < SEEN_SCORE) continue;
    const { hours, minutes, seconds } = read.value;
    agreed.add(`${hours}:${minutes}:${seconds}`);
    if (read.confident && (!best || read.weakest > best.weakest)) best = read;
  }
  if (!best || agreed.size !== 1) return null;
  return best;
}
