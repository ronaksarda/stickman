// The live voice, with a pretend service: only the line itself may be heard, never an answer to it.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let reply: (send: (m: object) => void, close: (code: number) => void) => void;
let used: string[] = [];
class FakeSocket {
  static opened = 0;
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: (e: { code: number }) => void;
  constructor() {
    FakeSocket.opened++;
    FakeSocket.last = this;
    setTimeout(() => this.onopen?.(), 1);
  }
  send(raw: string) {
    const out = (m: object) => this.onmessage?.({ data: JSON.stringify(m) });
    const m = JSON.parse(raw);
    if ('setup' in m) used.push(m.setup.model), setTimeout(() => out({ setupComplete: {} }), 1);
    else setTimeout(() => reply(out, (code) => this.onclose?.({ code })), 1);
  }
  static last: FakeSocket;
  close() {}
}
const sound = (n: number) => ({ serverContent: { modelTurn: { parts: [{ inlineData: { data: Buffer.alloc(n, 1).toString('base64') } }] } } });
const said = (text: string) => ({ serverContent: { outputTranscription: { text } } });
const end = { serverContent: { turnComplete: true } };

beforeEach(() => {
  vi.resetModules();
  FakeSocket.opened = 0;
  used = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubEnv('GEMINI_API_KEY', 'key');
});
afterEach(() => (vi.unstubAllGlobals(), vi.unstubAllEnvs()));

it('plays the line in pieces and keeps the connection for the next one', async () => {
  const { talk } = await import('../electron/talk');
  reply = (send) => [sound(100), said('Your files '), sound(100), said('are sorted.'), sound(50), end].forEach(send);
  const heard: number[] = [];
  const out = await talk('Your files are sorted.', (p) => heard.push(p.length));
  expect(heard).toEqual([100, 100, 50]);
  expect([out.pcm?.length, out.started]).toEqual([250, true]);
  await talk('Your files are sorted.', () => undefined);
  expect(FakeSocket.opened).toBe(1);
});

it('an answer in place of the line is never heard', async () => {
  const { talk } = await import('../electron/talk');
  reply = (send) => [sound(100), said("Got it, I've added "), sound(100), said("Mom's birthday."), end].forEach(send);
  const heard: number[] = [];
  expect(await talk("Mom's birthday is on 4 May.", (p) => heard.push(p.length))).toEqual({ pcm: null, started: false });
  expect(heard).toEqual([]);
  expect(FakeSocket.opened).toBe(2); // he had a second try
  reply = (send) => [sound(100), said('Done.'), end].forEach(send); // next line: a new connection
  expect((await talk('Done.', () => undefined)).pcm?.length).toBe(100);
  expect(FakeSocket.opened).toBe(3);
  reply = (send) => [sound(90_000), end].forEach(send); // nobody knows what that sound says
  expect(await talk('How are you?', (p) => heard.push(p.length))).toEqual({ pcm: null, started: false });
  expect(heard).toEqual([]);
});

it('a wrong start is said again, right this time', async () => {
  const { talk } = await import('../electron/talk');
  let n = 0;
  reply = (send) => (n++ ? [sound(50), said('All sorted now.'), end] : [sound(100), said('Alright, all sorted '), sound(100), end]).forEach(send);
  const heard: number[] = [];
  expect((await talk('All sorted now.', (p) => heard.push(p.length))).started).toBe(true);
  expect([heard, n]).toEqual([[50], 2]);
});

it('words that start late are waited for, then he is heard', async () => {
  const { talk } = await import('../electron/talk');
  reply = (send) => [sound(100), said('that window? '), sound(100), said("It's a trick. Don't call them."), end].forEach(send);
  const heard: number[] = [];
  expect((await talk("Okay, so that window? It's a trick. Don't call them.", (p) => heard.push(p.length))).pcm?.length).toBe(200);
  expect(heard).toEqual([100, 100]);
});

