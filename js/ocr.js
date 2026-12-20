import Tesseract from "../vendor/tesseract/tesseract.esm.min.js";
import { countFighters } from "./fighters.js";
import { loadTemplates, readCountdownGlyphs } from "./glyph-read.js";
import { GLYPH_TEMPLATES } from "./glyph-templates.js";
import { chooseGlyphLine, chooseGlyphMinute, chooseMeadowPair, choosePlaceName, chooseRemainingRead, kindScaleFactor, matchClock, parseRemaining, readMushroomKind } from "./parse.js";

const { createWorker } = Tesseract;

const workerPath = new URL("../vendor/tesseract/worker.min.js", import.meta.url).href;
const corePath = new URL("../vendor/tesseract/core", import.meta.url).href;
const langPath = new URL("../assets/tessdata", import.meta.url).href;

let workerPromise = null;

function getWorker() {
  if (!workerPromise) {
    workerPromise = createWorker("chi_tra+eng", 1, {
      workerPath,
      corePath,
      langPath
    }).then(async (worker) => {
      await worker.setParameters({ user_defined_dpi: "300" });
      return worker;
    }).catch((error) => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
}

// The destruction line sits at a fixed fraction of the battle screen. Cut that
// strip from the original screenshot before the rest of the photo is reduced.
const COUNTDOWN_STRIP = { x: 0, y: 0.456, w: 0.7, h: 0.028 };

function cropBitmap(bitmap, band) {
  const x = Math.max(0, Math.floor(bitmap.width * band.x));
  const y = Math.max(0, Math.floor(bitmap.height * band.y));
  const width = Math.max(1, Math.min(bitmap.width - x, Math.ceil(bitmap.width * band.w)));
  const height = Math.max(1, Math.min(bitmap.height - y, Math.ceil(bitmap.height * band.h)));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.imageSmoothingEnabled = false;
  context.drawImage(bitmap, x, y, width, height, 0, 0, width, height);
  return canvas;
}

let glyphTemplates = null;

// The countdown is drawn in one font, so its glyphs are compared with stored
// shapes first. A line that does not match them with confidence goes to the reader.
function readGlyphCountdown(strip) {
  glyphTemplates ||= loadTemplates(GLYPH_TEMPLATES);
  const { width, height } = strip;
  const data = strip.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, width, height).data;
  return readCountdownGlyphs(data, width, height, glyphTemplates)?.value || null;
}

async function loadShot(source) {
  const bitmap = await createImageBitmap(source);
  const countdown = cropBitmap(bitmap, COUNTDOWN_STRIP);
  // Time is cut from these original pixels. The reduced copy is only for the
  // clock, the place name, and the mushroom kind.
  const native = document.createElement("canvas");
  native.width = bitmap.width;
  native.height = bitmap.height;
  const nativeContext = native.getContext("2d", { willReadFrequently: true });
  nativeContext.imageSmoothingEnabled = false;
  nativeContext.drawImage(bitmap, 0, 0);
  const maxEdge = 2400;
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const full = document.createElement("canvas");
  full.width = Math.max(1, Math.round(bitmap.width * scale));
  full.height = Math.max(1, Math.round(bitmap.height * scale));
  full.getContext("2d").drawImage(bitmap, 0, 0, full.width, full.height);
  bitmap.close?.();
  return { full, native, countdown };
}

function crop(source, x, y, width, height, factor = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * factor));
  canvas.height = Math.max(1, Math.round(height * factor));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.imageSmoothingEnabled = true;
  context.drawImage(source, x, y, width, height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function recolor(canvas, keep) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;
  for (let index = 0; index < data.length; index += 4) {
    const ink = keep(data[index], data[index + 1], data[index + 2]);
    const value = ink ? 0 : 255;
    data[index] = value;
    data[index + 1] = value;
    data[index + 2] = value;
    data[index + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

async function readText(worker, canvas, mode, whitelist = "", dpi = 300) {
  await worker.setParameters({
    tessedit_pageseg_mode: mode,
    tessedit_char_whitelist: whitelist,
    tessedit_char_blacklist: "",
    user_defined_dpi: String(dpi)
  });
  const { data } = await worker.recognize(canvas);
  return data.text || "";
}

function isLightInk(red, green, blue) {
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  return red > 214 && green > 214 && blue > 200 && max - min < 48;
}

function darkInkAt(limit) {
  return (red, green, blue) => {
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    // Status type is nearly black. Dark green hedge and shadow sit just above
    // this and would fuse with the digits once the crop is enlarged.
    return max < limit && max - min < 14;
  };
}

function isDarkInk(red, green, blue) {
  return darkInkAt(48)(red, green, blue);
}

function isCountdownInk(red, green, blue) {
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  return red > 205 && green > 188 && blue > 170 && max - min < 55;
}

function isWhiteInk(red, green, blue) {
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  return red >= 226 && green >= 226 && blue >= 214 && max - min < 32;
}

function pad(canvas, amount = 28) {
  const next = document.createElement("canvas");
  next.width = canvas.width + amount * 2;
  next.height = canvas.height + amount * 2;
  const context = next.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, next.width, next.height);
  context.drawImage(canvas, amount, amount);
  return next;
}

function tightInk(canvas) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  const data = context.getImageData(0, 0, width, height).data;
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let any = false;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4] < 80) {
        any = true;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (!any) return canvas;
  const margin = 20;
  const left = Math.max(0, minX - margin);
  const top = Math.max(0, minY - margin);
  return crop(
    canvas,
    left,
    top,
    Math.min(width - left, maxX - left + margin * 2),
    Math.min(height - top, maxY - top + margin * 2),
    1
  );
}

function copyCanvas(canvas) {
  const next = document.createElement("canvas");
  next.width = canvas.width;
  next.height = canvas.height;
  next.getContext("2d").drawImage(canvas, 0, 0);
  return next;
}

function inkCount(canvas) {
  const data = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height).data;
  let count = 0;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index] < 80) count += 1;
  }
  return count;
}

function scaleCanvas(canvas, factor, smooth = true) {
  if (factor <= 1) return canvas;
  const next = document.createElement("canvas");
  next.width = Math.max(1, Math.round(canvas.width * factor));
  next.height = Math.max(1, Math.round(canvas.height * factor));
  const context = next.getContext("2d");
  context.imageSmoothingEnabled = smooth;
  if (smooth) context.imageSmoothingQuality = "high";
  context.drawImage(canvas, 0, 0, next.width, next.height);
  return next;
}

function keepWidestRun(canvas, gapLimit = 22) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  const data = context.getImageData(0, 0, width, height).data;
  const columns = [];
  for (let x = 0; x < width; x += 1) {
    let ink = 0;
    for (let y = 0; y < height; y += 2) {
      if (data[(y * width + x) * 4] < 48) ink += 1;
    }
    columns.push(ink > 1);
  }
  const runs = [];
  let start = -1;
  let gap = 0;
  const close = (end) => {
    if (start < 0) return;
    runs.push({ start, end, width: end - start + 1 });
    start = -1;
  };
  columns.forEach((ink, x) => {
    if (ink) {
      if (start < 0) start = x;
      gap = 0;
    } else if (start >= 0) {
      gap += 1;
      if (gap > gapLimit) close(x - gap);
    }
  });
  close(width - 1);
  if (!runs.length) return canvas;
  const best = runs.reduce((winner, run) => (run.width > winner.width ? run : winner));
  const margin = 10;
  const left = Math.max(0, best.start - margin);
  const cropWidth = Math.min(width - left, best.end - left + margin * 2);
  if (cropWidth >= width - 8) return canvas;
  return crop(canvas, left, 0, cropWidth, height, 1);
}

function textLine(canvas) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  const data = context.getImageData(0, 0, width, height).data;
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    let ink = 0;
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4] < 80) ink += 1;
    }
    rows.push(ink);
  }
  const peak = rows.reduce((best, ink) => Math.max(best, ink), 0);
  if (peak < 8) return canvas;
  const gate = Math.max(8, peak * 0.28);
  let best = null;
  let start = -1;
  let total = 0;
  const close = (end) => {
    if (start < 0) return;
    if (!best || total > best.total) best = { start, end, total };
    start = -1;
    total = 0;
  };
  rows.forEach((ink, y) => {
    if (ink >= gate) {
      if (start < 0) start = y;
      total += ink;
    } else {
      close(y - 1);
    }
  });
  close(height - 1);
  if (!best) return canvas;
  const top = Math.max(0, best.start - 8);
  const bottom = Math.min(height, best.end + 9);
  return crop(canvas, 0, top, width, Math.max(1, bottom - top), 1);
}

