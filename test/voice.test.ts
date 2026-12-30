// The line that stays open while you speak. The service is a stand-in here: no internet, no key.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '.' } }));
const { hear, setHints, transcribe, wav } = await import('../electron/voice');

type Msg = { message_type: string; audio_base_64: string; commit: boolean };
class Line {
  static all: Line[] = [];
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  got: Msg[] = [];
  closed = false;
  constructor(readonly url: string, readonly opts: { headers: Record<string, string> }) {
    Line.all.push(this);
  }
  send = (s: string) => void this.got.push(JSON.parse(s) as Msg);
  close = () => void (this.closed = true);
  says = (message_type: string, text?: string, more = {}) => this.onmessage?.({ data: JSON.stringify({ message_type, text, ...more }) });
  sound = () => Buffer.concat(this.got.map((m) => Buffer.from(m.audio_base_64, 'base64')));
}
const posts: { url: string; form: FormData }[] = [];
let answer: (url: string) => Response = () => Response.json({ text: 'the whole recording' });

beforeEach(() => {
  Line.all = [];
  posts.length = 0;
  vi.stubGlobal('WebSocket', Line);
  vi.stubGlobal('fetch', async (url: string, o: { body: FormData }) => (posts.push({ url, form: o.body }), answer(url)));
  vi.stubEnv('ELEVENLABS_API_KEY', 'test-key');
  vi.stubEnv('GROQ_API_KEY', '');
  answer = () => Response.json({ text: 'the whole recording' });
});
afterEach(() => (vi.unstubAllGlobals(), vi.unstubAllEnvs(), vi.useRealTimers(), setHints({ speaks: 'auto', apps: [] })));
const bit = (n: number) => new Uint8Array([n, n]);

it('words come while he speaks, and no sound is lost before the line is open', async () => {
  const words: string[] = [];
  const e = hear((t) => words.push(t));
  e.push(bit(1)), e.push(bit(2));
  const [line] = Line.all;
  expect(line.got).toHaveLength(0);
  line.says('session_started');
  e.push(bit(3));
  expect([...line.sound()]).toEqual([1, 1, 2, 2, 3, 3]);
  line.says('partial_transcript', 'open');
  line.says('partial_transcript', 'open Discord');
  const end = e.end();
  expect(line.got.at(-1)!.commit).toBe(true);
  line.says('committed_transcript', 'Open Discord.');
  expect(await end).toBe('Open Discord.');
  expect(words).toEqual(['open', 'open Discord']);
  expect(posts).toHaveLength(0);
  expect(line.closed).toBe(true);
  expect(line.url).not.toContain('test-key'); // the key is in a header, never in an address
  expect(line.opts.headers['xi-api-key']).toBe('test-key');
});

it('the sentence is over before the line is open: still answered from it', async () => {
  const e = hear(() => undefined);
  e.push(bit(1));
  const end = e.end();
  Line.all[0].says('session_started');
  expect(Line.all[0].got).toMatchObject([{ commit: true }]);
  Line.all[0].says('committed_transcript', 'Stop.');
  expect(await end).toBe('Stop.');
});

it('the line breaks, says no, or never answers: the whole recording goes the normal way', async () => {
  for (const how of ['close', 'error', 'silence'] as const) {
    posts.length = 0;
    vi.useFakeTimers();
    const e = hear(() => undefined);
    e.push(bit(1));
    const line = Line.all.at(-1)!;
    line.says('session_started');
    if (how === 'close') line.onclose!();
    if (how === 'error') line.says('quota_exceeded', undefined, { error: 'x' });
    e.push(bit(2));
    const end = e.end();
    await vi.advanceTimersByTimeAsync(3100);
    expect(await end, how).toBe('the whole recording');
    const file = posts[0].form.get('file') as File;
    expect(file.size, how).toBe(44 + 4); // both pieces
    expect(posts[0].form.get('no_verbatim')).toBe('true');
    vi.useRealTimers();
  }
});

it('dropped: nothing more is sent anywhere', () => {
  const e = hear(() => undefined);
  e.push(bit(1));
  Line.all[0].says('session_started');
  e.drop();
  const n = Line.all[0].got.length;
  e.push(bit(2));
  expect(Line.all[0].got).toHaveLength(n);
  expect(Line.all[0].closed).toBe(true);
  expect(posts).toHaveLength(0);
});

it('ElevenLabs used up: Groq, if there is a key. The language goes along', async () => {
  setHints({ speaks: 'hi', apps: ['WhatsApp'] });
  answer = (url) => (url.includes('elevenlabs') ? new Response('', { status: 401 }) : Response.json({ text: 'from groq' }));
  await expect(transcribe(wav(bit(1)), 'audio/wav')).rejects.toThrow('stt-401');
  vi.stubEnv('GROQ_API_KEY', 'other-key');
  expect(await transcribe(wav(bit(1)), 'audio/wav')).toBe('from groq');
  const groq = posts.at(-1)!;
  expect(groq.url).toBe('https://api.groq.com/openai/v1/audio/transcriptions');
  expect([groq.form.get('language'), groq.form.get('prompt')]).toEqual(['hi', 'WhatsApp']);
  expect(posts[0].form.get('language_code')).toBe('hi');
});

it('the .wav header says what is inside', () => {
  const w = Buffer.from(wav(new Uint8Array(3200)));
  expect([w.toString('latin1', 0, 4), w.readUInt32LE(4), w.toString('latin1', 8, 16), w.readUInt32LE(24), w.readUInt32LE(40), w.length]).toEqual(['RIFF', 3236, 'WAVEfmt ', 16000, 3200, 3244]);
});

it('his voice: one line at a time, a busy moment is tried again, used up is told once', async () => {
  const { speak, voiceUsedUp } = await import('../electron/voice');
  let now = 0;
  let most = 0;
  let calls = 0;
  let reply = (n: number) => (n === 2 ? Response.json({ detail: { code: 'concurrent_limit_exceeded' } }, { status: 429 }) : new Response(new Uint8Array([n])));
  vi.stubEnv('ELEVENLABS_API_KEY', 'key');
  vi.stubGlobal('fetch', async () => {
    most = Math.max(most, ++now);
    const n = ++calls;
    await new Promise((r) => setTimeout(r, 5));
    now--;
    return reply(n);
  });
  const said = await Promise.all(['a', 'b', 'c'].map((t) => speak(t, false)));
  expect(said.every((b) => b instanceof Uint8Array && b.length === 1)).toBe(true); // the second one came through on the next try
  expect([most, calls]).toEqual([1, 4]);
  expect(await speak('nobody waits for this one', false, undefined, () => false)).toBeNull();
  expect(calls).toBe(4);
  reply = () => Response.json({ detail: { status: 'quota_exceeded' } }, { status: 401 });
  expect(await speak('d', false)).toBeNull();
  expect([voiceUsedUp(), voiceUsedUp()]).toEqual([true, false]);
  expect(await speak('e', false)).toBeNull();
  expect(calls).toBe(5); // no more asking for a while
});