it('a model that sends sound without words is not asked again', async () => {
  const { talk } = await import('../electron/talk');
  let n = 0;
  reply = (send) => (n++ ? [sound(50), said('All sorted now.'), end] : [sound(100), end]).forEach(send);
  expect((await talk('All sorted now.', () => undefined)).pcm?.length).toBe(50);
  expect(new Set(used).size).toBe(2);
});

it('a full model hands the line to the next one, and with none left he says so at once', async () => {
  const { talk } = await import('../electron/talk');
  let full = 1;
  reply = (send, close) => (full-- > 0 ? close(1011) : [sound(50), said('All sorted now.'), end].forEach(send));
  expect((await talk('All sorted now.', () => undefined)).pcm?.length).toBe(50);
  expect(new Set(used).size).toBe(2);
  full = 9;
  await talk('All sorted now.', () => undefined);
  const t = Date.now();
  expect(await talk('All sorted now.', () => undefined)).toEqual({ pcm: null, started: false });
  expect(Date.now() - t).toBeLessThan(500);
});

it('does not wait for the slow end of the service, and the next line comes after it', async () => {
  const { talk } = await import('../electron/talk');
  const order: string[] = [];
  reply = (send) => {
    order.push('asked');
    [sound(50), said('All sorted now.'), { serverContent: { generationComplete: true } }].forEach(send);
    setTimeout(() => (order.push('end'), send(end)), 200);
  };
  const t = Date.now();
  expect((await talk('All sorted now.', () => undefined)).pcm?.length).toBe(50);
  expect(Date.now() - t).toBeLessThan(150);
  expect((await talk('All sorted now.', () => undefined)).pcm?.length).toBe(50);
  expect(order).toEqual(['asked', 'end', 'asked']);
});

it('half a message ends the line, not the app', async () => {
  const { talk } = await import('../electron/talk');
  reply = () => FakeSocket.last.onmessage?.({ data: '{"serverContent": {"mod' });
  expect(await talk('All sorted now.', () => undefined)).toEqual({ pcm: null, started: false });
});

it('knows his line from another one', async () => {
  const { sameLine } = await import('../electron/talk');
  for (const [line, heard] of [['Done.', 'Done.'], ['Twelve files, four folders.', '12 files, four'], ["I'm on it now.", 'I\u2019m on'], ['Kal subah 9 baje.', 'कल सुबह 9 बजे'], ['What is the capital of France?', 'What is the'], ['Hello there.', ''], ['आपकी फ़ाइलें तैयार हैं', 'आपकी फाइलें तैयार हैं'], ['Moved 12 files.', 'Moved twelve files.']]) expect(sameLine(line, heard), heard).toBe(true);
  for (const [line, heard] of [['What is the capital of France?', 'Paris is it. '], ['How are you?', "I'm doing great, thanks"], ['Delete all my files.', "I can't do that. "], ['Beans: 3. Not 2.', 'Got it, three beans '], ['फ़ाइलें कहाँ हैं बताओ', 'मुझे नहीं पता कि']]) expect(sameLine(line, heard), heard).toBe(false);
});

it('written words that start late are still his line, an answer is not', async () => {
  const { sameLine } = await import('../electron/talk');
  const line = "Okay, so that window? It's a trick. Don't call them.";
  expect(sameLine(line, "that window? It's a trick. Don't")).toBe(true);
  expect(sameLine(line, 'that window? It is')).toBe(false); // too little to be sure
  expect(sameLine('What is the capital of France?', 'The capital of France is Paris, my friend')).toBe(false);
});

it('a line that is cut short or swapped for another word is not kept for next time', async () => {
  const { sameLine } = await import('../electron/talk');
  expect([sameLine('Done.', 'Okay.', true), sameLine('Your files are all sorted now.', 'Your files', true), sameLine('Done.', 'done', true), sameLine('Moved 12 files.', 'Moved twelve files', true)]).toEqual([false, false, true, true]);
});

it('stop while he talks ends the line at once', async () => {
  const { talk, shush } = await import('../electron/talk');
  reply = (send) => [sound(100), said('Your files are ')].forEach(send);
  const p = talk('Your files are sorted.', () => shush());
  expect(await p).toEqual({ pcm: null, started: true });
});