function downsample(canvas, factor) {
  const next = document.createElement("canvas");
  next.width = Math.max(1, Math.round(canvas.width * factor));
  next.height = Math.max(1, Math.round(canvas.height * factor));
  const context = next.getContext("2d");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(canvas, 0, 0, next.width, next.height);
  return next;
}

function enlargeLine(canvas, trim, useTextLine = true) {
  const prepared = useTextLine ? textLine(canvas) : canvas;
  const isolated = keepWidestRun(trim(tightInk(prepared)), 22);
  // Four-times enlargement cleans the tiny white strokes. Tesseract reads the smoother half-size copy.
  const big = pad(scaleCanvas(isolated, 4, true), 36);
  return { half: downsample(big, 0.5), big };
}

// Every slot is a fraction of the screenshot being read, so a taller or shorter phone
// uses the same layout. Measured on every game screen we have, the fractions match:
// place name 9.5%–11.2% of the height, hit points 42.2%–45.6%, countdown 45.9%–47.0%.
// The line height stays fixed. The width grows with the number of characters.
// A short line can sit only a few pixels from a daisy. Those flowers hang outside
// the glyph line, so they are dropped before the text is read. A gap wider than
// 4.5% of the screen still ends the box.
const CLOCK_BAND = { x: 0, y: 0, w: 0.28, h: 0.07 };
const PLACE_BAND = { x: 0.08, y: 0.088, w: 0.84, h: 0.04 };
const COUNTDOWN_BAND = { x: 0.012, y: 0.4568, w: 0.72, h: 0.0165 };
// First bold line on the white card, under the meadow and above the description.
const KIND_BAND = { x: 0.08, y: 0.55, w: 0.84, h: 0.055 };

function fractionCrop(full, band) {
  return crop(
    full,
    full.width * band.x,
    full.height * band.y,
    full.width * band.w,
    full.height * band.h,
    1
  );
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function luminanceOf(red, green, blue) {
  return (red + green + blue) / 3;
}

// The place name is the white line inside the gray capsule. The capsule width grows
// with the name. A ">" sits at the end of that line and is not part of the name.
// Lights and flowers outside the capsule are ignored.
// A bright playground shows through a translucent pill, so the white type is no
// longer 50 above the whole column. The relaxed pass measures that type against
// the gray of the pill and ignores colorful flowers in the same column.
function densestRows(rows, window) {
  if (rows.length < 2) return rows;
  const sorted = [...rows].sort((left, right) => left - right);
  let best = [];
  let start = 0;
  for (let end = 0; end < sorted.length; end += 1) {
    while (sorted[start] < sorted[end] - window) start += 1;
    const chunk = sorted.slice(start, end + 1);
    if (chunk.length > best.length) best = chunk;
  }
  return best;
}

function readCapsule(band, relaxed) {
  const context = band.getContext("2d", { willReadFrequently: true });
  const { width, height } = band;
  const data = context.getImageData(0, 0, width, height).data;
  const at = (x, y) => (y * width + x) * 4;
  const background = [];
  for (let x = 0; x < width; x += 1) {
    const column = [];
    const gray = [];
    for (let y = 0; y < height; y += 1) {
      const pixel = at(x, y);
      const red = data[pixel];
      const green = data[pixel + 1];
      const blue = data[pixel + 2];
      const luminance = luminanceOf(red, green, blue);
      column.push(luminance);
      if (relaxed && Math.max(red, green, blue) - Math.min(red, green, blue) < 46) gray.push(luminance);
    }
    const sample = relaxed && gray.length >= Math.max(6, Math.floor(height * 0.22)) ? gray : column;
    background.push(percentile(sample, 0.35));
  }
  const smooth = background.map((_, x) => {
    const radius = 10;
    const slice = background.slice(Math.max(0, x - radius), Math.min(width, x + radius + 1));
    return slice.reduce((sum, value) => sum + value, 0) / slice.length;
  });
  const columns = [];
  for (let x = 0; x < width; x += 1) {
    const rows = [];
    for (let y = 0; y < height; y += 1) {
      const pixel = at(x, y);
      const red = data[pixel];
      const green = data[pixel + 1];
      const blue = data[pixel + 2];
      const luminance = luminanceOf(red, green, blue);
      const chroma = Math.max(red, green, blue) - Math.min(red, green, blue);
      const ink = relaxed
        ? luminance > smooth[x] + 16 && chroma < 36 && luminance > 188 && smooth[x] >= 50 && smooth[x] <= 226
        : luminance > smooth[x] + 50 && chroma < 42 && luminance > 165;
      if (ink) rows.push(y);
    }
    columns.push(rows);
  }
  const assembled = assembleCapsule(band, columns, smooth, at);
  if (!relaxed) return assembled;
  // Bright pixels above and below a translucent pill stretch a character to the
  // full band, and that line is then thrown out. Keep the plain mask when it
  // already holds the name, and use the focused line when it is much wider.
  const rowWindow = Math.max(8, Math.floor(height * 0.5));
  const focused = columns.map((rows) => densestRows(rows, rowWindow));
  const centers = focused.filter((rows) => rows.length >= 2).map((rows) => median(rows));
  if (!centers.length) return assembled;
  const line = median(centers);
  const limit = height * 0.22;
  const clipped = focused.map((rows) => rows.filter((y) => Math.abs(y - line) <= limit));
  const focusedImage = assembleCapsule(band, clipped, smooth, at);
  if (!focusedImage) return assembled;
  if (!assembled) return focusedImage;
  if (focusedImage.width > assembled.width * 1.12 && focusedImage.height < assembled.height * 1.85) {
    return focusedImage;
  }
  return assembled;
}

function mainRows(rows, gap) {
  const sorted = [...rows].sort((left, right) => left - right);
  let best = null;
  let start = 0;
  for (let index = 1; index <= sorted.length; index += 1) {
    if (index < sorted.length && sorted[index] - sorted[index - 1] <= gap) continue;
    const count = index - start;
    if (!best || count > best.count) best = { top: sorted[start], bottom: sorted[index - 1], count };
    start = index;
  }
  return best;
}

function assembleCapsule(band, columns, smooth, at) {
  const context = band.getContext("2d", { willReadFrequently: true });
  const { width, height } = band;
  const data = context.getImageData(0, 0, width, height).data;
  const runs = [];
  let start = -1;
  let gap = 0;
  const close = (end) => {
    if (start < 0) return;
    runs.push([start, end]);
    start = -1;
  };
  columns.forEach((rows, x) => {
    if (rows.length >= 2) {
      if (start < 0) start = x;
      gap = 0;
    } else if (start >= 0) {
      gap += 1;
      if (gap > 4) close(x - gap);
    }
  });
  close(width - 1);
  // A bright speck under the pill shares columns with a character. Only the
  // rows joined to the character's main body count toward its height.
  const rowGap = Math.max(4, Math.round(height * 0.12));
  let comps = runs.map(([from, to]) => {
    const rows = [];
    let ink = 0;
    for (let x = from; x <= to; x += 1) {
      rows.push(...columns[x]);
      ink += columns[x].length;
    }
    if (!rows.length) return null;
    const { top, bottom } = mainRows(rows, rowGap);
    return {
      from,
      to,
      ink,
      top,
      bottom,
      w: to - from + 1,
      h: bottom - top + 1,
      cy: (top + bottom) / 2
    };
  }).filter((comp) => comp && comp.ink >= 20 && comp.h <= height * 0.72 && comp.h >= height * 0.28);
  if (!comps.length) return null;
  const baseline = median(comps.map((comp) => comp.cy));
  comps = comps.filter((comp) => Math.abs(comp.cy - baseline) <= height * 0.18);
  comps.sort((left, right) => left.from - right.from);
  if (!comps.length) return null;
  const gapLimit = Math.max(14, Math.floor(height * 0.22));
  const clusters = [];
  let current = [comps[0]];
  comps.slice(1).forEach((comp) => {
    if (comp.from - current[current.length - 1].to <= gapLimit) current.push(comp);
    else {
      clusters.push(current);
      current = [comp];
    }
  });
  clusters.push(current);
  const chevronAfter = (cluster) => {
    const widths = median(cluster.map((comp) => comp.w));
    const end = cluster[cluster.length - 1].to;
    return comps.find((comp) => (
      comp.from > end
      && comp.from <= end + Math.floor(height * 0.55)
      && comp.w < widths * 0.7
      && comp.w < comp.h
    )) || null;
  };
  clusters.sort((left, right) => {
    const leftMark = chevronAfter(left) ? 1 : 0;
    const rightMark = chevronAfter(right) ? 1 : 0;
    if (leftMark !== rightMark) return rightMark - leftMark;
    const leftInk = left.reduce((sum, comp) => sum + comp.ink, 0);
    const rightInk = right.reduce((sum, comp) => sum + comp.ink, 0);
    return rightInk - leftInk;
  });
  let names = clusters[0].slice();
  let chevron = chevronAfter(names);
  if (names.length >= 2) {
    const body = median(names.slice(0, -1).map((comp) => comp.w));
    const last = names[names.length - 1];
    if (last.w < body * 0.55 && last.w < last.h * 0.85) {
      chevron = last;
      names = names.slice(0, -1);
    }
  }
  if (!names.length) return null;
  let right = Math.min(width - 1, names[names.length - 1].to + 6);
  if (chevron && chevron.from > names[names.length - 1].to) right = Math.min(right, chevron.from - 2);
  const top = Math.max(0, Math.min(...names.map((comp) => comp.top)) - 5);
  const bottom = Math.min(height - 1, Math.max(...names.map((comp) => comp.bottom)) + 5);
  // The left half of the first character can fall below the white-ink threshold
  // where the capsule darkens. Extend only while faint strokes are still there.
  const lineHeight = Math.max(...names.map((comp) => comp.h));
  const limit = Math.max(0, names[0].from - Math.round(lineHeight * 1.3));
  let faint = names[0].from;
  let empty = 0;
  for (let x = names[0].from - 1; x >= limit; x -= 1) {
    let hits = 0;
    for (let y = top; y <= bottom; y += 1) {
      const pixel = at(x, y);
      const red = data[pixel];
      const green = data[pixel + 1];
      const blue = data[pixel + 2];
      const luminance = luminanceOf(red, green, blue);
      const chroma = Math.max(red, green, blue) - Math.min(red, green, blue);
      if (luminance > 145 && chroma < 70 && luminance > smooth[x] + 18) hits += 1;
    }
    if (hits >= 2) {
      faint = x;
      empty = 0;
    } else {
      empty += 1;
      if (empty > 5) break;
    }
  }
  const left = Math.max(0, faint - 4);
  if (right - left < 8 || bottom - top < 8) return null;
  return crop(band, left, top, right - left + 1, bottom - top + 1, 1);
}

function capsuleImage(full) {
  const band = fractionCrop(full, PLACE_BAND);
  const strict = readCapsule(band, false);
  const soft = readCapsule(band, true);
  if (!soft) return strict;
  if (!strict) return soft;
  // The strict mask already has the whole name on a dark pill. A wider soft
  // mask is the rest of a long name whose gray was lifted by the playground.
  if (soft.width > strict.width * 1.35 && soft.height < strict.height * 1.85) return soft;
  return strict;
}

function stretchCapsule(canvas) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  const image = context.getImageData(0, 0, width, height);
  const data = image.data;
  const levels = [];
  for (let index = 0; index < data.length; index += 4) {
    levels.push(luminanceOf(data[index], data[index + 1], data[index + 2]));
  }
  const low = percentile(levels, 0.42);
  const high = percentile(levels, 0.9);
  if (high - low >= 70) return null;
  const next = document.createElement("canvas");
  next.width = width;
  next.height = height;
  const output = next.getContext("2d").createImageData(width, height);
  const span = Math.max(8, high - low);
  for (let index = 0; index < data.length; index += 4) {
    const luma = luminanceOf(data[index], data[index + 1], data[index + 2]);
    const lifted = Math.min(1, Math.max(0, (luma - low) / span));
    const value = Math.round(255 * (1 - lifted));
    output.data[index] = value;
    output.data[index + 1] = value;
    output.data[index + 2] = value;
    output.data[index + 3] = 255;
  }
  next.getContext("2d").putImageData(output, 0, 0);
  return next;
}

