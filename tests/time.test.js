import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  alarmOrder,
  ringableOrder,
  applyReading,
  clampCooldown,
  clampDimIdle,
  shouldHoldWakeLock,
  chooseWakeSentinel,
  describeDraft,
  draftToRespawn,
  formatClock,
  formatCountdown,
  meridiemLabel,
  nextTimers,
  pendingTimers,
  shiftAnchor,
  splitBoard,
  suggestAnchor,
  toggleMeridiem
} from "../js/time.js";

const at = (h, m, s = 0, day = 30) => new Date(2026, 9, day, h, m, s);

describe("respawn math", () => {
  it("adds the 4 minute cooldown onto the destruction countdown", () => {
    const respawn = draftToRespawn({
      anchorDate: "2026-10-30",
      anchorTime: "13:18",
      anchorSeconds: 0,
      hours: 3,
      minutes: 32,
      seconds: 28
    }, 4 * 60 * 1000);
    assert.equal(formatClock(respawn), "16:54:28");
    assert.equal(formatCountdown(respawn.getTime() - at(13, 18, 0).getTime()), "03:36:28");
  });

  it("keeps the respawn instant when the screenshot is uploaded late", () => {
    const draft = {
      anchorDate: "2026-10-30",
      anchorTime: "13:18",
      anchorSeconds: 0,
      hours: 3,
      minutes: 32,
      seconds: 28
    };
    const described = describeDraft(draft, 4 * 60 * 1000, at(14, 0, 0));
    assert.equal(described.respawnText, "16:54:28");
    assert.equal(described.countdownText, "02:54:28");
    assert.equal(described.past, false);
  });
});

describe("screenshot clock", () => {
  it("keeps the screenshot minute when the phone is in that same minute", () => {
    const suggested = suggestAnchor({ hour: 1, minute: 18, now: at(13, 18, 40) });
    assert.equal(suggested.usedNow, false);
    assert.equal(formatClock(suggested.anchor), "13:18:00");
  });

  it("picks 13:18 in the afternoon when the status bar says 1:18", () => {
    const suggested = suggestAnchor({ hour: 1, minute: 18, now: at(16, 0, 0) });
    assert.equal(suggested.usedNow, false);
    assert.equal(formatClock(suggested.anchor, { seconds: false }), "13:18");
  });

  it("picks 1:18 in the early morning", () => {
    const suggested = suggestAnchor({ hour: 1, minute: 18, now: at(2, 0, 0) });
    assert.equal(formatClock(suggested.anchor, { seconds: false }), "01:18");
  });

  it("does not treat a future afternoon mark as the screenshot time", () => {
    const suggested = suggestAnchor({ hour: 1, minute: 18, now: at(12, 30, 0) });
    assert.equal(formatClock(suggested.anchor, { seconds: false }), "01:18");
  });

  it("reads an explicit afternoon mark", () => {
    const suggested = suggestAnchor({ hour: 1, minute: 18, meridiem: "pm", now: at(16, 0, 0) });
    assert.equal(formatClock(suggested.anchor, { seconds: false }), "13:18");
  });

  it("resolves 12:05 just after midnight as 00:05", () => {
    const suggested = suggestAnchor({ hour: 12, minute: 5, now: at(0, 20, 0) });
    assert.equal(formatClock(suggested.anchor, { seconds: false }), "00:05");
  });
});

describe("screen stay awake", () => {
  it("holds the screen only while an alarm is on the visible page", () => {
    assert.equal(shouldHoldWakeLock(1, "visible"), true);
    assert.equal(shouldHoldWakeLock(7, "visible"), true);
    assert.equal(shouldHoldWakeLock(0, "visible"), false);
    assert.equal(shouldHoldWakeLock(2, "hidden"), false);
  });

  it("keeps the lock a tap already got when the click asks again", () => {
    const first = { id: "touch" };
    const second = { id: "click" };
    const kept = chooseWakeSentinel(first, second, true);
    assert.equal(kept.keep, first);
    assert.deepEqual(kept.release, [second]);
    const only = chooseWakeSentinel(null, first, true);
    assert.equal(only.keep, first);
    assert.deepEqual(only.release, []);
    const dropped = chooseWakeSentinel(first, second, false);
    assert.equal(dropped.keep, null);
    assert.deepEqual(dropped.release, [first, second]);
  });
});

