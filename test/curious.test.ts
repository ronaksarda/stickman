import { expect, it } from 'vitest';
import { chipsFor, fresh, jobShown, nameIn, QUESTIONS, readReply, readState, shouldAsk, welcome, type State } from '../electron/curious';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-24T12:00:00');
const ask = (s: State = fresh(), o: { used?: number; away?: number; known?: Record<string, string> } = {}) => shouldAsk(s, NOW, NOW - (o.used ?? 2 * HOUR), o.away ?? 0, o.known ?? {})?.id ?? null;

it('asks only in a quiet moment, and only when somebody is there', () => {
  expect(ask()).toBe('name');
  expect(ask(fresh(), { used: 10 * 60_000 })).toBeNull(); // he was used ten minutes ago
  expect(ask(fresh(), { away: 5 * 60_000 })).toBeNull(); // nobody at the PC
});

it('one question a day, and one a week when they are ignored', () => {
  const s = (hours: number, ignored: number): State => ({ asked: { name: NOW - hours * HOUR }, last: NOW - hours * HOUR, ignored });
  expect(ask(s(20, 0))).toBeNull();
  expect(ask(s(25, 1))).toBe('working on'); // the next one, not the same again
  expect(ask(s(25, 2))).toBeNull();
  expect(ask(s(24 * 8, 2))).toBe('working on');
});

it('never asks what he knows, except what changes', () => {
  const known = Object.fromEntries(QUESTIONS.map((q) => [q.id, 'x']));
  const asked = (days: number): State => ({ asked: Object.fromEntries(QUESTIONS.map((q) => [q.id, NOW - days * 24 * HOUR])), last: 0, ignored: 0 });
  expect(ask(asked(5), { known })).toBeNull();
  expect(ask(asked(22), { known })).toBe('working on');
});

it('tells an answer from a request', () => {
  const kind = (t: string, id = 'working on') => readReply(id, t).kind;
  for (const t of ['a website for my college', "I'm building a game", 'mostly studying and movies', 'my resume']) expect(kind(t), t).toBe('answer');
  for (const t of ['open Discord', 'please play some music', 'what time is it', 'sort my downloads', 'text Mom hi', 'volume up', 'is it raining?', 'lights off', 'next song', 'bring up Spotify', 'shut down', 'thanks', 'hey']) expect(kind(t), t).not.toBe('answer');
  for (const t of ['no', 'not now', 'skip', 'none of your business']) expect(kind(t), t).toBe('skip');
  for (const t of ['my password is hunter2', 'my pin is 1234', '9876 543 210']) expect(kind(t), t).toBe('private');
  expect(readReply('working on', "I'm working on a website")).toEqual({ kind: 'answer', text: 'a website' });
});

it('finds a name, and does not take a sentence for one', () => {
  for (const [t, n] of [['Dad', 'Dad'], ['call me dad.', 'Dad'], ['My name is Mary Ann', 'Mary Ann'], ["it's Mom", 'Mom'], ['मम्मी', 'मम्मी']]) expect(nameIn(t), t).toBe(n);
  for (const t of ['call me later', 'call me a cab', 'call me tonight', 'call me after lunch', 'call me asap', "I'm tired", 'you can choose any name you like for me', 'x@y.com', '']) expect(nameIn(t), t).toBeNull();
});

it('a damaged file is not a reason to ask all day', () => {
  expect(readState(null)).toEqual(fresh());
  expect(readState({ asked: { name: 'x', a: 5 }, last: 'soon', ignored: 1 })).toEqual({ asked: { a: 5 }, last: 0, ignored: 1, jobs: 0, jobAt: 0 });
});

it('greets with what he knows', () => {
  const at = new Date('2026-12-24T09:00:00');
  expect(new Set(Array.from({ length: 12 }, () => welcome({}, at))).size).toBeGreaterThan(8); // not the same words every morning
  expect(welcome({ name: 'Dad' }, at)).toMatch(/^Good morning, Dad\. ./);
  expect(welcome({ name: 'Dad', 'working on': 'a website.' }, at)).toBe('Good morning, Dad. Last I heard you were on a website. Need a hand?');
});

it('"Right / Not right" ignored three times: a week without, then again', () => {
  let s = fresh();
  for (let i = 0; i < 3; i++) (expect(chipsFor('agent.do', s, NOW)).toHaveLength(2), (s = readState(jobShown(s, NOW))));
  expect(chipsFor('agent.do', s, NOW + 6 * 24 * HOUR)).toEqual([]);
  expect(chipsFor('folder.sort', s, NOW)).toEqual(['Undo the sort']); // only the two that ask
  expect(chipsFor('agent.do', s, NOW + 8 * 24 * HOUR)).toHaveLength(2);
  expect(jobShown(s, NOW + 8 * 24 * HOUR).jobs).toBe(1);
  expect(chipsFor('timer.set', s, NOW)).toEqual([]);
});
