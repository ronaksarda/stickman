// Ears and mouth. transcribe: sound in, words out. speak: words in, sound out.
// ElevenLabs hears you, or Groq or Gemini without its key. Gemini talks (talk.ts), free with the key of the brain. ElevenLabs talks when that is not there. Without both he only writes.
// A good first file to read: transcribe and speak are each a single question to a server.
// hear is the third one: it sends your voice while you are still speaking, so the words come back at once.

import { app } from 'electron';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GEMINI, getProvider } from './gemma';
import { KEYS, URLS } from './lanes';
import { people } from './people';
import { RATE, shush, talk, VOICE_NAME } from './talk';

const API = 'https://api.elevenlabs.io/v1';
const STT_MODEL = 'scribe_v2'; // verified in ElevenLabs docs (Oct 2026)
const TTS_MODEL = 'eleven_flash_v2_5'; // starts speaking about a second sooner than the bigger model (measured Dec 2026)
const FORMAT = 'mp3_44100_128';
const VOICE = { speed: 1.0, stability: 0.65, similarity_boost: 0.8, style: 0, use_speaker_boost: true };

// process.env holds the keys from the .env file. "?? ''" means: if there is none, use an empty text.
// These are functions and not fixed values, because a key can be added while he is running.
const key = () => process.env.ELEVENLABS_API_KEY ?? '';
const voiceId = () => process.env.ELEVENLABS_VOICE_ID || 'nPczCjzI2devNBz1zQrb'; // Brian: deep and warm

const byGemini = () => getProvider() === 'gemini' && KEYS.gemini() !== ''; // chose the brain on this PC: then no sound goes to Google either
export const sttReady = () => key() !== '' || KEYS.groq() !== '' || byGemini();
export const ttsReady = () => key() !== '' && voiceId() !== '';

let ttsDownUntil = 0;
let inLine: Promise<unknown> = Promise.resolve();
let usedUp = false;
/** True once, when the voice service says that the credits of this month are gone. */
export const voiceUsedUp = () => usedUp && !(usedUp = false) && !byGemini();

/** What you speak. auto = the service finds out by itself, also for a mix of Hindi and English. */
export type Speaks = 'auto' | 'en' | 'hi';
let speaks: Speaks = 'auto';
let apps: string[] = [];
/** Hints for the service: your language, and the names of apps you may say. */
export function setHints(h: { speaks?: Speaks; apps?: string[] }) {
  speaks = h.speaks ?? speaks;
  apps = h.apps ?? apps;
}
// Your own list first. Kept short: the hints travel with every request.
const names = () => [...new Set([...people().map((p) => p.name), ...apps])].filter((n) => n.length < 50).slice(0, 50);

const EARS = ['gemini-transcribe-1', 'gemini-3.5-transcribe']; // each has its own free limit, the first takes 300 a day (December 2026)