describe("cooldown", () => {
  it("allows 0 to 4 minutes with up to 30 seconds, and locks 5 minutes at 0 seconds", () => {
    assert.deepEqual(clampCooldown(4, 30), { cooldownMin: 4, cooldownSec: 30 });
    assert.deepEqual(clampCooldown(4, 45), { cooldownMin: 4, cooldownSec: 30 });
    assert.deepEqual(clampCooldown(5, 40), { cooldownMin: 5, cooldownSec: 0 });
    assert.deepEqual(clampCooldown(0, 20), { cooldownMin: 0, cooldownSec: 20 });
    assert.deepEqual(clampCooldown(9, 10), { cooldownMin: 5, cooldownSec: 0 });
  });

  it("keeps the black screen delay between 1 and 10 minutes", () => {
    assert.equal(clampDimIdle(3), 3);
    assert.equal(clampDimIdle(undefined), 3);
    assert.equal(clampDimIdle(0), 1);
    assert.equal(clampDimIdle(1), 1);
    assert.equal(clampDimIdle(10), 10);
    assert.equal(clampDimIdle(11), 10);
  });
});

describe("anchor edits", () => {
  it("flips between morning and afternoon", () => {
    assert.equal(toggleMeridiem("01:18"), "13:18");
    assert.equal(toggleMeridiem("13:18"), "01:18");
    assert.equal(meridiemLabel("13:18"), "改成上午");
    assert.equal(meridiemLabel("01:18"), "改成下午");
  });

  it("shifts across an hour boundary", () => {
    const shifted = shiftAnchor("2026-10-30", "13:18", 28, -20);
    assert.equal(shifted.anchorTime, "12:58");
    assert.equal(shifted.anchorSeconds, 28);
  });
});

function draft(location, ready = true) {
  return {
    location,
    remainingReady: ready,
    clockReady: true,
    anchorDate: "2026-10-30",
    anchorTime: "13:18",
    anchorSeconds: 0,
    hours: 1,
    minutes: 0,
    seconds: 0
  };
}

