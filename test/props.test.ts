import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cover, dropProp, propFor, PROPS, withProp } from '../electron/props';
import { catalog, type Step, type ToolName } from '../electron/policy';
import { rt } from '../electron/tools/rt';

const step = (tool: ToolName) => ({ tool, args: {} }) as Step;
let seen: (string | null)[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  dropProp();
  seen = [];
  rt.prop = (p) => void seen.push(p);
});
afterEach(() => vi.useRealTimers());

describe('what he holds', () => {
  it('every tool has a thing, or is listed as having none', () => expect(Object.keys(PROPS).sort()).toEqual(Object.keys(catalog).sort()));

  it('trouble on the screen gets a medic, a message a postman', () => {
    expect(propFor(step('screen.look'), 'what is this error?')).toBe('medic');
    expect(propFor(step('screen.look'), 'what is this?')).toBe('teacher');
    expect(propFor(step('agent.do'), 'text Dad I am late')).toBe('letter');
    expect(propFor(step('agent.do'), 'make a text file with my list')).toBe('wrench');
  });

  it('a quick job shows for 1.5 seconds', async () => {
    await withProp(step('timer.set'), '', async () => 1);
    vi.advanceTimersByTime(1400);
    expect(seen).toEqual(['clock']);
    vi.advanceTimersByTime(200);
    expect(seen).toEqual(['clock', null]);
  });

  it('a failed job takes it off too, and an answer about the screen keeps it while he explains', async () => {
    await expect(withProp(step('folder.sort'), '', () => Promise.reject(new Error('no')))).rejects.toThrow('no');
    vi.advanceTimersByTime(1600);
    await withProp(step('screen.look'), '', async () => 1);
    vi.advanceTimersByTime(7900);
    expect(seen).toEqual(['broom', null, 'teacher']);
    vi.advanceTimersByTime(200);
    expect(seen.at(-1)).toBe(null);
  });

  it('Stop empties his hands at once, and an old job that ends later does not touch the new one', async () => {
    let finish = () => {};
    const old = withProp(step('agent.do'), '', () => new Promise<void>((r) => (finish = r)));
    dropProp();
    expect(seen).toEqual(['wrench', null]);
    void withProp(step('code.write'), '', () => new Promise(() => {}));
    finish();
    await old;
    vi.advanceTimersByTime(5000);
    expect(seen).toEqual(['wrench', null, 'builder']);
  });

  it('covers his eyes for 2 seconds, then goes on with what he had', async () => {
    void withProp(step('screen.look'), '', () => new Promise(() => {}));
    cover();
    vi.advanceTimersByTime(1900);
    expect(seen).toEqual(['teacher', 'blind']);
    vi.advanceTimersByTime(200);
    expect(seen).toEqual(['teacher', 'blind', 'teacher']);
  });
});