/** The key that everybody has can hear too. These models only write down: they never answer, and silence stays empty. */
async function geminiHears(audio: Uint8Array, mime: string): Promise<string> {
  const body = JSON.stringify({ contents: [{ role: 'user', parts: [{ inlineData: { mimeType: mime.split(';')[0], data: Buffer.from(audio).toString('base64') } }] }] });
  let why = '';
  for (const model of EARS) {
    const res = await fetch(`${GEMINI}/models/${model}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEYS.gemini() }, body, signal: AbortSignal.timeout(25_000) }).catch(() => null);
    why = `stt-${res?.status ?? 'timeout'}`;
    if (!res?.ok) continue;
    const out = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    return (out.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join(' ').trim();
  }
  throw new Error(why);
}

/** Speech to text. The sound stays in memory and is dropped after this call; nothing is written to disk. */
export async function transcribe(audio: Uint8Array, mime: string): Promise<string> {
  if (!sttReady()) throw new Error('no-stt-key');
  const ask = async (url: string, headers: Record<string, string>, fields: [string, string][]) => {
    const form = new FormData();
    for (const [k, v] of fields) form.append(k, v);
    if (speaks !== 'auto') form.append(url.includes('groq') ? 'language' : 'language_code', speaks);
    form.append('file', new Blob([audio as Uint8Array<ArrayBuffer>], { type: mime }), mime === 'audio/wav' ? 'speech.wav' : 'speech.webm');
    const res = await fetch(url, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`stt-${res.status}`);
    const body = (await res.json()) as { text?: unknown };
    return typeof body.text === 'string' ? body.text : '';
  };
  try {
    if (!key()) throw new Error('no-elevenlabs-key');
    // no_verbatim: without "um" and false starts. tag_audio_events: no "(laughs)" in the request.
    return await ask(`${API}/speech-to-text`, { 'xi-api-key': key() }, [['model_id', STT_MODEL], ['tag_audio_events', 'false'], ['no_verbatim', 'true'], ...names().map((n): [string, string] => ['keyterms', n])]);
  } catch (e) {
    // Used up, down or no key: Whisper at Groq, then Gemini, whichever has a key.
    if (!KEYS.groq() && !byGemini()) throw e;
    const whisper = () => ask(`${URLS.groq()}/audio/transcriptions`, { Authorization: `Bearer ${KEYS.groq()}` }, [['model', 'whisper-large-v3-turbo'], ['prompt', names().join(', ')]]);
    if (!KEYS.groq()) return geminiHears(audio, mime);
    return whisper().catch((err: unknown) => (byGemini() ? geminiHears(audio, mime) : Promise.reject(err)));
  }
}

/** The usual 44 bytes in front of raw sound, so that it is a .wav file. */
export function wav(pcm: Uint8Array, rate = 16_000): Uint8Array {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0), h.writeUInt32LE(36 + pcm.length, 4), h.write('WAVEfmt ', 8), h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20), h.writeUInt16LE(1, 22), h.writeUInt32LE(rate, 24), h.writeUInt32LE(rate * 2, 28); // one channel
  h.writeUInt16LE(2, 32), h.writeUInt16LE(16, 34), h.write('data', 36), h.writeUInt32LE(pcm.length, 40);
  return new Uint8Array(Buffer.concat([h, pcm]));
}

export type Live = { push(pcm: Uint8Array): void; end(): Promise<string>; drop(): void };

/**
 * Words while you speak: a line to the service stays open and gets your voice piece by piece. onWords = what it understood so far.
 * All sound is also kept here until the end. If the line breaks, the whole recording is sent the normal way, so nothing is lost.
 */
export function hear(onWords: (text: string) => void, url = 'wss://api.elevenlabs.io/v1/speech-to-text/realtime'): Live {
  const kept: Uint8Array[] = [];
  const done: string[] = []; // sentences the service is sure about
  let ws: WebSocket | null = null;
  let open = false;
  let sent = 0;
  let finish: ((ok: boolean) => void) | null = null;
  const close = () => {
    const w = ws;
    ws = null;
    open = false;
    w?.close();
    finish?.(false);
  };
  const send = (commit = false) => {
    if (!ws || !open) return;
    const audio = Buffer.concat(kept.slice(sent));
    sent = kept.length;
    ws.send(JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: audio.toString('base64'), commit, sample_rate: 16_000 }));
  };
  const start = () => {
    const q = new URLSearchParams({ model_id: 'scribe_v2_realtime', audio_format: 'pcm_16000', commit_strategy: 'manual', no_verbatim: 'true' });
    if (speaks !== 'auto') q.set('language_code', speaks);
    for (const n of names()) q.append('keyterms', n);
    try {
      // Node's WebSocket takes headers. The key goes there and never into the address.
      const w = new WebSocket(`${url}?${q}`, { headers: { 'xi-api-key': key() } } as never);
      ws = w;
      w.onmessage = (e) => {
        if (ws !== w) return;
        let m: { message_type?: string; text?: unknown };
        try {
          m = JSON.parse(String(e.data));
        } catch {
          return close();
        }
        const text = typeof m.text === 'string' ? m.text.trim() : '';
        if (m.message_type === 'session_started') {
          open = true;
          send(finish !== null);
        } else if (m.message_type === 'partial_transcript') {
          if (text) onWords([...done, text].join(' '));
        } else if (m.message_type === 'committed_transcript') {
          if (text) done.push(text);
          finish?.(true);
        } else if ('error' in m) close(); // used up, too many at once, wrong key: the normal way will tell
      };
      w.onerror = w.onclose = () => ws === w && close();
    } catch {
      ws = null;
    }
  };
  return {
    push(pcm) {
      kept.push(pcm);
      if (kept.length === 1 && key()) start();
      else send();
    },
    async end() {
      if (!kept.length) return '';
      if (ws) {
        const ok = await new Promise<boolean>((r) => {
          finish = r;
          send(true);
          setTimeout(() => r(false), 3000).unref();
        });
        finish = null;
        close();
        if (ok && done.length) return done.join(' ');
      }
      return transcribe(wav(Buffer.concat(kept)), 'audio/wav');
    },
    drop: close,
  };
}

// Sentences he says often, like "Done.", are saved on disk the first time. After that they cost nothing and start at once.
/** Text to speech. sound gets the pieces while he already talks; then the result is true. Otherwise the whole sound, or null: nothing could say it. */
export async function speak(text: string, cache: boolean, sound?: (pcm: Uint8Array) => void, wanted = () => true): Promise<Uint8Array | true | null> {
  if (!ttsReady() && !byGemini()) return null;
  const dir = join(app.getPath('userData'), 'tts-cache');
  const file = join(dir, createHash('sha1').update(`${byGemini() ? `talk|${VOICE_NAME}` : `${voiceId()}|${TTS_MODEL}|${FORMAT}|${VOICE.speed}|${VOICE.stability}`}|${text}`).digest('hex') + (byGemini() ? '.wav' : '.mp3'));
  const saved = cache ? await readFile(file).catch(() => null) : null;
  if (saved) return new Uint8Array(saved);
  const save = (bytes: Uint8Array) => cache && void mkdir(dir, { recursive: true }).then(() => writeFile(file, bytes)).catch(() => undefined);
  const era = silences;
  // One after the other: a free plan takes 2 to 4 at once and refuses the rest. The lines are spoken one by one anyway.
  const mine = inLine.then(async () => {
    if (era !== silences || !wanted()) return null;
    const until = Date.now() + 10_000; // later than that nobody waits for the sound any more, and the next line does
    if (byGemini()) {
      const { pcm, started } = await talk(text, (p) => era === silences && sound?.(p)).catch(() => ({ pcm: null, started: false }));
      if (pcm) save(wav(pcm, RATE));
      if (started && sound) return true;
      if (pcm) return wav(pcm, RATE);
      if (era !== silences) return null;
      const read = await geminiSpeaks(text, until);
      if (read) return read;
    }
    const own = ttsReady() && Date.now() < until ? await fetchVoice(text) : null;
    if (own && !byGemini()) save(own);
    return own;
  });
  inLine = mine.catch(() => undefined); // one bad answer must not silence every line after it
  return mine;
}
let silences = 0;
/** He was told to be quiet: the lines still on their way are dropped. */
export const silence = () => (silences++, shush());

const MOUTHS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview']; // the free plan gives each about ten lines a day
const hoarse = new Map<string, number>(); // no more today, or a bad moment: not before then
/** Reads the line as it is. Null = all of them are used up or down. */
async function geminiSpeaks(text: string, until: number): Promise<Uint8Array | null> {
  const body = JSON.stringify({ contents: [{ parts: [{ text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE_NAME } } } } });
  for (const model of MOUTHS) {
    if (Date.now() < (hoarse.get(model) ?? 0)) continue;
    if (Date.now() >= until) return null;
    const res = await fetch(`${GEMINI}/models/${model}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEYS.gemini() }, body, signal: AbortSignal.timeout(Math.min(8_000, until - Date.now())) }).catch(() => null);
    if (!res?.ok) {
      const day = res?.status === 429 && /PerDay/.test(await res.text().catch(() => ''));
      hoarse.set(model, Date.now() + (day ? 60 : 1) * 60_000);
      continue;
    }
    const out = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { inlineData?: { data: string; mimeType: string } }[] } }[] } | null;
    const parts = (out?.candidates?.[0]?.content?.parts ?? []).flatMap((p) => p.inlineData ?? []);
    if (parts.length) return wav(Buffer.concat(parts.map((p) => Buffer.from(p.data, 'base64'))), Number(/rate=(\d+)/.exec(parts[0].mimeType)?.[1] ?? 24_000));
  }
  return null;
}