function binarizeCapsule(canvas) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  const image = context.getImageData(0, 0, width, height);
  const data = image.data;
  const levels = [];
  for (let index = 0; index < data.length; index += 4) {
    levels.push(luminanceOf(data[index], data[index + 1], data[index + 2]));
  }
  const threshold = percentile(levels, 0.4) + 48;
  const next = document.createElement("canvas");
  next.width = width;
  next.height = height;
  const output = next.getContext("2d", { willReadFrequently: true }).createImageData(width, height);
  for (let index = 0; index < data.length; index += 4) {
    const red = data[index];
    const green = data[index + 1];
    const blue = data[index + 2];
    const chroma = Math.max(red, green, blue) - Math.min(red, green, blue);
    const ink = luminanceOf(red, green, blue) > threshold && chroma < 50;
    const value = ink ? 0 : 255;
    output.data[index] = value;
    output.data[index + 1] = value;
    output.data[index + 2] = value;
    output.data[index + 3] = 255;
  }
  next.getContext("2d").putImageData(output, 0, 0);
  return next;
}

function scalePad(canvas, factor, amount) {
  const scaled = scaleCanvas(canvas, factor, true);
  return pad(scaled, amount);
}

async function readLine(worker, canvas, mode, dpi) {
  await worker.setParameters({
    tessedit_pageseg_mode: mode,
    tessedit_char_whitelist: "",
    tessedit_char_blacklist: "",
    user_defined_dpi: String(dpi)
  });
  const { data } = await worker.recognize(canvas);
  return {
    text: data.text || "",
    confidence: Number(data.confidence) || 0
  };
}

const inkCache = new Map();

// Stroke count is not in the page, so a complex character is the one that
// paints more ink. Binarizing 臻 leaves 至, and the simpler glyph then scores
// higher. The ink of the one disagreeing character tells those two apart.
function characterInk(char) {
  if (inkCache.has(char)) return inkCache.get(char);
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, 64, 64);
  context.fillStyle = "#000000";
  context.font = "52px 'WenQuanYi Micro Hei', 'Droid Sans Fallback', sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(char, 32, 34);
  const data = context.getImageData(0, 0, 64, 64).data;
  let count = 0;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index] < 128) count += 1;
  }
  inkCache.set(char, count);
  return count;
}

async function choosePlace(worker, color) {
  const binary = binarizeCapsule(color);
  const stretched = stretchCapsule(color);
  // A short pill stays in the size where a complex character splits into a
  // simpler one. Read the color image again, smoothed up toward a title-sized
  // line, so the full name is in the pool even when the native pass fragments it.
  const factor = color.height >= 72 ? 1 : Math.min(4, 96 / Math.max(1, color.height));
  const reads = [
    await readLine(worker, color, "7", 150),
    await readLine(worker, binary, "7", 150),
    await readLine(worker, scalePad(binary, 2, 24), "7", 180),
    await readLine(worker, scalePad(color, 2, 24), "13", 96)
  ];
  if (factor > 1.05) reads.push(await readLine(worker, scalePad(color, factor, 24), "7", 180));
  if (stretched) reads.push(await readLine(worker, scalePad(stretched, 2, 24), "7", 180));
  return choosePlaceName(reads, characterInk);
}

function countdownWidth(full) {
  const { width, height } = full;
  const context = full.getContext("2d", { willReadFrequently: true });
  const data = context.getImageData(0, 0, width, height).data;
  const y0 = Math.floor(height * COUNTDOWN_BAND.y);
  const y1 = Math.min(height - 1, Math.floor(height * (COUNTDOWN_BAND.y + COUNTDOWN_BAND.h)));
  const x0 = Math.floor(width * COUNTDOWN_BAND.x);
  const limit = Math.floor(width * (COUNTDOWN_BAND.x + COUNTDOWN_BAND.w));
  const gapLimit = Math.max(40, Math.round(width * 0.045));
  let last = x0;
  let gap = 0;
  let seen = false;
  for (let x = x0; x < limit; x += 1) {
    let ink = 0;
    for (let y = y0; y <= y1; y += 1) {
      const pixel = (y * width + x) * 4;
      const red = data[pixel];
      const green = data[pixel + 1];
      const blue = data[pixel + 2];
      if (Math.min(red, green, blue) >= 200 && Math.max(red, green, blue) - Math.min(red, green, blue) < 40) ink += 1;
    }
    if (ink >= 2) {
      seen = true;
      gap = 0;
      last = x;
    } else if (seen) {
      gap += 1;
      if (gap > gapLimit) break;
    }
  }
  return Math.max(width * 0.2, Math.min(width * COUNTDOWN_BAND.w, last + width * 0.02 - x0));
}

