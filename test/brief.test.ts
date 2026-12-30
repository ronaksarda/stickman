import { expect, it, vi } from 'vitest';
import { asksBrief, briefing, briefMe, cityIn, hasNews, note, type Facts } from '../electron/brief';
import { rt } from '../electron/tools/rt';
import { fresh, readReply, shouldAsk } from '../electron/curious';

const NOW = new Date('2026-12-28T12:00:00').getTime();
const at = (h: number, day = 28) => new Date(2026, 11, day, h).getTime();
const facts = (f: Partial<Facts> = {}): Facts => ({ now: NOW, from: at(9, 27), planned: [], log: [], files: [], ...f });
const words = (s: string) => s.split(/\s+/).length;

it('says what is there, and only that', () => {
  const b = briefing(facts({ planned: [{ what: 'Tea', at: at(17) }, { what: 'Call Mom', at: at(15) }, { what: 'Call Dad', at: at(9, 29) }], log: [{ at: at(10), what: 'sort my photos', how: 'failed' }], files: ['a.pdf', 'b.zip', 'c.png'] }));
  expect(b.say).toBe('2 things today, first Call Mom, 3:00 PM. 1 job failed, 3 new files in Downloads.');
  for (const x of ['3:00 PM Call Mom', '5:00 PM Tea', 'sort my photos', 'a.pdf', 'b.zip', 'c.png']) expect(b.card).toContain(x);
  expect(b.card).not.toMatch(/Dad|Finished|off|Last I heard/);
});

it('an empty day gets no invented line and no card', () => {
  expect(briefing(facts())).toEqual({ say: 'Nothing planned today.', card: '' });
  expect(briefing(facts({ files: null }))).toEqual({ say: 'Nothing planned today.', card: '' });
  expect(briefing(facts({ mail: true })).say).toBe("I can't read calendars or mail. Nothing planned today.");
});

it('tells what was due while he was off', () => {
  const b = briefing(facts({ log: [{ at: at(11), due: at(9, 27), what: 'Call Mom', how: 'late' }] }));
  expect(b.say).toBe('Due while I was off: Call Mom. Nothing planned today.');
  expect(b.card).toContain('Call Mom (Sun 9:00 AM)');
});

it('never more than 25 words', () => {
  const long = 'write the long letter to the landlord about the broken heater in the kitchen and the window';
  const log: Facts['log'] = (['late', 'late', 'failed', 'done'] as const).map((how) => ({ at: at(10), what: long, how }));
  const b = briefing(facts({ mail: true, planned: [{ what: long, at: at(15) }], log, files: Array(40).fill('x.pdf'), workingOn: long, weather: 'Pune: 21°C, clear' }));
  expect(words(b.say)).toBeLessThanOrEqual(25);
  expect(b.say).toContain('1 job failed, 1 finished, 40 new files in Downloads.');
  expect(b.card).toContain('and 32 more');
});

it('knows the phrases, and leaves the rest to the brain', () => {
  for (const t of ['brief me', 'Brief me.', 'hey stick, brief me please', "what's on today?", 'What did I miss?', 'what’s on today', 'did I miss anything while I was away', 'give me the short version of today', 'catch me up', 'good morning, brief me']) expect(asksBrief(t), t).toBe('day');
  for (const t of ['brief me on my calendar', 'did I miss any emails?', 'brief me on my mail and calendar']) expect(asksBrief(t), t).toBe('mail');
  for (const t of ['brief me on the elections', "what's on TV today", 'what did I miss in the movie', 'write a brief for Mom', 'what is today', 'summary of the news today', 'send Dad a briefing']) expect(asksBrief(t), t).toBeNull();
});

it('offers itself once a day, and only with news', () => {
  const s = { ...fresh(), ignored: 0 };
  expect(shouldAsk(s, NOW, at(9), 0, {}, true)?.id).toBe('brief');
  expect(shouldAsk(s, NOW, at(9), 0, {}, false)?.id).toBe('name');
  expect(shouldAsk({ ...s, last: at(8) }, NOW, at(9), 0, {}, true)).toBeNull();
  const kind = (t: string, id = 'brief') => readReply(id, t).kind;
  for (const t of ['yes', 'Yes please.', 'sure', 'go ahead', 'brief me']) expect(kind(t), t).toBe('answer');
  for (const t of ['no', 'not now']) expect(kind(t), t).toBe('skip');
  for (const t of ['open Discord', 'a website']) expect(kind(t), t).toBe('request');
  expect(kind('brief me', 'working on')).toBe('request'); // never kept as the answer to a question
});

it('a job that worked the second time did not fail, and asking twice tells the same', async () => {
  vi.useFakeTimers({ now: NOW });
  expect(hasNews([], NOW)).toBe(false);
  note('sort my photos', 'failed');
  expect(hasNews([], NOW)).toBe(true);
  expect(hasNews([], NOW + 3 * 86_400_000)).toBe(false);
  note('sort my photos\n(You asked: "which?")', 'done');
  note('my password is hunter22', 'failed');
  rt.settings = () => ({ roots: [] }) as never;
  const ask = () => briefMe('day', [], 'C:/none', { told: '' });
  const first = await ask();
  expect(first.say).toBe('Nothing planned today. 1 job failed, 1 finished.');
  expect(first.card).not.toContain('hunter22');
  vi.setSystemTime(NOW + 60_000);
  expect(await ask()).toEqual(first);
  expect(hasNews([])).toBe(false); // told already
  vi.setSystemTime(NOW + 86_400_000);
  expect((await ask()).say).toBe('Nothing planned today.');
  vi.useRealTimers();
});

it('takes the city only from what they said about themself', () => {
  expect(cityIn('likes films; remembered: Mom has a cat | I live in New Delhi and like tea')).toBe('New Delhi');
  expect(cityIn('remembered: Mom lives in Paris | I like Rome')).toBeNull();
});
