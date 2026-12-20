// The alarm is an absolute respawn instant: screenshot clock + remaining
// destruction time + cooldown. The digits are that instant minus now.

export const MAX_TIMERS = 7;
export const ALARM_MS = 30 * 1000;
export const DEFAULT_COOLDOWN_MIN = 4;
export const FUTURE_SLACK_MS = 2 * 60 * 1000;
export const DIM_IDLE_MS = 3 * 60 * 1000;

export function pad(value, width = 2) {
  return String(Math.max(0, Math.trunc(value))).padStart(width, "0");
}

export function formatCountdown(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

export function formatClock(date, { seconds = true } = {}) {
  const text = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return seconds ? `${text}:${pad(date.getSeconds())}` : text;
}

export function toDateInput(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function toTimeInput(date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function suggestAnchor({ hour, minute, meridiem = null, now }) {
  const h = Number(hour);
  const min = Number(minute);
  let hours;
  if (meridiem === "am") hours = [h % 12];
  else if (meridiem === "pm") hours = [(h % 12) + 12];
  else if (h === 0 || h > 12) hours = [h];
  else hours = [h % 12, (h % 12) + 12];

  const candidates = [];
  for (const hourValue of hours) {
    for (const dayOffset of [-1, 0, 1]) {
      const dt = new Date(now.getTime());
      dt.setDate(dt.getDate() + dayOffset);
      dt.setHours(hourValue, min, 0, 0);
      candidates.push(dt);
    }
  }

  const past = candidates.filter((dt) => dt.getTime() <= now.getTime() + FUTURE_SLACK_MS);
  const pool = past.length ? past : candidates;
  pool.sort((a, b) => Math.abs(a.getTime() - now.getTime()) - Math.abs(b.getTime() - now.getTime()));
  // The status bar has no seconds, so the minute starts at :00. The upload
  // clock is not the time in the picture, even when the shot looks recent.
  return { anchor: pool[0], usedNow: false };
}

export function clampCooldown(minutes, seconds = 0) {
  const parsedMin = Number(minutes);
  if (!Number.isFinite(parsedMin)) return { cooldownMin: DEFAULT_COOLDOWN_MIN, cooldownSec: 0 };
  const cooldownMin = Math.min(5, Math.max(0, Math.round(parsedMin)));
  const parsedSec = Number(seconds);
  const cooldownSec = cooldownMin === 5
    ? 0
    : Math.min(30, Math.max(0, Math.round(Number.isFinite(parsedSec) ? parsedSec : 0)));
  return { cooldownMin, cooldownSec };
}

// An alarm on this page has to stay in the foreground, or the phone can sleep
// and the ringtone never starts. An empty board can sleep.
export function shouldHoldWakeLock(timerCount, visibility) {
  return Number(timerCount) > 0 && visibility === "visible";
}

// A tap asks twice, once for pointerdown and once for click. iPhone grants the
// first and rejects the second. The first grant has to stay; releasing it lets
// the phone lock and kill the page before the alarm can ring.
export function chooseWakeSentinel(held, arrived, stillWant) {
  const release = [];
  if (!stillWant) {
    if (held) release.push(held);
    if (arrived && arrived !== held) release.push(arrived);
    return { keep: null, release };
  }
  if (held) {
    if (arrived && arrived !== held) release.push(arrived);
    return { keep: held, release };
  }
  return { keep: arrived || null, release };
}

export function clampDimIdle(minutes) {
  const parsed = Number(minutes);
  if (!Number.isFinite(parsed)) return 3;
  return Math.min(10, Math.max(1, Math.round(parsed)));
}

export function cooldownDuration(settings = {}) {
  const clamped = clampCooldown(settings.cooldownMin, settings.cooldownSec);
  return (clamped.cooldownMin * 60 + clamped.cooldownSec) * 1000;
}

export function draftToRespawn(draft, cooldownMs) {
  const [year, month, day] = String(draft.anchorDate || "").split("-").map(Number);
  const [hours, minutes] = String(draft.anchorTime || "").split(":").map(Number);
  const seconds = Number(draft.anchorSeconds) || 0;
  if (![year, month, day, hours, minutes].every((n) => Number.isFinite(n))) return null;
  const anchor = new Date(year, month - 1, day, hours, minutes, seconds, 0);
  if (Number.isNaN(anchor.getTime())) return null;
  const destroy = (((Number(draft.hours) || 0) * 60 + (Number(draft.minutes) || 0)) * 60 + (Number(draft.seconds) || 0)) * 1000;
  return new Date(anchor.getTime() + destroy + (Number(cooldownMs) || 0));
}

export function describeDraft(draft, cooldownMs, now) {
  const respawn = draftToRespawn(draft, cooldownMs);
  if (!respawn || Number.isNaN(respawn.getTime())) return null;
  const remaining = respawn.getTime() - now.getTime();
  return {
    respawn,
    remaining,
    past: remaining <= 0,
    respawnText: formatClock(respawn, { seconds: true }),
    countdownText: formatCountdown(Math.max(0, remaining))
  };
}

export function toggleMeridiem(timeStr) {
  const [hours, minutes] = String(timeStr).split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return timeStr;
  const next = hours >= 12 ? hours - 12 : hours + 12;
  return `${pad(next)}:${pad(minutes)}`;
}

export function meridiemLabel(timeStr) {
  const hours = Number(String(timeStr).split(":")[0]);
  return hours >= 12 ? "改成上午" : "改成下午";
}

export function shiftAnchor(dateStr, timeStr, seconds, deltaMinutes) {
  const [year, month, day] = String(dateStr).split("-").map(Number);
  const [hours, minutes] = String(timeStr).split(":").map(Number);
  const dt = new Date(year, month - 1, day, hours, minutes, Number(seconds) || 0, 0);
  dt.setMinutes(dt.getMinutes() + deltaMinutes);
  return {
    anchorDate: toDateInput(dt),
    anchorTime: toTimeInput(dt),
    anchorSeconds: dt.getSeconds()
  };
}

export function hasInstant(timer) {
  return Number.isFinite(timer?.respawnAt);
}

export function sortTimers(timers) {
  return [...timers].sort((a, b) => {
    const aKnown = hasInstant(a);
    const bKnown = hasInstant(b);
    if (aKnown !== bKnown) return aKnown ? -1 : 1;
    if (aKnown && a.respawnAt !== b.respawnAt) return a.respawnAt - b.respawnAt;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });
}

export function splitBoard(timers) {
  const sorted = sortTimers(timers);
  if (!sorted.length) return { hero: null, rest: [] };
  return { hero: sorted[0], rest: sorted.slice(1) };
}

export function pendingTimers(timers, now) {
  return timers.filter((timer) => !hasInstant(timer) || timer.respawnAt > now);
}

export function alarmOrder(timers, now) {
  return sortTimers(timers)
    .filter((timer) => hasInstant(timer) && timer.respawnAt <= now)
    .map((timer) => timer.id);
}

// A due clock rings only if this visit already saw it still in the future.
// Opening the app after the mushroom has respawned does not catch up.
export function ringableOrder(timers, now, seenAhead) {
  const seen = new Set(seenAhead);
  return alarmOrder(timers, now).filter((id) => seen.has(id));
}

function instantOf(draft, cooldownMs) {
  // The destruction countdown still has to be read. The phone clock in the
  // picture is the anchor when it was read, including when the photo is
  // uploaded later: that clock does not move just because the upload waited.
  // A missing phone clock uses the upload minute already stored on the draft.
  if (!draft.remainingReady) return null;
  if (draft.clockReady !== true && draft.usedNow !== true) return null;
  const respawn = draftToRespawn(draft, cooldownMs);
  if (!respawn || Number.isNaN(respawn.getTime())) return null;
  return respawn.getTime();
}

function fromUpload(draft) {
  return draft.clockReady !== true;
}

// Only a battle that is not full keeps a count. A full row and an unread row
// both show nothing on the clock.
export function fightersOf(source) {
  const count = Number(source?.fighters);
  return Number.isInteger(count) && count >= 1 && count <= 4 ? count : null;
}

export function nextTimers(existing, drafts, cooldownMs, now, idFor = () => "") {
  const timers = existing.map((timer) => ({ ...timer }));
  let dropped = 0;
  drafts.forEach((draft, index) => {
    const location = String(draft.location || "").trim();
    const instant = instantOf(draft, cooldownMs);
    if (location) {
      const found = timers.find((timer) => timer.location.trim() === location);
      if (found) {
        found.location = location;
        if (instant != null) {
          found.respawnAt = instant;
          found.estimated = fromUpload(draft);
        }
        if (draft.kind) found.kind = String(draft.kind).trim();
        found.fighters = fightersOf(draft);
        return;
      }
    }
    if (timers.length >= MAX_TIMERS) {
      dropped += 1;
      return;
    }
    timers.push({
      id: idFor(index),
      location,
      kind: String(draft.kind || "").trim(),
      fighters: fightersOf(draft),
      respawnAt: instant,
      estimated: instant != null && fromUpload(draft),
      createdAt: now + index
    });
  });
  return { timers, dropped };
}

export function applyReading(draft, reading, now) {
  if (!draft.locationDirty && reading.location) draft.location = reading.location;
  if (!draft.remainingDirty && reading.remaining) {
    draft.hours = reading.remaining.hours;
    draft.minutes = reading.remaining.minutes;
    draft.seconds = reading.remaining.seconds;
    draft.remainingReady = true;
  }
  if (!draft.anchorDirty && reading.clock) {
    const suggested = suggestAnchor({ ...reading.clock, now });
    draft.anchorDate = toDateInput(suggested.anchor);
    draft.anchorTime = toTimeInput(suggested.anchor);
    draft.anchorSeconds = suggested.anchor.getSeconds();
    draft.usedNow = suggested.usedNow;
    draft.clockReady = true;
  }
  if (reading.kind) draft.kind = String(reading.kind).trim();
  draft.fighters = fightersOf(reading);
}