// The white-ink mask is the contrast step: game text becomes solid black and the
// meadow becomes white. One pixel of closing joins a stroke that would otherwise break.
function closeStrokes(canvas) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  const image = context.getImageData(0, 0, width, height);
  const source = new Uint8ClampedArray(image.data);
  const data = image.data;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      let ink = false;
      for (let dy = -1; dy <= 1 && !ink; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (source[((y + dy) * width + (x + dx)) * 4] < 80) {
            ink = true;
            break;
          }
        }
      }
      const index = (y * width + x) * 4;
      const value = ink ? 0 : 255;
      data[index] = value;
      data[index + 1] = value;
      data[index + 2] = value;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

function percentile(values, fraction) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(fraction * (sorted.length - 1))];
}

// Daisies in this slot are taller than the countdown glyphs and hang below the line.
// A short "剩下" line has no wide gap before the first flower, so the width rule keeps
// the flower, and a digit whitelist then turns the petals into extra numbers.
function clipCountdown(canvas) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  const image = context.getImageData(0, 0, width, height);
  const data = image.data;
  const columns = [];
  for (let x = 0; x < width; x += 1) {
    const rows = [];
    for (let y = 0; y < height; y += 1) {
      if (data[(y * width + x) * 4] < 80) rows.push(y);
    }
    columns.push(rows);
  }
  const gapLimit = Math.max(3, Math.round(height * 0.12));
  const runs = [];
  let start = -1;
  let gap = 0;
  const close = (end) => {
    if (start < 0) return;
    runs.push([start, end]);
    start = -1;
  };
  columns.forEach((rows, x) => {
    if (rows.length) {
      if (start < 0) start = x;
      gap = 0;
    } else if (start >= 0) {
      gap += 1;
      if (gap > gapLimit) close(x - gap);
    }
  });
  close(width - 1);
  const comps = runs.map(([from, to]) => {
    const tops = [];
    const bots = [];
    let ink = 0;
    for (let x = from; x <= to; x += 1) {
      const rows = columns[x];
      if (!rows.length) continue;
      tops.push(rows[0]);
      bots.push(rows[rows.length - 1]);
      ink += rows.length;
    }
    return {
      from,
      to,
      ink,
      tops,
      bots,
      w: to - from + 1,
      h: tops.length ? Math.max(...bots) - Math.min(...tops) + 1 : 0
    };
  }).filter((comp) => comp.tops.length);
  if (!comps.length) return canvas;
  const left = comps.filter((comp) => comp.from < width * 0.45 && comp.w >= 8 && comp.h >= height * 0.35);
  const main = (left.length ? left : comps).reduce((best, comp) => (comp.ink > best.ink ? comp : best));
  const base = percentile(main.bots, 0.85);
  const top = percentile(main.tops, 0.15);
  const line = Math.max(8, base - top);
  const slack = Math.max(2, Math.round(line * 0.18));
  const specks = [];
  let flowerAt = width;
  comps.forEach((comp) => {
    const below = comp.bots.filter((value) => value > base + slack).length / comp.bots.length;
    const above = comp.tops.filter((value) => value < top - slack).length / comp.tops.length;
    const speck = comp.h < line * 0.55 && comp.w < main.w * 0.45 && comp.to <= main.from + 2;
    const flower = comp.from > main.to && comp.w >= 6 && comp.h >= line * 0.9 && (below > 0.22 || above > 0.22);
    if (speck) specks.push(comp);
    if (flower) flowerAt = Math.min(flowerAt, comp.from);
  });
  specks.forEach((comp) => {
    for (let x = comp.from; x <= comp.to; x += 1) {
      for (let y = 0; y < height; y += 1) {
        const index = (y * width + x) * 4;
        data[index] = 255;
        data[index + 1] = 255;
        data[index + 2] = 255;
      }
    }
  });
  context.putImageData(image, 0, 0);
  if (flowerAt >= width - 1) return canvas;
  return crop(canvas, 0, 0, Math.max(8, flowerAt), height, 1);
}

// A phone screenshot already gives the countdown strip more than this height.
// Those lines stay at the cropped size. A shorter line still grows by whole pixels.
const NATIVE_LINE_HEIGHT = 64;

function growSharp(canvas) {
  const target = 96;
  const factor = canvas.height >= NATIVE_LINE_HEIGHT ? 1 : Math.min(4, Math.ceil(target / Math.max(1, canvas.height)));
  return factor > 1 ? scaleCanvas(canvas, factor, false) : canvas;
}

function fitCountdown(canvas, factor) {
  if (canvas.height >= NATIVE_LINE_HEIGHT) return canvas;
  return scaleCanvas(canvas, factor, false);
}

