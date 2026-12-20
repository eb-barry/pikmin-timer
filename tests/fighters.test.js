import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SLOT_CENTERS, countFighters } from "../js/fighters.js";
import { applyReading, fightersOf, nextTimers } from "../js/time.js";

const WIDTH = 471;
const HEIGHT = 1024;
const ROW = 767;
const RADIUS = 34;

function paint(data, x, y, [red, green, blue]) {
  const index = (y * WIDTH + x) * 4;
  data[index] = red;
  data[index + 1] = green;
  data[index + 2] = blue;
  data[index + 3] = 255;
}

// A white card with five avatar slots. A taken slot is a face on a colored
// background; an empty one is the flat gray disk with a white figure.
function drawRow(taken, { cover = -1 } = {}) {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(255);
  SLOT_CENTERS.forEach((center, slot) => {
    const cx = Math.round(WIDTH * center);
    for (let y = ROW - RADIUS; y <= ROW + RADIUS; y += 1) {
      for (let x = cx - RADIUS; x <= cx + RADIUS; x += 1) {
        const dx = x - cx;
        const dy = y - ROW;
        if (dx * dx + dy * dy > RADIUS * RADIUS) continue;
        if (slot === cover) continue;
        if (slot < taken) {
          paint(data, x, y, dy < -10 ? [52, 38, 38] : [246, 219, 190]);
        } else {
          const head = dx * dx + (dy + 8) * (dy + 8) < 12 * 12;
          const body = dy > 10 && Math.abs(dx) < 22;
          paint(data, x, y, head || body ? [255, 255, 255] : [231, 231, 231]);
        }
      }
    }
  });
  return data;
}

describe("countFighters", () => {
  for (const taken of [1, 2, 3, 4]) {
    it(`counts ${taken} of five`, () => {
      assert.equal(countFighters(drawRow(taken), WIDTH, HEIGHT), taken);
    });
  }

  it("shows nothing for a full battle", () => {
    assert.equal(countFighters(drawRow(5), WIDTH, HEIGHT), null);
  });

  it("shows nothing without the avatar row", () => {
    assert.equal(countFighters(new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(255), WIDTH, HEIGHT), null);
  });

  it("still counts when a floating button hides the last slot", () => {
    assert.equal(countFighters(drawRow(3, { cover: 4 }), WIDTH, HEIGHT), 3);
  });
});

describe("fighters on a timer", () => {
  it("keeps only one to four", () => {
    assert.equal(fightersOf({ fighters: 2 }), 2);
    assert.equal(fightersOf({ fighters: 5 }), null);
    assert.equal(fightersOf({ fighters: 0 }), null);
    assert.equal(fightersOf({}), null);
  });

  it("is replaced by a newer screenshot of the same place", () => {
    const draft = { location: "北宜福神宮", hours: 0, minutes: 3, seconds: 0 };
    applyReading(draft, { fighters: 2 }, new Date());
    const first = nextTimers([], [draft], 0, 0, () => "a").timers;
    assert.equal(first[0].fighters, 2);
    const later = { location: "北宜福神宮", hours: 0, minutes: 3, seconds: 0 };
    applyReading(later, { fighters: null }, new Date());
    assert.equal(nextTimers(first, [later], 0, 0).timers[0].fighters, null);
  });
});