describe("placing uploads", () => {
  it("replaces the same place and still starts when the name or countdown is missing", () => {
    const existing = [
      { id: "park", location: "名人鄉村小公園", respawnAt: 1, createdAt: 1 },
      { id: "other", location: "另一座公園", respawnAt: 2, createdAt: 2 }
    ];
    const result = nextTimers(existing, [
      draft("名人鄉村小公園"),
      draft("", false)
    ], 4 * 60 * 1000, 1000, (index) => `new-${index}`);
    assert.equal(result.dropped, 0);
    assert.equal(result.timers.length, 3);
    assert.equal(result.timers[0].id, "park");
    assert.equal(result.timers[0].respawnAt, at(13, 18).getTime() + 60 * 60 * 1000 + 4 * 60 * 1000);
    assert.equal(result.timers[2].location, "");
    assert.equal(result.timers[2].respawnAt, null);
  });

  it("leaves a full board unchanged until one clock is deleted", () => {
    const existing = Array.from({ length: 7 }, (_, index) => ({
      id: `id-${index}`,
      location: `公園${index}`,
      respawnAt: index + 1,
      createdAt: index
    }));
    const result = nextTimers(existing, [draft("新公園")], 0, 1000, () => "new");
    assert.equal(result.dropped, 1);
    assert.equal(result.timers.length, 7);
    assert.equal(result.timers.some((timer) => timer.location === "新公園"), false);
  });

  it("keeps one clock when the same place is read twice", () => {
    const result = nextTimers([], [draft("名人鄉村小公園", false), draft("名人鄉村小公園")], 0, 1000, (index) => `id-${index}`);
    assert.equal(result.timers.length, 1);
    assert.equal(result.timers[0].id, "id-0");
    assert.equal(result.timers[0].respawnAt, at(13, 18).getTime() + 60 * 60 * 1000);
  });

  it("uses the upload time when the status clock was not read", () => {
    const unread = draft("浮生臻品");
    unread.clockReady = false;
    unread.usedNow = true;
    unread.anchorTime = "14:01";
    unread.anchorSeconds = 52;
    unread.hours = 0;
    unread.minutes = 57;
    unread.seconds = 34;
    const estimated = nextTimers([], [unread], 4 * 60 * 1000, at(14, 1, 52).getTime(), () => "id");
    assert.equal(formatClock(new Date(estimated.timers[0].respawnAt)), "15:03:26");
    assert.equal(estimated.timers[0].estimated, true);
    const noDuration = draft("青潭河濱公園遊樂設施");
    noDuration.remainingReady = false;
    noDuration.clockReady = false;
    noDuration.usedNow = true;
    const stillBlank = nextTimers([], [noDuration], 4 * 60 * 1000, at(14, 1, 52).getTime(), () => "id");
    assert.equal(stillBlank.timers[0].respawnAt, null);
    const shot = draft("浮生臻品");
    shot.anchorTime = "13:59";
    shot.anchorSeconds = 0;
    shot.hours = 0;
    shot.minutes = 57;
    shot.seconds = 34;
    const placed = nextTimers([], [shot], 4 * 60 * 1000, at(14, 1, 52).getTime(), () => "id");
    assert.equal(formatClock(new Date(placed.timers[0].respawnAt)), "15:00:34");
    assert.equal(formatCountdown(placed.timers[0].respawnAt - at(14, 1, 52).getTime()), "00:58:42");
    assert.equal(placed.timers[0].estimated, false);
    shot.uploadedAt = at(14, 1, 52).getTime();
    const cleared = nextTimers(estimated.timers, [shot], 4 * 60 * 1000, at(14, 1, 52).getTime(), () => "next");
    assert.equal(cleared.timers[0].id, "id");
    assert.equal(cleared.timers[0].estimated, false);
    assert.equal(formatClock(new Date(cleared.timers[0].respawnAt)), "15:00:34");
  });

  it("keeps a read phone clock when the upload is more than 3 minutes away", () => {
    const fresh = draft("名人鄉村小公園");
    fresh.uploadedAt = at(13, 21, 40).getTime();
    const accepted = nextTimers([], [fresh], 4 * 60 * 1000, fresh.uploadedAt, () => "fresh");
    assert.equal(formatClock(new Date(accepted.timers[0].respawnAt)), "14:22:00");
    assert.equal(accepted.timers[0].estimated, false);

    const late = draft("名人鄉村小公園");
    late.uploadedAt = at(13, 22, 0).getTime();
    const keptLate = nextTimers([], [late], 4 * 60 * 1000, late.uploadedAt, () => "late");
    assert.equal(formatClock(new Date(keptLate.timers[0].respawnAt)), "14:22:00");
    assert.equal(keptLate.timers[0].estimated, false);

    const earlier = draft("青潭河濱公園遊樂設施");
    earlier.uploadedAt = at(13, 14, 0).getTime();
    const keptEarly = nextTimers([], [earlier], 4 * 60 * 1000, earlier.uploadedAt, () => "early");
    assert.equal(formatClock(new Date(keptEarly.timers[0].respawnAt)), "14:22:00");
    assert.equal(keptEarly.timers[0].estimated, false);

    const unread = draft("青潭河濱公園遊樂設施", false);
    unread.uploadedAt = at(13, 14, 0).getTime();
    const blank = nextTimers([], [unread], 4 * 60 * 1000, unread.uploadedAt, () => "blank");
    assert.equal(blank.timers[0].respawnAt, null);
  });
});