function hardenCountdown(canvas) {
  const scaled = growSharp(canvas);
  if (scaled === canvas) return pad(scaled, 28);
  const context = scaled.getContext("2d", { willReadFrequently: true });
  const image = context.getImageData(0, 0, scaled.width, scaled.height);
  const data = image.data;
  for (let index = 0; index < data.length; index += 4) {
    const value = data[index] < 128 ? 0 : 255;
    data[index] = value;
    data[index + 1] = value;
    data[index + 2] = value;
    data[index + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  return pad(scaled, 28);
}

function cropCountdownLine(strip) {
  const context = strip.getContext("2d", { willReadFrequently: true });
  const { width, height } = strip;
  const data = context.getImageData(0, 0, width, height).data;
  const columns = [];
  for (let x = 0; x < width; x += 1) {
    let ink = 0;
    for (let y = 0; y < height; y += 1) {
      const index = (y * width + x) * 4;
      const red = data[index];
      const green = data[index + 1];
      const blue = data[index + 2];
      const max = Math.max(red, green, blue);
      const min = Math.min(red, green, blue);
      if (min >= 188 && max - min < 58) ink += 1;
    }
    columns.push(ink >= 2);
  }
  const gapLimit = Math.max(6, Math.round(width * 0.02));
  const runs = [];
  let start = -1;
  let gap = 0;
  const close = (end) => {
    if (start < 0) return;
    runs.push({ start, end, width: end - start + 1 });
    start = -1;
  };
  columns.forEach((ink, x) => {
    if (ink) {
      if (start < 0) start = x;
      gap = 0;
    } else if (start >= 0) {
      gap += 1;
      if (gap > gapLimit) close(x - gap);
    }
  });
  close(width - 1);
  const candidates = runs.filter((run) => run.start < width * 0.35 && run.width > width * 0.08);
  const best = (candidates.length ? candidates : runs).reduce((winner, run) => (
    !winner || run.width > winner.width ? run : winner
  ), null);
  if (!best || best.width < 8) return strip;
  const margin = Math.max(4, Math.round(height * 0.2));
  const left = Math.max(0, best.start - margin);
  const cropWidth = Math.min(width - left, best.end - left + margin * 2);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, cropWidth);
  canvas.height = height;
  const next = canvas.getContext("2d", { willReadFrequently: true });
  next.imageSmoothingEnabled = false;
  next.drawImage(strip, left, 0, cropWidth, height, 0, 0, cropWidth, height);
  return canvas;
}

function prepareNativeCountdown(strip) {
  const line = cropCountdownLine(strip);
  const strict = recolor(copyCanvas(line), isWhiteInk);
  const masked = inkCount(strict) >= 30 ? strict : recolor(copyCanvas(line), isCountdownInk);
  return {
    color: pad(growSharp(line), 24),
    mask: inkCount(masked) >= 30 ? hardenCountdown(masked) : null
  };
}

async function readNativeCountdown(worker, images) {
  if (!images) return null;
  const parts = [];
  const take = async (canvas, mode, whitelist) => {
    if (!canvas) return "";
    const text = await readText(worker, canvas, mode, whitelist, 300);
    parts.push({ text, open: false });
    return text;
  };
  const listed = await take(images.mask, "7", "剩下小時分秒0123456789");
  await take(images.mask, "13", "剩下小時分秒0123456789");
  await take(images.color, "7", "剩下小時分秒0123456789");
  const digits = await take(images.mask, "7", "0123456789");
  return chooseRemainingRead(parts, digits, listed);
}

function maskedCountdown(native) {
  const strict = recolor(copyCanvas(native), isWhiteInk);
  const masked = inkCount(strict) >= 40 ? strict : recolor(native, isCountdownInk);
  const clipped = clipCountdown(closeStrokes(masked));
  if (clipped.height >= NATIVE_LINE_HEIGHT) {
    const ready = pad(clipped, 28);
    return inkCount(ready) >= 30 ? { half: ready, big: ready } : null;
  }
  const line = enlargeLine(clipped, (image) => image, false);
  return inkCount(line.big) >= 30 ? line : null;
}

// On a bright meadow the strict white mask leaves 剩 thin enough that smoothing
// turns it into a shape the reader rejects, and the hour disappears with it.
// The same line, kept sharp and taken with the wider countdown ink, still reads.
// This pass is used only after the strict line does not parse.
function sharpCountdown(native) {
  const masked = recolor(copyCanvas(native), isCountdownInk);
  if (inkCount(masked) < 40) return null;
  return pad(fitCountdown(clipCountdown(masked), 3), 28);
}

// The smoothed enlargement can drop 剩 at the start and 秒 at the end.
// A sharp copy of the strict white mask still has both, without the meadow ink.
function sharpWhiteCountdown(native) {
  const masked = recolor(copyCanvas(native), isWhiteInk);
  if (inkCount(masked) < 40) return null;
  return pad(fitCountdown(clipCountdown(masked), 3), 28);
}

// The strict white mask breaks a thin leading 1 into a gap, and the line reader
// then stores 16 as 6. A slightly wider bright mask keeps that stroke. The
// flowers stay out because this crop is only the countdown line.
function brightCountdown(native) {
  if (!native) return null;
  const masked = recolor(copyCanvas(native), (red, green, blue) => {
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    return min >= 200 && max - min < 48;
  });
  if (inkCount(masked) < 40) return null;
  return pad(fitCountdown(masked, 4), 28);
}

function countdownBands(full) {
  const band = {
    x: COUNTDOWN_BAND.x,
    y: COUNTDOWN_BAND.y,
    w: countdownWidth(full) / full.width,
    h: COUNTDOWN_BAND.h
  };
  const native = fractionCrop(full, band);
  const line = maskedCountdown(native);
  const soft = sharpCountdown(native);
  const sharp = sharpWhiteCountdown(native);
  const bright = brightCountdown(native);
  if (!line && !soft && !sharp && !bright) return [];
  return [{
    native,
    half: line?.half || sharp || soft || bright,
    big: line?.big || sharp || soft || bright,
    sharp,
    soft,
    bright
  }];
}

async function readCountdown(worker, images) {
  const parts = [];
  const take = async (canvas, mode, whitelist, dpi, open) => {
    if (!canvas) return "";
    const text = await readText(worker, canvas, mode, whitelist, dpi);
    parts.push({ text, open });
    return text;
  };
  await take(images.half, "7", "剩下小時分秒0123456789", 300, false);
  await take(images.half, "13", "", 96, true);
  await take(images.half, "7", "", 300, true);
  const listed = await take(images.big, "7", "剩下小時分秒0123456789", 300, false);
  if (images.sharp) {
    await take(images.sharp, "7", "剩下小時分秒0123456789", 300, false);
    await take(images.sharp, "13", "剩下小時分秒0123456789", 300, false);
  }
  if (images.soft) await take(images.soft, "7", "剩下小時分秒0123456789", 300, false);
  if (images.bright) {
    await take(images.bright, "7", "剩下小時分秒0123456789", 220, false);
    await take(images.bright, "13", "剩下小時分秒0123456789", 220, false);
  }
  const digits = await readText(worker, images.big, "7", "0123456789", 300);
  const brightDigits = images.bright
    ? await readText(worker, images.bright, "7", "0123456789", 220)
    : "";
  return chooseRemainingRead(parts, `${digits}\n${brightDigits}`, listed);
}

function pickClock(texts) {
  const found = texts
    .map((text) => ({ text: String(text || "").trim(), clock: matchClock(text) }))
    .filter((item) => item.clock);
  const clean = found.find((item) => /^\d{1,2}\s*[:：]\s*\d{2}$/.test(item.text));
  return (clean || found[0])?.clock || null;
}

function statusRuns(canvas) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  const data = context.getImageData(0, 0, width, height).data;
  const columns = [];
  for (let x = 0; x < width; x += 1) {
    const rows = [];
    for (let y = 0; y < height; y += 1) {
      if (data[(y * width + x) * 4] < 80) rows.push(y);
    }
    columns.push(rows);
  }
  const runs = [];
  let start = -1;
  let gap = 0;
  const close = (end) => {
    if (start < 0) return;
    const rows = new Set();
    for (let x = start; x <= end; x += 1) columns[x].forEach((y) => rows.add(y));
    if (rows.size) {
      const ordered = [...rows].sort((left, right) => left - right);
      const span = verticalSpan(ordered);
      runs.push({
        start,
        end,
        y0: ordered[0],
        y1: ordered[ordered.length - 1],
        bodyY0: span.y0,
        bodyY1: span.y1,
        parts: span.parts
      });
    }
    start = -1;
  };
  columns.forEach((rows, x) => {
    if (rows.length) {
      if (start < 0) start = x;
      gap = 0;
    } else if (start >= 0) {
      gap += 1;
      if (gap > 2) close(x - gap);
    }
  });
  close(width - 1);
  return runs;
}

// A floating speck above a digit makes the whole run look too tall to be type.
// The digit itself is the tallest solid piece.
function verticalSpan(ordered) {
  let parts = 1;
  let bodyY0 = ordered[0];
  let bodyY1 = ordered[0];
  let bodyLength = 1;
  let segmentY0 = ordered[0];
  let segmentLength = 1;
  const keep = (y1, length) => {
    if (length <= bodyLength) return;
    bodyLength = length;
    bodyY0 = segmentY0;
    bodyY1 = y1;
  };
  for (let index = 1; index < ordered.length; index += 1) {
    if (ordered[index] > ordered[index - 1] + 1) {
      keep(ordered[index - 1], segmentLength);
      parts += 1;
      segmentY0 = ordered[index];
      segmentLength = 1;
    } else {
      segmentLength += 1;
    }
  }
  keep(ordered[ordered.length - 1], segmentLength);
  return { y0: bodyY0, y1: bodyY1, parts };
}

function runBodyHeight(run) {
  const y0 = Number.isFinite(run.bodyY0) ? run.bodyY0 : run.y0;
  const y1 = Number.isFinite(run.bodyY1) ? run.bodyY1 : run.y1;
  return y1 - y0 + 1;
}

function isStatusColon(run, lineHeight) {
  const width = run.end - run.start + 1;
  const height = run.y1 - run.y0 + 1;
  return run.parts === 2 && width <= lineHeight * 0.45 && height >= lineHeight * 0.45 && height <= lineHeight * 0.95;
}

function textSizedRuns(canvas, runs) {
  return runs.filter((run) => {
    const height = runBodyHeight(run);
    return height >= canvas.height * 0.14 && height <= canvas.height * 0.34;
  });
}

