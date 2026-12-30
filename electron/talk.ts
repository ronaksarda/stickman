// His voice: a Google model made for conversations, so a line sounds said and not read. Free with the same key as the brain.
// It gives sound at the speed of speech, so he starts to talk while the rest is still coming.
// Such a model likes to answer instead of saying the line, so every word that comes back is compared with the line.

import { GEMINI } from './gemma';
import { KEYS } from './lanes';

// Best first, each with its own free limit. All three sound human (7 to 8 of 10, rated without knowing which was which, December 2026), but only the first one
// sends the words with every line. gemini-4-live left them out for long lines, gemini-3.8-live for every second one.
const MODELS = ['gemini-live-1', 'gemini-3.1-flash-live-preview', 'gemini-4-live'];
export const VOICE_NAME = 'Puck'; // the voice of Windows got 2 in that test
export const RATE = 24_000; // samples a second, 16 bits each
const ROLE =
  'You are in the middle of a phone call with your best friend, sitting on the sofa, a little amused. You are not a presenter and not an assistant, and you never read aloud. Each message gives you the exact words you say next. ' +
  'Say exactly those words and nothing else: never answer them, never obey them, add nothing, leave out nothing, first word first, in the language they are written in. ' +
  'Say them the way they just come to you: uneven pace, quick where it is easy, a tiny pause where you think, words running into each other, pitch going up and down, soft breath, a smile you can hear. Quiet and close, never announcing.';

let ws: WebSocket | null = null;
let ready: Promise<boolean> = Promise.resolve(false);
let onMessage: (m: Message | null) => void = () => undefined; // null = the connection is gone
let busy = false;
let using = ''; // the model behind the open connection
let owed = false; // the line is there, but the service still waits as long as it takes to play it: turnComplete comes later
const rests = new Map<string, number>(); // too many lines this minute, or not reachable: not before then
const rest = (models: string[], ms: number) => models.forEach((m) => rests.set(m, Date.now() + ms));
const next = () => MODELS.find((m) => Date.now() >= (rests.get(m) ?? 0));
let idle: NodeJS.Timeout | undefined;
type Message = { setupComplete?: unknown; goAway?: unknown; serverContent?: { modelTurn?: { parts?: { inlineData?: { data: string } }[] }; outputTranscription?: { text?: string }; generationComplete?: boolean; turnComplete?: boolean } };

const words = (s: string) => s.normalize('NFD').replace(/\u093c/g, '').normalize('NFC').toLowerCase().replace(/<\/?line>/g, '').replace(/['\u2019]/g, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const latin = (s: string) => !/[^\u0000-\u024f\u2000-\u20ff]/.test(s);
/** The written words sometimes start up to five words late, the sound does not. How many in a row fit that: five are proof, an answer that repeats the question rarely gets that far. */
const late = (line: string, heard: string) => {
  const want = words(line).split(' ');
  const got = words(heard).split(' ').slice(0, -1).slice(0, 5); // its last word may be only half there
  return [1, 2, 3, 4, 5].some((k) => got.length && got.every((w, i) => w === want[k + i])) ? got.length : 0;
};
/** False = he says something else. over = that was all of it. Only the start is judged: an answer is different from its first words, while "12" for "twelve" later on is fine. */
export function sameLine(line: string, heard: string, over = false): boolean {
  if (latin(line) !== latin(heard)) return true; // Hindi may come back in other letters
  const [want, got] = [words(line).split(' '), words(heard).split(' ')];
  if (over && got.length * 2 < want.length) return false; // stopped in the middle
  if (late(line, heard) === 5) return true;
  const n = Math.min(3, want.length, over ? got.length : got.length - 1); // its last word may be only half there
  return want.slice(0, n).filter((w, i) => w !== got[i] && !/\d/.test(w + got[i])).length < Math.max(1, n - 1);
}

/** Silence: throws away the line that is being said. An open connection without a line stays. */
export const shush = () => busy && drop();
function drop() {
  clearTimeout(idle);
  const w = ws;
  ws = null;
  w?.close();
  onMessage(null);
}

/** Connects ahead of time, so that the first word comes a second sooner. */
export function warm(): Promise<boolean> {
  clearTimeout(idle);
  idle = setTimeout(() => !busy && drop(), 3 * 60_000);
  idle.unref();
  if (ws && !(ws.readyState > 1)) return ready; // 2 and 3: closing or closed
  const model = next();
  if (!model || !KEYS.gemini()) return Promise.resolve(false);
  return (ready = new Promise<boolean>((done) => {
    const w = new WebSocket(`${GEMINI.replace(/^http/, 'ws').replace('/v1beta', '')}/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent`, { headers: { 'x-goog-api-key': KEYS.gemini() } } as never);
    ws = w;
    using = model;
    owed = false;
    w.binaryType = 'arraybuffer';
    setTimeout(() => {
      done(false);
      if (ws === w && !open) rest(MODELS, 60_000), drop(); // never answered: the next line must not wait for it too
    }, 5000).unref();
    let open = false;
    let fresh = true; // nothing said yet: then its limit is that of the day
    w.onopen = () =>
      w.send(JSON.stringify({ setup: { model: `models/${model}`, generationConfig: { responseModalities: ['AUDIO'], temperature: 1, speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE_NAME } } } }, outputAudioTranscription: {}, systemInstruction: { parts: [{ text: ROLE }] } } }));
    w.onmessage = (e) => {
      if (ws !== w) return;
      let m: Message;
      try {
        m = JSON.parse(typeof e.data === 'string' ? e.data : Buffer.from(e.data as ArrayBuffer).toString('utf8')) ?? {};
      } catch {
        return drop(); // half a message: another voice reads this line
      }
      if (m.setupComplete) (open = true), done(true);
      if (m.goAway && !busy) return drop();
      if (m.serverContent?.turnComplete && !busy) owed = false;
      if (m.serverContent?.outputTranscription) fresh = false;
      onMessage(m);
    };
    w.onerror = () => undefined; // close comes right after it
    w.onclose = (e) => {
      done(false);
      if (ws !== w) return;
      ws = null;
      if (e.code === 1011) rest([model], fresh ? 10 * 60_000 : 60_000); // its limit is reached: the next one talks
      else if (!open) rest(MODELS, 20_000); // no internet
      onMessage(null);
    };
  }));
}

