import { expect, it } from 'vitest';
import { HOLD_MS, keyCode, untilUp } from '../electron/hold';

/** A key that is let go after so many ms, on a clock that only moves while he waits. */
async function press(ms: number, broken = false) {
  let t = 0;
  let held = 0;
  const long = await untilUp(async () => { if (broken && t > 1000) throw new Error('gone'); return t < ms; }, () => held++, async (n) => void (t += n), () => t);
  return { long, held, t };
}

it('a tap is a tap, a long press is holding, once', async () => {
  expect(await press(HOLD_MS - 100)).toMatchObject({ long: false, held: 0 });
  expect(await press(3000)).toMatchObject({ long: true, held: 1 });
});
it('he never listens for ever: not when the key sticks, not when Windows stops answering', async () => {
  expect((await press(Infinity)).t).toBeLessThan(121_000);
  expect((await press(Infinity, true)).t).toBeLessThan(1200);
});
it('knows the keys of the menu', () => {
  expect(['Control+Alt+Space', 'Alt+`', 'Control+Alt+C', 'F9'].map(keyCode)).toEqual([0x20, 0xc0, 0x43, 0x78]);
  expect(keyCode('Alt+Banana')).toBe(0);
});