// Specks above a digit fuse it with the colon into one tall run, so the dots never
// match. Dropping ink off the text line splits that run back into the digit and the dots.
function clipStatusLine(canvas) {
  const textRuns = textSizedRuns(canvas, statusRuns(canvas));
  if (textRuns.length < 2) return null;
  // A smudge just above the glyphs is not part of the line. Clipping to the
  // solid bodies drops it, which splits a colon that the smudge had fused to a digit.
  const y0 = median(textRuns.map((run) => (Number.isFinite(run.bodyY0) ? run.bodyY0 : run.y0)));
  const y1 = median(textRuns.map((run) => (Number.isFinite(run.bodyY1) ? run.bodyY1 : run.y1)));
  const top = Math.max(0, Math.floor(y0 - 4));
  const bottom = Math.min(canvas.height, Math.ceil(y1 + 6));
  if (bottom - top < 8) return null;
  const next = copyCanvas(canvas);
  const context = next.getContext("2d", { willReadFrequently: true });
  const image = context.getImageData(0, 0, next.width, next.height);
  const data = image.data;
  for (let y = 0; y < next.height; y += 1) {
    if (y >= top && y < bottom) continue;
    for (let x = 0; x < next.width; x += 1) {
      const offset = (y * next.width + x) * 4;
      data[offset] = 255;
      data[offset + 1] = 255;
      data[offset + 2] = 255;
      data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return next;
}

// A bright streak under the minutes can join the last digit to the location arrow
// across one empty column. Cut that bridge so the arrow stays outside the crop.
function splitBridgedRuns(canvas, runs, lineHeight, y0, y1) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  const data = context.getImageData(0, 0, width, height).data;
  const inkAt = (x, top, bottom) => {
    let ink = 0;
    for (let y = top; y <= bottom; y += 1) {
      if (data[(y * width + x) * 4] < 80) ink += 1;
    }
    return ink;
  };
  const piece = (start, end) => {
    const rows = new Set();
    let x0 = -1;
    let x1 = -1;
    for (let x = start; x <= end; x += 1) {
      let any = false;
      for (let y = 0; y < height; y += 1) {
        if (data[(y * width + x) * 4] < 80) {
          rows.add(y);
          any = true;
        }
      }
      if (any) {
        if (x0 < 0) x0 = x;
        x1 = x;
      }
    }
    if (x0 < 0) return null;
    const ordered = [...rows].sort((left, right) => left - right);
    const span = verticalSpan(ordered);
    return {
      start: x0,
      end: x1,
      y0: ordered[0],
      y1: ordered[ordered.length - 1],
      bodyY0: span.y0,
      bodyY1: span.y1,
      parts: span.parts
    };
  };
  const splitOne = (run) => {
    const runWidth = run.end - run.start + 1;
    if (runWidth <= lineHeight * 1.08) return [run];
    const top = Math.max(0, Math.floor(y0));
    const bottom = Math.min(height - 1, Math.ceil(y1));
    let cut = -1;
    let least = Infinity;
    for (let x = run.start + 1; x < run.end; x += 1) {
      const ink = inkAt(x, top, bottom);
      if (ink < least) {
        least = ink;
        cut = x;
      }
    }
    if (cut < 0 || least > 1) return [run];
    let leftEnd = cut;
    while (leftEnd > run.start && inkAt(leftEnd, top, bottom) <= 1) leftEnd -= 1;
    let rightStart = cut;
    while (rightStart < run.end && inkAt(rightStart, top, bottom) <= 1) rightStart += 1;
    const left = piece(run.start, leftEnd);
    const right = piece(rightStart, run.end);
    if (!left || !right) return [run];
    if (left.end - left.start + 1 >= runWidth || right.end - right.start + 1 >= runWidth) return [run];
    return [...splitOne(left), ...splitOne(right)];
  };
  return runs.flatMap(splitOne);
}

// Glare beside the last minute digit hangs below the bowl and past its right edge.
// Drop those columns so the digit keeps the shape the reader already knows.
function trimLowTail(canvas, run, y0, limitY) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  const image = context.getImageData(0, 0, width, height);
  const data = image.data;
  const top = Math.max(0, Math.floor(y0));
  const bottom = Math.min(height - 1, Math.floor(limitY));
  if (bottom <= top) return run;
  const upper = (x) => {
    let ink = 0;
    for (let y = top; y <= bottom; y += 1) {
      if (data[(y * width + x) * 4] < 80) ink += 1;
    }
    return ink;
  };
  let last = run.start - 1;
  for (let x = run.start; x <= run.end; x += 1) {
    if (upper(x)) last = x;
  }
  if (last < run.start || last >= run.end) return run;
  for (let x = last + 1; x <= run.end; x += 1) {
    for (let y = 0; y < height; y += 1) {
      const offset = (y * width + x) * 4;
      data[offset] = 255;
      data[offset + 1] = 255;
      data[offset + 2] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return { ...run, end: last };
}

// Digits sit on either side of the two status-bar dots. Once both minute digits are
// taken, a nearby location arrow is left outside the crop. A thin extra fragment is
// still a split stroke, so that match is dropped and the full mask can be read.
function isolateStatusTime(canvas) {
  return matchStatusTime(canvas) || matchStatusTime(clipStatusLine(canvas));
}

function matchStatusTime(canvas) {
  if (!canvas) return null;
  const runs = statusRuns(canvas);
  const textRuns = textSizedRuns(canvas, runs);
  if (textRuns.length < 3) return null;
  const y0 = median(textRuns.map((run) => (Number.isFinite(run.bodyY0) ? run.bodyY0 : run.y0)));
  const y1 = median(textRuns.map((run) => (Number.isFinite(run.bodyY1) ? run.bodyY1 : run.y1)));
  const lineHeight = y1 - y0 + 1;
  if (lineHeight < 8) return null;
  const aligned = splitBridgedRuns(canvas, runs.filter((run) => {
    const top = Number.isFinite(run.bodyY0) ? run.bodyY0 : run.y0;
    const bottom = Number.isFinite(run.bodyY1) ? run.bodyY1 : run.y1;
    const height = bottom - top + 1;
    return top >= y0 - 4 && bottom <= y1 + 6 && height <= lineHeight * 1.35;
  }), lineHeight, y0, y1);
  const sideOf = (colonIndex, direction) => {
    const taken = [];
    let previous = aligned[colonIndex];
    for (let index = colonIndex + direction; index >= 0 && index < aligned.length; index += direction) {
      const run = aligned[index];
      const gap = direction > 0 ? run.start - previous.end - 1 : previous.start - run.end - 1;
      if (gap > lineHeight * 0.6) break;
      const width = run.end - run.start + 1;
      const height = runBodyHeight(run);
      if (isStatusColon(run, lineHeight) || width > lineHeight * 1.08 || height > lineHeight * 1.25) break;
      if (taken.length >= 2) {
        if (direction > 0) {
          const body = median(taken.map((item) => item.end - item.start + 1));
          if (width >= body * 0.85) break;
        }
        return null;
      }
      taken.push(run);
      previous = run;
    }
    return direction > 0 ? taken : taken.reverse();
  };
  const matches = [];
  aligned.forEach((run, index) => {
    if (!isStatusColon(run, lineHeight)) return;
    const left = sideOf(index, -1);
    const right = sideOf(index, 1);
    if (!left || !right || left.length < 1 || left.length > 2 || right.length !== 2) return;
    matches.push({ left, right });
  });
  if (matches.length !== 1) return null;
  const { left, right } = matches[0];
  const bodies = [...left, ...right].filter((run) => run.y1 - run.y0 + 1 <= lineHeight * 0.8);
  const bodyBottom = bodies.length ? Math.max(...bodies.map((run) => run.y1)) : y1;
  const cleanHeight = bodies.length
    ? Math.max(...bodies.map((run) => run.y1 - run.y0 + 1))
    : lineHeight;
  const trimmed = trimLowTail(canvas, right[right.length - 1], y0, y0 + cleanHeight * 0.58);
  right[right.length - 1] = trimmed;
  const from = left[0].start;
  const to = trimmed.end;
  const next = aligned.find((run) => run.start > to + 1);
  const cropLeft = Math.max(0, from - 6);
  const cropTop = Math.max(0, y0 - 4);
  const cropRight = Math.min(canvas.width, next ? Math.min(to + 7, next.start - 1) : to + 7);
  const cropBottom = Math.min(canvas.height, Math.min(y1, bodyBottom) + 5);
  return {
    canvas: crop(canvas, cropLeft, cropTop, cropRight - cropLeft, cropBottom - cropTop, 1),
    leftCount: left.length
  };
}

function digitsClock(text, leftCount) {
  const digits = String(text || "").replace(/\D/g, "");
  if (!leftCount || digits.length !== leftCount + 2) return null;
  const hour = Number(digits.slice(0, leftCount));
  const minute = Number(digits.slice(leftCount));
  if (hour > 23 || minute > 59) return null;
  return { hour, minute, meridiem: null };
}

async function readIsolatedClock(worker, masked) {
  const isolated = isolateStatusTime(masked);
  if (!isolated) return null;
  const text = await readText(worker, pad(scaleCanvas(isolated.canvas, 3, false)), "7", "0123456789:");
  return pickClock([text]) || digitsClock(text, isolated.leftCount);
}

async function readStatusClock(worker, full, keep) {
  // Threshold the status crop before enlarging it. Smoothing the color photo
  // first washes white type into the background and melts black type into a hedge.
  const masked = recolor(fractionCrop(full, CLOCK_BAND), keep);
  const area = masked.width * masked.height;
  const count = inkCount(masked);
  // A filled night scene is not a clock. Reading that mask invents a time.
  if (count < area * 0.008 || count > area * 0.12) return null;
  const isolated = await readIsolatedClock(worker, masked);
  if (isolated) return isolated;
  const text = await readText(worker, pad(scaleCanvas(masked, 3, false)), "7", "0123456789:");
  return pickClock([text]);
}

function maskFraction(full, band, keep) {
  const x0 = Math.max(0, Math.floor(full.width * band.x));
  const y0 = Math.max(0, Math.floor(full.height * band.y));
  const x1 = Math.min(full.width, Math.ceil(full.width * (band.x + band.w)));
  const y1 = Math.min(full.height, Math.ceil(full.height * (band.y + band.h)));
  const width = Math.max(1, x1 - x0);
  const height = Math.max(1, y1 - y0);
  const source = full.getContext("2d", { willReadFrequently: true }).getImageData(x0, y0, width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const image = canvas.getContext("2d", { willReadFrequently: true }).createImageData(width, height);
  for (let index = 0; index < source.data.length; index += 4) {
    const ink = keep(source.data[index], source.data[index + 1], source.data[index + 2]);
    const value = ink ? 0 : 255;
    image.data[index] = value;
    image.data[index + 1] = value;
    image.data[index + 2] = value;
    image.data[index + 3] = 255;
  }
  canvas.getContext("2d").putImageData(image, 0, 0);
  return canvas;
}

// A black clock on a dark wall fills the usual mask, so that read is refused.
// Sample the original pixels and keep only the solid black core. A time is
// accepted only when the digits and the colon separate from the wall.
async function readDenseDarkClock(worker, full) {
  for (const limit of [32, 24, 16, 12]) {
    const masked = maskFraction(full, CLOCK_BAND, darkInkAt(limit));
    const area = masked.width * masked.height;
    const count = inkCount(masked);
    if (count < area * 0.008 || count > area * 0.12) continue;
    const clock = await readIsolatedClock(worker, masked);
    if (clock) return clock;
  }
  return null;
}

// Glyph cores of the countdown sit just under the hit points, about 45.9% to 47.1%
// of the screen. On a bright meadow those strokes are only a little brighter than
// the daisies, so the pure-white mask used above breaks them into specks.
const MEADOW_BAND = { y: 0.4588, h: 0.0122 };

function meadowBright(red, green, blue, minimum) {
  const min = Math.min(red, green, blue);
  const max = Math.max(red, green, blue);
  return min >= minimum && max - min < 55;
}

function meadowBox(full) {
  const { width, height } = full;
  const data = full.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, width, height).data;
  const y0 = Math.round(height * MEADOW_BAND.y);
  const rows = Math.max(10, Math.round(height * MEADOW_BAND.h));
  const y1 = Math.min(height, y0 + rows);
  const lineHeight = y1 - y0;
  if (lineHeight < 8) return null;
  let last = 0;
  let seen = 0;
  let gap = 0;
  const gapLimit = Math.max(8, Math.round(width * 0.017));
  const started = Math.round(width * 0.05);
  const limit = Math.round(width * 0.5);
  for (let x = 0; x < limit; x += 1) {
    let ink = 0;
    for (let y = y0; y < y1; y += 1) {
      const index = (y * width + x) * 4;
      if (meadowBright(data[index], data[index + 1], data[index + 2], 186)) ink += 1;
    }
    if (ink >= 2) {
      seen += 1;
      gap = 0;
      last = x;
    } else if (seen > started) {
      gap += 1;
      if (gap >= gapLimit) break;
    }
  }
  if (seen < 12) return null;
  return {
    y0,
    lineHeight,
    cropWidth: Math.min(limit, last + Math.max(2, Math.round(width * 0.006)))
  };
}

function meadowLine(full, box) {
  const { width } = full;
  const data = full.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, width, full.height).data;
  const masked = document.createElement("canvas");
  masked.width = box.cropWidth;
  masked.height = box.lineHeight;
  const image = masked.getContext("2d").createImageData(box.cropWidth, box.lineHeight);
  for (let y = 0; y < box.lineHeight; y += 1) {
    for (let x = 0; x < box.cropWidth; x += 1) {
      const index = ((box.y0 + y) * width + x) * 4;
      const value = meadowBright(data[index], data[index + 1], data[index + 2], 186) ? 0 : 255;
      const pixel = (y * box.cropWidth + x) * 4;
      image.data[pixel] = value;
      image.data[pixel + 1] = value;
      image.data[pixel + 2] = value;
      image.data[pixel + 3] = 255;
    }
  }
  masked.getContext("2d").putImageData(image, 0, 0);
  const factor = box.lineHeight >= NATIVE_LINE_HEIGHT ? 1 : Math.max(3, Math.round(72 / box.lineHeight));
  const enlarged = factor === 1 ? masked : scaleCanvas(masked, factor, true);
  const context = enlarged.getContext("2d", { willReadFrequently: true });
  const pixels = context.getImageData(0, 0, enlarged.width, enlarged.height);
  for (let index = 0; index < pixels.data.length; index += 4) {
    const value = pixels.data[index] < 180 ? 0 : 255;
    pixels.data[index] = value;
    pixels.data[index + 1] = value;
    pixels.data[index + 2] = value;
  }
  context.putImageData(pixels, 0, 0);
  return pad(enlarged, 24);
}

function meadowGlyphCanvas(source, box, x0, x1) {
  const width = x1 - x0;
  const canvas = document.createElement("canvas");
  const factor = 4;
  const padAmount = 18;
  canvas.width = width * factor + padAmount * 2;
  canvas.height = box.lineHeight * factor + padAmount * 2;
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, x0, 0, width, box.lineHeight, padAmount, padAmount, width * factor, box.lineHeight * factor);
  return canvas;
}