async function fetchVoice(text: string, again = true): Promise<Uint8Array | null> {
  if (Date.now() < ttsDownUntil) return null;
  const retry = async () => (again ? (await new Promise((r) => setTimeout(r, 700)), fetchVoice(text, false)) : null);
  try {
    const res = await fetch(`${API}/text-to-speech/${encodeURIComponent(voiceId())}?output_format=${FORMAT}`, {
      method: 'POST',
      headers: { 'xi-api-key': key(), 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: TTS_MODEL, voice_settings: VOICE }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      const why = await res.text().catch(() => '');
      // Busy for a moment is not the end: once he spoke with the robot voice of Windows for five minutes because of it.
      if (res.status >= 500 || (res.status === 429 && !/quota/i.test(why))) return retry();
      // Credits or key trouble: stay quiet for a while instead of failing every line.
      if (res.status === 401 || res.status === 402 || res.status === 429) ttsDownUntil = Date.now() + 5 * 60_000;
      if (/quota/i.test(why)) usedUp = true;
      return null;
    }
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return retry(); // no answer in time, or the connection broke
  }
}

const NOISE = /^(u+h+|u+m+|h+m+|m+|a+h+|e+r+|e+h+|o+h+|huh)$/i;

/** True for empty, noise-only or filler transcripts ("uh", "(background noise)"). */
export function isNoise(text: string): boolean {
  const t = text
    .replace(/\(.*?\)|\[.*?\]/g, ' ') // ElevenLabs tags sound events in brackets
    .replace(/[^\p{L}\p{M}\p{N}\s']/gu, ' ') // M: the vowel signs of Hindi
    .trim();
  if (/\d/.test(t)) return false; // "2" picks from a list
  if (t.length < 2) return true;
  return t.split(/\s+/).every((w) => NOISE.test(w));
}
