import { describe, expect, it } from 'vitest';
import { parseKeys, pointedAt, sameLook } from '../electron/tools/ui-math';

describe('ui key parser', () => {
  it('parses valid shortcuts and keys', () => {
    expect(parseKeys('Ctrl+Tab')).toEqual({ mods: ['ctrl'], key: 'tab' });
    expect(parseKeys('ctrl + shift + tab')).toEqual({ mods: ['ctrl', 'shift'], key: 'tab' });
    expect(parseKeys('Alt+F4')).toEqual({ mods: ['alt'], key: 'f4' });
    expect(parseKeys('Enter')).toEqual({ mods: [], key: 'enter' });
    expect(parseKeys('Win+D')).toEqual({ mods: ['win'], key: 'd' });
  });

  it('rejects empty or unknown keys', () => {
    expect(() => parseKeys('')).toThrow();
    expect(() => parseKeys('Ctrl+NotAKey')).toThrow();
    expect(() => parseKeys('Ctrl+; rm -rf')).toThrow();
  });
});

describe('did their click change the screen', () => {
  const pic = (from: number, n: number) => Buffer.from([...Array(96 * 54)].flatMap((_, i) => (i >= from && i < from + n ? [0, 0, 0, 255] : [250, 250, 250, 255])));
  it('a cursor or the clock is no change, a menu is', () => {
    expect(sameLook(pic(0, 0), pic(500, 8))).toBe(true);
    expect(sameLook(pic(0, 0), pic(500, 60))).toBe(false);
    expect(sameLook(pic(0, 0), Buffer.alloc(8))).toBe(false);
  });
});

describe('what the mouse meant', () => {
  const way = [{ x: 0, y: 0 }, { x: 200, y: 100 }, { x: 400, y: 300 }];
  const circle = [...Array(12)].map((_, k) => ({ x: 500 + 80 * Math.cos(k * 0.55), y: 400 + 50 * Math.sin(k * 0.55) }));

  it('a move ends on the thing', () => expect(pointedAt(way)).toEqual({ x: 400, y: 300, width: 0, height: 0 }));
  it('a circle is an area, also with the way to it and after it', () => {
    const r = pointedAt([...way, ...circle, { x: 590, y: 470 }])!;
    expect(r.x).toBeGreaterThan(415);
    expect(r.width).toBeGreaterThan(140);
    expect(r.width).toBeLessThan(175);
  });
  it('there and back, or a small shake, is no circle', () => {
    expect(pointedAt([...way, ...[...way].reverse()])).toMatchObject({ x: 0, y: 0, width: 0 });
    expect(pointedAt(circle.map((p) => ({ x: p.x / 10, y: p.y / 10 })))!.width).toBe(0);
  });
  it('over his own window it means nothing', () => {
    expect(pointedAt([...way, null])).toBeNull();
    expect(pointedAt([])).toBeNull();
  });
});
