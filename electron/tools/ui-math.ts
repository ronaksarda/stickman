// Trimming the list of elements on screen, and key-combo parsing (no Electron imports so tests run in plain Node).

export type ModKey = 'ctrl' | 'alt' | 'shift' | 'win';

export const MOD_VK: Record<ModKey, number> = {
  ctrl: 0x11, // VK_CONTROL
  alt: 0x12, // VK_MENU
  shift: 0x10, // VK_SHIFT
  win: 0x5b, // VK_LWIN
};

export const KEY_VK: Record<string, number> = {
  backspace: 0x08,
  tab: 0x09,
  enter: 0x0d,
  escape: 0x1b,
  esc: 0x1b,
  space: 0x20,
  pageup: 0x21,
  pagedown: 0x22,
  end: 0x23,
  home: 0x24,
  left: 0x25,
  up: 0x26,
  right: 0x27,
  down: 0x28,
  delete: 0x2e,
  del: 0x2e,
  f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75,
  f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, f11: 0x7a, f12: 0x7b,
};

for (let c = 65; c <= 90; c++) KEY_VK[String.fromCharCode(c).toLowerCase()] = c; // a-z
for (let c = 48; c <= 57; c++) KEY_VK[String.fromCharCode(c)] = c; // 0-9

type Box = { x: number; y: number; width: number; height: number };
/** Two small pictures of the screen, 4 bytes for each pixel: is it still the same? A blinking cursor or the clock is no change. */
export function sameLook(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) return false;
  let other = 0;
  for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 40) other++;
  return other < a.length / 4 / 250;
}

type Point = { x: number; y: number };

/** What the mouse meant while they spoke: the area they drew a circle around, or the spot where it stopped. null = it was over his own window. */
export function pointedAt(trail: (Point | null)[]): Box | null {
  let best: Box | null = null;
  let most = 0;
  trail.forEach((from, i) => {
    if (!from) return;
    let [x1, y1, x2, y2, twice] = [from.x, from.y, from.x, from.y, 0];
    for (let j = i + 1; j < trail.length; j++) {
      const p = trail[j], q = trail[j - 1];
      if (!p || !q) return;
      twice += (q.x - from.x) * (p.y - from.y) - (p.x - from.x) * (q.y - from.y); // twice the area inside, so a move there and back is no circle
      [x1, y1, x2, y2] = [Math.min(x1, p.x), Math.min(y1, p.y), Math.max(x2, p.x), Math.max(y2, p.y)];
      const [w, h] = [x2 - x1, y2 - y1];
      if (w <= 40 || h <= 15 || w * h <= most || Math.abs(twice) < w * h || Math.hypot(p.x - from.x, p.y - from.y) > Math.max(20, Math.min(w, h) * 0.35)) continue;
      most = w * h;
      best = { x: x1, y: y1, width: w, height: h };
    }
  });
  const end = trail.at(-1);
  return best ?? (end ? { ...end, width: 0, height: 0 } : null);
}

/** Keep the prompt small on busy windows: the page itself first, then fields and tabs, then toolbar buttons. Order stays. */
export function trimEls<T extends { type: string; focused?: boolean; rect: Box }>(els: T[], max = 110): T[] {
  if (els.length <= max) return els;
  const area = (r: Box) => r.width * r.height;
  const doc = els.filter((e) => e.type === 'Document').sort((a, b) => area(b.rect) - area(a.rect))[0]?.rect;
  const inside = (r: Box) => !!doc && r.x + r.width / 2 >= doc.x && r.x + r.width / 2 <= doc.x + doc.width && r.y + r.height / 2 >= doc.y && r.y + r.height / 2 <= doc.y + doc.height;
  const rank = (e: T) => (e.focused || e.type === 'Document' ? 0 : e.type === 'Edit' || e.type === 'ComboBox' ? 1 : inside(e.rect) ? 2 : e.type === 'TabItem' ? 3 : 4);
  const keep = new Set(els.map((e, i) => ({ e, i })).sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i).slice(0, max).map((x) => x.e));
  return els.filter((e) => keep.has(e));
}

/** Parse and validate a shortcut like "Ctrl+Shift+Tab" or "Enter". */
export function parseKeys(spec: string): { mods: ModKey[]; key: string } {
  const parts = spec.split('+').map((p) => p.trim().toLowerCase()).filter(Boolean);
  if (!parts.length) throw new Error('empty-key');
  const mods: ModKey[] = [];
  for (let i = 0; i < parts.length - 1; i++) {
    const m = parts[i] === 'control' ? 'ctrl' : parts[i] === 'windows' || parts[i] === 'super' ? 'win' : parts[i];
    if (m !== 'ctrl' && m !== 'alt' && m !== 'shift' && m !== 'win') throw new Error(`bad-mod:${parts[i]}`);
    if (!mods.includes(m)) mods.push(m);
  }
  const rawKey = parts[parts.length - 1];
  const key = rawKey === 'esc' ? 'escape' : rawKey === 'del' ? 'delete' : rawKey;
  if (!(key in KEY_VK)) throw new Error(`bad-key:${rawKey}`);
  return { mods, key };
}