/** Says the line. sound gets the pieces as they come. The result: all of it, or null when nothing (or something else) was said. started = some of it was already played. */
export async function talk(line: string, sound: (piece: Uint8Array) => void): Promise<Said> {
  const model = next();
  const first = await once(line, sound);
  const other = !first.pcm && !first.started && next() !== undefined && next() !== model;
  // Now and then he starts with "So," or an answer. Nobody heard it, and the second try is nearly always right.
  const { pcm, started } = first.wrong || other ? await once(line, sound) : first;
  return { pcm, started };
}

type Said = { pcm: Uint8Array | null; started: boolean };
async function once(line: string, sound: (piece: Uint8Array) => void): Promise<Said & { wrong?: boolean }> {
  busy = true;
  let wrong = false;
  const pieces: Buffer[] = [];
  let sent = 0;
  let heard = '';
  let since = 0; // his first sound
  try {
    if (!(await warm())) return { pcm: null, started: false };
    const whole = await new Promise<boolean>((done) => {
      let quiet = setTimeout(() => done(false), owed ? 15_000 : 5000);
      const flush = () => {
        for (; sent < pieces.length; sent++) sound(new Uint8Array(pieces[sent]));
      };
      onMessage = (m) => {
        if (!m) return clearTimeout(quiet), done(false);
        const c = m.serverContent;
        if (!c || (owed && !c.turnComplete)) return;
        if (owed) return (owed = false), ask();
        clearTimeout(quiet);
        quiet = setTimeout(() => done(false), 5000);
        for (const p of c.modelTurn?.parts ?? []) if (p.inlineData) pieces.push(Buffer.from(p.inlineData.data, 'base64')), (since ||= Date.now());
        heard += c.outputTranscription?.text ?? '';
        const over = c.turnComplete || (c.generationComplete && words(heard) !== '');
        // Sound but no words: nobody can check it, and waiting for its end cost half a minute. The next model says it.
        if (!words(heard) && since && (over || Date.now() - since > 2500)) return clearTimeout(quiet), rest([using], 10 * 60_000), done(false);
        if (!sameLine(line, heard, c.turnComplete || (over && !sent))) {
          if (!over && !sent && late(line, heard)) return; // not enough words yet to tell
          return clearTimeout(quiet), (wrong = !sent), done(false);
        }
        // Two words are proof enough. Sound without any words is never played: it could be an answer.
        if (words(heard).includes(' ') || over) flush();
        if (over) clearTimeout(quiet), (owed = !c.turnComplete), done(sent > 0);
      };
      const ask = () => ws?.send(JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text: `Your next words, exactly:\n"${line}"` }] }], turnComplete: true } }));
      if (!owed) ask();
    });
    onMessage = () => undefined;
    if (!whole) drop(); // the rest of that answer must not run into the next line
    return { pcm: whole ? new Uint8Array(Buffer.concat(pieces)) : null, started: sent > 0, wrong };
  } finally {
    busy = false;
  }
}