// A short meadow line can be doubled and split. A digit is kept only when two
// page modes agree, and 分 is taken from the tight stroke so a daisy cannot
// turn 6 into 7 inside one long line.
async function readMeadowGlyphs(worker, full, box) {
  // A line shorter than 18px is doubled so each glyph can be read alone.
  // A taller line is already large enough, and doubling it only softens the
  // thin leading 1 that the whole-line reader drops.
  const factor = box.lineHeight < 18 ? 2 : 1;
  const doubled = factor === 2 ? scaleCanvas(full, 2, true) : full;
  const scaled = {
    y0: Math.round(doubled.height * MEADOW_BAND.y),
    lineHeight: Math.max(factor === 2 ? 20 : 10, Math.round(doubled.height * MEADOW_BAND.h)),
    cropWidth: box.cropWidth * factor
  };
  if (scaled.y0 + scaled.lineHeight > doubled.height) return null;
  const { width } = doubled;
  const data = doubled.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, width, doubled.height).data;
  const mask = document.createElement("canvas");
  mask.width = scaled.cropWidth;
  mask.height = scaled.lineHeight;
  const image = mask.getContext("2d").createImageData(scaled.cropWidth, scaled.lineHeight);
  const ink = new Uint8Array(scaled.cropWidth * scaled.lineHeight);
  for (let y = 0; y < scaled.lineHeight; y += 1) {
    for (let x = 0; x < scaled.cropWidth; x += 1) {
      const index = ((scaled.y0 + y) * width + x) * 4;
      const on = meadowBright(data[index], data[index + 1], data[index + 2], 180);
      ink[y * scaled.cropWidth + x] = on ? 1 : 0;
      const pixel = (y * scaled.cropWidth + x) * 4;
      const value = on ? 0 : 255;
      image.data[pixel] = value;
      image.data[pixel + 1] = value;
      image.data[pixel + 2] = value;
      image.data[pixel + 3] = 255;
    }
  }
  mask.getContext("2d").putImageData(image, 0, 0);
  const spans = [];
  let start = -1;
  for (let x = 0; x <= scaled.cropWidth; x += 1) {
    let column = 0;
    if (x < scaled.cropWidth) {
      for (let y = 0; y < scaled.lineHeight; y += 1) column += ink[y * scaled.cropWidth + x];
    }
    if (x < scaled.cropWidth && column >= 2 && start < 0) start = x;
    if ((x === scaled.cropWidth || column < 2) && start >= 0) {
      if (x - start >= (factor === 2 ? 10 : 4)) spans.push([start, x]);
      start = -1;
    }
  }
  const notes = [];
  const missed = [];
  const digitWidths = [];
  for (const [from, to] of spans) {
    const tight = meadowGlyphCanvas(mask, scaled, from, to);
    const word = (await readText(worker, tight, "7", "剩下小時分秒0123456789", 110)).replace(/\s+/g, "");
    const looseFrom = Math.max(0, from - 3);
    const looseTo = Math.min(scaled.cropWidth, to + 3);
    const loose = meadowGlyphCanvas(mask, scaled, looseFrom, looseTo);
    const first = (await readText(worker, loose, "10", "0123456789", 110)).replace(/\s+/g, "");
    const second = (await readText(worker, loose, "7", "0123456789", 110)).replace(/\s+/g, "");
    const center = (from + to) / 2;
    const spanWidth = to - from;
    if (/^[剩下分秒時小下]$/.test(word)) {
      if (/^[分秒時]$/.test(word)) notes.push({ x: center, text: word });
      continue;
    }
    if (/^[0-9]$/.test(first) && first === second) {
      notes.push({ x: center, text: first });
      digitWidths.push(spanWidth);
      continue;
    }
    if (first || second) continue;
    const tightDigit = (await readText(worker, tight, "10", "0123456789", 110)).replace(/\s+/g, "");
    if (/^[0-9]$/.test(word) && word === tightDigit) {
      notes.push({ x: center, text: word });
      digitWidths.push(spanWidth);
      continue;
    }
    missed.push({ x: center, canvas: tight, width: spanWidth });
  }
  notes.sort((left, right) => left.x - right.x);
  const joined = notes.map((note) => note.text).join("");
  if (box.lineHeight < 18 && chooseGlyphMinute(joined)) return chooseGlyphMinute(joined);
  const lined = chooseGlyphLine(joined);
  if (lined) return lined;
  const typical = digitWidths.length ? median(digitWidths) : 0;
  if (missed.length && typical) {
    await worker.reinitialize("eng");
    try {
      for (const item of missed) {
        if (item.width < typical * 0.6 || item.width > typical * 1.45) continue;
        const eight = (await readText(worker, item.canvas, "8", "0123456789", 96)).replace(/\s+/g, "");
        const thirteen = (await readText(worker, item.canvas, "13", "0123456789", 96)).replace(/\s+/g, "");
        if (/^[0-9]$/.test(eight) && eight === thirteen) notes.push({ x: item.x, text: eight });
      }
    } finally {
      await worker.reinitialize("chi_tra+eng");
    }
  }
  notes.sort((left, right) => left.x - right.x);
  const again = notes.map((note) => note.text).join("");
  const linedAgain = chooseGlyphLine(again);
  if (linedAgain) return linedAgain;
  if (box.lineHeight < 18) return chooseGlyphMinute(again);
  return null;
}

