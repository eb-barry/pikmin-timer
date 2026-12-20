// The battle card lists five avatar slots in one row. A slot nobody has taken
// is a flat gray disk with a white figure, which is easy to recognize, while a
// taken slot can hold any face. So the empty slots are counted, and the people
// are the slots in front of them.

export const SLOT_CENTERS = [0.17, 0.335, 0.5, 0.665, 0.83];
const SLOT_RADIUS = 0.072;
const SLOTS = SLOT_CENTERS.length;

function pixel(data, width, x, y) {
  const index = (Math.round(y) * width + Math.round(x)) * 4;
  return [data[index], data[index + 1], data[index + 2]];
}

function isDiskGray([red, green, blue]) {
  const min = Math.min(red, green, blue);
  return min >= 212 && Math.max(red, green, blue) <= 242 && Math.max(red, green, blue) - min <= 8;
}

function isCardWhite([red, green, blue]) {
  return Math.min(red, green, blue) >= 246;
}

// The white figure fills the bottom of an empty disk, so only the upper three
// quarters of the rim are checked for the flat gray.
const RIM_ANGLES = Array.from({ length: 18 }, (_, index) => Math.PI * (0.75 + index * (1.5 / 17)));
const ABOVE_ANGLES = [-Math.PI * 0.35, -Math.PI * 0.5, -Math.PI * 0.65];

function emptySlot(data, width, height, cx, cy, radius) {
  if (cy - radius * 1.2 < 0 || cy + radius >= height) return false;
  let gray = 0;
  for (const angle of RIM_ANGLES) {
    const x = cx + Math.cos(angle) * radius * 0.8;
    const y = cy + Math.sin(angle) * radius * 0.8;
    if (isDiskGray(pixel(data, width, x, y))) gray += 1;
  }
  if (gray < RIM_ANGLES.length * 0.85) return false;
  for (const angle of ABOVE_ANGLES) {
    const x = cx + Math.cos(angle) * radius * 1.18;
    const y = cy + Math.sin(angle) * radius * 1.18;
    if (!isCardWhite(pixel(data, width, x, y))) return false;
  }
  return true;
}

function blankSlot(data, width, cx, cy, radius) {
  let white = 0;
  let seen = 0;
  for (let dy = -0.6; dy <= 0.6; dy += 0.3) {
    for (let dx = -0.6; dx <= 0.6; dx += 0.3) {
      seen += 1;
      if (isCardWhite(pixel(data, width, cx + dx * radius, cy + dy * radius))) white += 1;
    }
  }
  return white >= seen * 0.6;
}

// Returns how many people are in the battle when the row shows at least one
// empty slot, or null when the row is full or cannot be found.
export function countFighters(data, width, height) {
  const radius = width * SLOT_RADIUS;
  let best = null;
  for (let y = Math.floor(height * 0.5); y < height * 0.98; y += 1) {
    const empty = SLOT_CENTERS.map((center) => emptySlot(data, width, height, width * center, y, radius));
    const count = empty.filter(Boolean).length;
    if (count && (!best || count > best.count)) best = { y, empty, count };
  }
  if (!best || best.count >= SLOTS) return null;
  const first = best.empty.indexOf(true);
  if (first === 0) return null;
  // Taken slots come first. After the empty ones only a floating button may
  // cover a slot, and it is plain white.
  for (let slot = first; slot < SLOTS; slot += 1) {
    if (best.empty[slot]) continue;
    const covered = blankSlot(data, width, width * SLOT_CENTERS[slot], best.y, radius);
    if (!covered) return null;
  }
  if (best.empty.slice(first).some((value, index) => !value && best.empty.slice(first + index).some(Boolean))) {
    return null;
  }
  return first;
}
