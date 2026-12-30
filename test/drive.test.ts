import { describe, expect, it, vi } from 'vitest';

const { d } = vi.hoisted(() => ({ d: { id: 1, workArea: { x: 0, y: 0, width: 1000, height: 800 } } }));
vi.mock('electron', () => ({ screen: { on: () => undefined, getAllDisplays: () => [d], getPrimaryDisplay: () => d, getDisplayMatching: () => d, getDisplayNearestPoint: () => d } }));
const { cornerPoint, dragEnd, dragMove, dragStart, initDrive, turnBack, visit, duration, hermite, nearestCorner, MAX_T, MIN_T, SPEED_CAP } = await import('../electron/drive');

describe('drive math', () => {
  it('clamps duration and keeps peak speed near the cap', () => {
    expect(duration(0)).toBe(MIN_T);
    expect(duration(100_000)).toBe(MAX_T);
    const T = duration(1000);
    let peak = 0;
    for (let t = 0; t <= T; t += T / 200) peak = Math.max(peak, Math.abs(hermite(0, 0, 1000, T, t).v));
    expect(peak).toBeLessThanOrEqual(SPEED_CAP + 1);
  });

  it('starts at p0 with v0 and ends at p1 at rest', () => {
    const a = hermite(10, 300, 500, 1.2, 0);
    expect(a.p).toBeCloseTo(10);
    expect(a.v).toBeCloseTo(300);
    const b = hermite(10, 300, 500, 1.2, 1.2);
    expect(b.p).toBeCloseTo(500);
    expect(b.v).toBeCloseTo(0);
  });

  it('snaps to the right corner', () => {
    const area = { x: 0, y: 0, width: 1920, height: 1040 };
    expect(nearestCorner(area, { x: 1800, y: 900 })).toBe('br');
    expect(nearestCorner(area, { x: 100, y: 100 })).toBe('tl');
    expect(cornerPoint(area, 'br', 240, 210)).toEqual({ x: 1672, y: 822 });
  });

  it.each([
    ['br', ['held', 'falling', 'crawling', 'crawling', 'parking', 'idle']],
    ['tr', ['held', 'falling', 'crawling', 'returning', 'parking', 'idle']],
  ] as const)('thrown over the edge he falls into sight and goes home to %s', async (corner, way) => {
    vi.useFakeTimers();
    let at = { x: 500, y: 100, width: 240, height: 210 };
    const phases: string[] = [];
    let floor = { x: 0, y: 0 };
    const win = { getSize: () => [240, 210], getBounds: () => at, setBounds: (b: typeof at) => void (at = b) };
    initDrive(win as never, { windowRect: () => null, home: () => ({ corner }), reducedMotion: () => false, roam: () => true, onPhase: (p) => (phases.push(p), p === 'crawling' && (floor = { x: at.x, y: at.y })), onMotion: () => undefined, say: () => undefined, onPoint: () => undefined });
    dragStart({ x: 620, y: 250 });
    for (const x of [750, 880, 1000]) vi.advanceTimersByTime(16), dragMove({ x, y: 250 });
    expect(dragEnd()).toBeNull();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(phases).toEqual(way);
    expect(floor).toEqual({ x: 760, y: 582 });
    expect({ x: at.x, y: at.y }).toEqual(cornerPoint(d.workArea, corner, 240, 210));
    vi.useRealTimers();
  });

  it('Stop on the way out: he turns around and points at nothing', async () => {
    vi.useFakeTimers();
    let at = { x: 752, y: 582, width: 240, height: 210 };
    const phases: string[] = [];
    const point = vi.fn();
    const win = { getSize: () => [240, 210], getBounds: () => at, setBounds: (b: typeof at) => void (at = b), setIgnoreMouseEvents: () => undefined };
    initDrive(win as never, { windowRect: () => null, home: () => ({ corner: 'br' }), reducedMotion: () => false, roam: () => true, onPhase: (p) => phases.push(p), onMotion: () => undefined, say: () => undefined, onPoint: point });
    const way = visit({ x: 100, y: 100, width: 50, height: 20 }).then(() => 'there', () => 'called back');
    await vi.advanceTimersByTimeAsync(200);
    turnBack();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await way).toBe('called back');
    expect(phases).toEqual(['driving', 'returning', 'parking', 'idle']);
    expect(point.mock.calls.flat()).toEqual([null, null]);
    expect({ x: at.x, y: at.y }).toEqual({ x: 752, y: 582 });
    vi.useRealTimers();
  });
});

it('standing still he needs no 60 pictures a second', async () => {
  const { step } = await import('../src/stick');
  const look = { state: 'idle', vel: 0, accel: 0, facing: 1, mouth: 0, point: null, prop: null, still: false } as const;
  let fast = 0;
  for (let i = 1; i <= 80; i++) if (step(look, i / 8, 1 / 8) && i > 24) fast++;
  expect(fast).toBe(0);
});

it('stays in his corner and only points, unless he may walk', async () => {
  const at = { x: 752, y: 582, width: 240, height: 210 };
  const setBounds = vi.fn();
  const through = vi.fn();
  const point = vi.fn();
  const phases: string[] = [];
  initDrive({ getSize: () => [240, 210], getBounds: () => at, setBounds, setIgnoreMouseEvents: through } as never, { windowRect: () => null, home: () => ({ corner: 'br' }), reducedMotion: () => false, roam: () => false, onPhase: (p) => phases.push(p), onMotion: () => undefined, say: () => undefined, onPoint: point });
  await visit({ x: 100, y: 100, width: 50, height: 20 });
  expect(setBounds).not.toHaveBeenCalled();
  expect(through).toHaveBeenCalledWith(true); // a click under him lands on the app
  expect(phases).toEqual(['working']);
  expect(point.mock.lastCall![0]).toEqual({ x: 125 - 752, y: 110 - 582 });
});