async function readMeadowCountdown(worker, full) {
  const box = meadowBox(full);
  if (!box) return null;
  const line = meadowLine(full, box);
  const text = await readText(worker, line, "7", "剩下小時分秒0123456789", 220);
  const alternate = await readText(worker, line, "13", "剩下小時分秒0123456789", 220);
  const paired = chooseMeadowPair(text, alternate);
  if (paired) return paired;
  const digits = await readText(worker, line, "7", "0123456789", 220);
  // Both modes can drop 剩 and 秒 and still name the same minute and second.
  // Keep that pair only when the digit pass still has those digits in order,
  // so a line that lost a leading 1 cannot become the countdown by agreement.
  const left = parseRemaining(text);
  const right = parseRemaining(alternate);
  if (left && right && left.minutes === right.minutes && left.seconds === right.seconds && left.hours === right.hours) {
    const compact = String(digits || "").replace(/\D/g, "");
    const minuteDigits = String(left.minutes);
    const secondDigits = String(left.seconds).padStart(2, "0");
    const at = compact.indexOf(minuteDigits);
    if (at >= 0 && compact.slice(at + minuteDigits.length).includes(secondDigits)) {
      const confirmed = chooseRemainingRead([{ text }, { text: alternate }], digits, text);
      if (confirmed) return confirmed;
    }
  }
  return await readMeadowGlyphs(worker, full, box);
}

export async function recognizeScreenshot(source) {
  const worker = await getWorker();
  const { full, native, countdown } = await loadShot(source);

  // The phone clock is the leftmost status time. Its box stays left of the center pill,
  // which can show a second time. The box is a fraction of this screenshot.
  const clock = await readStatusClock(worker, full, isLightInk)
    || await readStatusClock(worker, full, isDarkInk)
    || await readDenseDarkClock(worker, full);
  const place = capsuleImage(full);
  const location = place ? await choosePlace(worker, place) : "";
  const kind = await readKind(worker, full);
  let fighters = null;
  try {
    const { width, height } = full;
    fighters = countFighters(full.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, width, height).data, width, height);
  } catch (error) {
    console.warn(error);
  }

  let remaining = null;
  try {
    remaining = readGlyphCountdown(countdown);
  } catch (error) {
    console.warn(error);
  }
  try {
    remaining ||= await readNativeCountdown(worker, prepareNativeCountdown(countdown));
  } catch (error) {
    console.warn(error);
  }
  if (!remaining) {
    for (const remain of countdownBands(native)) {
      remaining = await readCountdown(worker, remain);
      if (remaining) break;
    }
  }
  if (!remaining) remaining = await readMeadowCountdown(worker, native);

  return {
    location,
    remaining,
    clock,
    kind,
    fighters
  };
}

function locateKindBand(full) {
  const { width, height } = full;
  const data = full.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, width, height).data;
  const step = Math.max(1, Math.floor(width / 160));
  const whiteAt = (index) => {
    const red = data[index];
    const green = data[index + 1];
    const blue = data[index + 2];
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    return min > 220 && max - min < 24;
  };
  const darkAt = (index) => {
    const red = data[index];
    const green = data[index + 1];
    const blue = data[index + 2];
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    return max < 110 && max - min < 48;
  };
  let cardTop = -1;
  let run = 0;
  const need = Math.max(4, Math.round(height * 0.01));
  for (let y = Math.floor(height * 0.38); y < height * 0.9; y += 1) {
    let white = 0;
    let seen = 0;
    for (let x = 0; x < width; x += step) {
      seen += 1;
      if (whiteAt((y * width + x) * 4)) white += 1;
    }
    if (white > seen * 0.72) {
      run += 1;
      if (run >= need && cardTop < 0) cardTop = y - run + 1;
    } else if (cardTop < 0) {
      run = 0;
    }
  }
  if (cardTop < 0) return null;
  const lines = [];
  let start = -1;
  let x0 = width;
  let x1 = -1;
  const finish = (y) => {
    if (start < 0) return;
    if (y - start >= height * 0.012 && x1 > x0) lines.push({ y0: start, y1: y - 1, x0, x1 });
    start = -1;
    x0 = width;
    x1 = -1;
  };
  const limit = Math.min(height - 1, cardTop + Math.round(height * 0.24));
  for (let y = cardTop; y <= limit; y += 1) {
    let dark = 0;
    let seen = 0;
    let left = width;
    let right = -1;
    for (let x = 0; x < width; x += step) {
      seen += 1;
      if (!darkAt((y * width + x) * 4)) continue;
      dark += 1;
      if (x < left) left = x;
      if (x > right) right = x;
    }
    if (dark > seen * 0.012) {
      if (start < 0) start = y;
      if (left < x0) x0 = left;
      if (right > x1) x1 = right;
    } else {
      finish(y);
      if (lines.length >= 1) break;
    }
  }
  finish(limit + 1);
  const title = lines[0];
  if (!title) return null;
  const padX = width * 0.03;
  const padY = Math.max(4, (title.y1 - title.y0) * 0.45);
  const left = Math.max(0, title.x0 - padX);
  const top = Math.max(0, title.y0 - padY);
  const right = Math.min(width, title.x1 + padX);
  const bottom = Math.min(height, title.y1 + padY);
  return {
    x: left / width,
    y: top / height,
    w: Math.max(0.05, (right - left) / width),
    h: Math.max(0.02, (bottom - top) / height)
  };
}

function kindPhoto(full, band) {
  const x0 = Math.max(0, Math.floor(full.width * band.x));
  const y0 = Math.max(0, Math.floor(full.height * band.y));
  const x1 = Math.min(full.width, Math.ceil(full.width * (band.x + band.w)));
  const y1 = Math.min(full.height, Math.ceil(full.height * (band.y + band.h)));
  const width = Math.max(1, x1 - x0);
  const height = Math.max(1, y1 - y0);
  const photo = full.getContext("2d", { willReadFrequently: true }).getImageData(x0, y0, width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").putImageData(photo, 0, 0);
  return canvas;
}

function cropKindInk(canvas) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  const data = context.getImageData(0, 0, width, height).data;
  const ink = (index) => {
    const max = Math.max(data[index], data[index + 1], data[index + 2]);
    const min = Math.min(data[index], data[index + 1], data[index + 2]);
    return max < 120 && max - min < 40;
  };
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      if (!ink(index)) continue;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < x0) return null;
  const margin = 8;
  const left = Math.max(0, x0 - margin);
  const top = Math.max(0, y0 - margin);
  const right = Math.min(width, x1 + margin + 1);
  const bottom = Math.min(height, y1 + margin + 1);
  return crop(canvas, left, top, right - left, bottom - top, 1);
}

async function readKind(worker, full) {
  const band = locateKindBand(full) || KIND_BAND;
  const tight = cropKindInk(kindPhoto(full, band));
  if (!tight) return "";
  await worker.setParameters({
    tessedit_pageseg_mode: "7",
    tessedit_char_whitelist: "",
    tessedit_char_blacklist: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
    user_defined_dpi: "220"
  });
  const factor = kindScaleFactor(tight.height);
  const prepared = pad(scaleCanvas(tight, factor, true), 28);
  const { data } = await worker.recognize(prepared);
  return readMushroomKind(data.text || "");
}