describe("reading into a draft", () => {
  it("does not overwrite a place the user already edited", () => {
    const draft = {
      location: "我改過",
      locationDirty: true,
      remainingDirty: false,
      anchorDirty: false,
      hours: 0,
      minutes: 0,
      seconds: 0
    };
    applyReading(draft, {
      location: "名人鄉村小公園",
      remaining: { hours: 3, minutes: 32, seconds: 28 },
      clock: { hour: 13, minute: 18, meridiem: null }
    }, at(13, 18, 10));
    assert.equal(draft.location, "我改過");
    assert.equal(draft.hours, 3);
    assert.equal(draft.remainingReady, true);
    assert.equal(draft.clockReady, true);
  });

  it("stores the mushroom kind and keeps the previous one when a later read misses it", () => {
    const first = draft("浮生臻品");
    first.kind = "一般 輝煌蘑菇";
    const placed = nextTimers([], [first], 0, 1000, () => "id");
    assert.equal(placed.timers[0].kind, "一般 輝煌蘑菇");
    const again = draft("浮生臻品");
    const kept = nextTimers(placed.timers, [again], 0, 2000, () => "next");
    assert.equal(kept.timers[0].kind, "一般 輝煌蘑菇");
    const replaced = draft("浮生臻品");
    replaced.kind = "巨大 紅色蘑菇";
    const updated = nextTimers(kept.timers, [replaced], 0, 3000, () => "third");
    assert.equal(updated.timers[0].kind, "巨大 紅色蘑菇");
    const fresh = {
      location: "",
      remainingDirty: false,
      anchorDirty: false,
      locationDirty: false
    };
    applyReading(fresh, { kind: "一般 輝煌蘑菇" }, at(14, 6));
    assert.equal(fresh.kind, "一般 輝煌蘑菇");
  });
});

describe("board order", () => {
  it("puts the soonest respawn on the large clock", () => {
    const board = splitBoard([
      { id: "late", respawnAt: 300, createdAt: 1 },
      { id: "soon", respawnAt: 100, createdAt: 2 },
      { id: "mid", respawnAt: 200, createdAt: 3 }
    ]);
    assert.equal(board.hero.id, "soon");
    assert.deepEqual(board.rest.map((timer) => timer.id), ["mid", "late"]);
  });

  it("keeps a clock with no countdown off the alarm list and behind timed clocks", () => {
    const timers = [
      { id: "unknown", location: "", respawnAt: null, createdAt: 1 },
      { id: "soon", location: "公園", respawnAt: 100, createdAt: 2 }
    ];
    const board = splitBoard(timers);
    assert.equal(board.hero.id, "soon");
    assert.equal(board.rest[0].id, "unknown");
    assert.deepEqual(alarmOrder(timers, 150), ["soon"]);
    assert.deepEqual(alarmOrder(timers, 50), []);
  });

  it("drops a respawned mushroom and leaves the next one", () => {
    const timers = [
      { id: "past", respawnAt: 100, createdAt: 1 },
      { id: "soon", respawnAt: 200, createdAt: 2 },
      { id: "unknown", respawnAt: null, createdAt: 3 }
    ];
    const kept = pendingTimers(timers, 150);
    assert.deepEqual(kept.map((timer) => timer.id), ["soon", "unknown"]);
    const board = splitBoard(kept);
    assert.equal(board.hero.id, "soon");
    assert.equal(board.rest[0].id, "unknown");
  });

  it("does not catch up a respawn that this visit never saw ahead", () => {
    const timers = [
      { id: "past", respawnAt: 100, createdAt: 1 },
      { id: "soon", respawnAt: 200, createdAt: 2 }
    ];
    assert.deepEqual(ringableOrder(timers, 150, []), []);
    assert.deepEqual(ringableOrder(timers, 150, ["past"]), ["past"]);
    assert.deepEqual(ringableOrder(timers, 250, ["soon"]), ["soon"]);
    assert.deepEqual(ringableOrder(timers, 250, ["past", "soon"]), ["past", "soon"]);
  });
});
