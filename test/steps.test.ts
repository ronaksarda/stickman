import { expect, it } from 'vitest';
import { Run, type Step } from '../electron/steps';

const add = (id: string): Step<string[]> => ({ id, execute: async ({ inputData: s }) => [...s, id] });
const asks: Step<string[]> = {
  id: 'ask',
  async execute({ inputData: s, resumeData, suspendData, suspend }) {
    if (!resumeData) return suspend({ nr: 1 });
    return [...s, `${resumeData.yes}${suspendData.nr}`];
  },
};
let seen: string[] = [];
const end: Step<string[]> = { id: 'end', execute: async ({ inputData: s }) => (seen = s) };

it('runs in order, waits for an answer and goes on with it once', async () => {
  const r = new Run([add('a'), asks, add('b'), end]);
  expect(await r.start([])).toEqual({ status: 'suspended', step: 'ask' });
  expect(await r.resume({ yes: true })).toEqual({ status: 'success' });
  expect(seen).toEqual(['a', 'true1', 'b']);
  expect(await r.resume({ yes: true })).toEqual({ status: 'canceled' }); // a second tap does nothing
});

it('after cancel no other step starts, also while it waits, and a mistake is told', async () => {
  seen = [];
  let go: () => void = () => undefined;
  const slow: Step<string[]> = { id: 'slow', execute: ({ inputData }) => new Promise((r) => (go = () => r(inputData))) };
  const r = new Run([slow, end]);
  const p = r.start(['x']);
  r.cancel();
  go();
  expect(await p).toEqual({ status: 'canceled' });
  const w = new Run([asks, end]);
  await w.start([]);
  w.cancel();
  expect(await w.resume({ yes: true })).toEqual({ status: 'canceled' });
  expect(seen).toEqual([]);
  const bad = new Run([{ id: 'bad', execute: async () => Promise.reject(new Error('oops')) }, end]);
  expect(await bad.start([])).toMatchObject({ status: 'failed', error: { message: 'oops' } });
});
