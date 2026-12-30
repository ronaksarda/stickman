// Hold the hotkey, talk, let go. Electron only tells when a hotkey goes down, not when it comes up, so Windows is asked again and again.

const CODES: Record<string, number> = { Space: 0x20, '`': 0xc0 };
/** The Windows number of the last key in "Control+Alt+Space". 0 = not known: then a press only starts and stops, as before. */
export function keyCode(hotkey: string): number {
  const k = hotkey.split('+').at(-1) ?? '';
  if (/^[A-Z0-9]$/.test(k)) return k.charCodeAt(0);
  const f = /^F([1-9]|1\d|2[0-4])$/.exec(k);
  return f ? 0x6f + Number(f[1]) : (CODES[k] ?? 0);
}

/** Longer than this is holding, shorter is a tap. */
export const HOLD_MS = 400;

/** Waits until the key is up. onHold runs once, when the press gets long. True = it was a long one. */
export async function untilUp(isDown: () => Promise<boolean>, onHold: () => void, nap = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), now = Date.now): Promise<boolean> {
  const from = now();
  let long = false;
  // Never longer than a recording can be. If Windows does not answer, the key counts as up: he must not listen for ever.
  while (now() - from < 120_000 && (await isDown().catch(() => false))) {
    if (!long && now() - from >= HOLD_MS) (long = true), onHold();
    await nap(50);
  }
  return long;
}
