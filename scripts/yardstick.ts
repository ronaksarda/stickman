// How well does he hear YOU? Twenty sentences in your voice are the yardstick for every change to his ears.
//
//   npm run yardstick         a page to record them. They stay on this PC: %APPDATA%\couch\yardstick
//   npm run yardstick check   is a sentence cut off? how many words are wrong? The second part sends the recordings to ElevenLabs
//                             (or Groq), with your key, like every spoken request. "check local" only looks for cut sentences.
import { config } from 'dotenv';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { ear, FRAME, loadVoiceModel, RATE } from '../src/ear';
import { setHints, sttReady, transcribe, wav, type Speaks } from '../electron/voice';
import { SENTENCES, wrongWords } from './yardstick-list';

const data = join(process.env.APPDATA ?? '.', 'couch');
const dir = join(data, 'yardstick');
const file = (i: number) => join(dir, `${String(i + 1).padStart(2, '0')}.wav`);
const PORT = 8791;

function record() {
  mkdirSync(dir, { recursive: true });
  const page = readFileSync(join(__dirname, 'yardstick.html'));
  const mic = readFileSync(join(__dirname, '../src/public/mic.js'));
  const server = createServer((req, res) => {
    // Only this PC, and only this page: another website can neither read the list nor save anything.
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host ?? '')) return void res.writeHead(403).end();
    if (req.url === '/') return void res.setHeader('Content-Type', 'text/html; charset=utf-8').end(page);
    if (req.url === '/mic.js') return void res.setHeader('Content-Type', 'text/javascript').end(mic);
    if (req.url === '/list') return void res.setHeader('Content-Type', 'application/json').end(JSON.stringify(SENTENCES.map((s, i) => ({ ...s, done: existsSync(file(i)) }))));
    const i = Number(/^\/save\/(\d{1,2})$/.exec(req.url ?? '')?.[1] ?? -1);
    if (req.method !== 'POST' || !SENTENCES[i] || req.headers['x-stick'] !== '1') return void res.writeHead(404).end();
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (d: Buffer) => ((size += d.length) > 4_000_000 ? req.destroy() : parts.push(d)));
    req.on('end', () => (writeFileSync(file(i), wav(Buffer.concat(parts))), res.end()));
  });
  server.on('error', () => (console.log(`Port ${PORT} is taken. Is this already running in another window?`), process.exit(1)));
  server.listen(PORT, '127.0.0.1', () => console.log(`Open http://localhost:${PORT} and read the ${SENTENCES.length} sentences.\nPress Ctrl+C here when you are done.`));
}

/** Where he would have stopped, and how long you really spoke, in seconds. */
async function listen(model: Awaited<ReturnType<typeof loadVoiceModel>>, sound: Float32Array) {
  model.reset();
  const e = ear(0);
  let stop = Infinity;
  let last = 0;
  for (let i = 0; i + FRAME <= sound.length; i += FRAME) {
    const p = await model.hears(sound.subarray(i, i + FRAME));
    const at = (i + FRAME) / RATE;
    if (p > 0.5) last = at;
    if (stop === Infinity && e.done(p, at * 1000)) stop = at;
  }
  return { stop, last };
}

async function check(local: boolean) {
  const have = SENTENCES.map((s, i) => ({ ...s, i })).filter(({ i }) => existsSync(file(i)));
  if (!have.length) return console.log('Nothing recorded yet. First: npm run yardstick');
  const model = await loadVoiceModel(new Uint8Array(readFileSync(join(__dirname, '../src/public/silero.onnx'))));
  let cut = 0;
  for (const s of have) {
    const b = readFileSync(file(s.i));
    const sound = Float32Array.from({ length: (b.length - 44) >> 1 }, (_, k) => b.readInt16LE(44 + k * 2) / 32768);
    const { stop, last } = await listen(model, sound);
    if (stop < last) cut++, console.log(`CUT  ${s.i + 1}. he stopped after ${stop.toFixed(1)} s, you spoke until ${last.toFixed(1)} s: ${s.text}`);
    if (!last) console.log(`?    ${s.i + 1}. no voice in the recording: ${s.text}`);
  }
  console.log(`${cut} of ${have.length} sentences cut.`);
  if (local) return;
  config({ path: [join(data, '.env'), join(__dirname, '../.env')], quiet: true });
  if (!sttReady()) return console.log('No key for speech, so no words to compare.');
  for (const speaks of ['auto', 'en', 'hi'] as Speaks[]) {
    setHints({ speaks });
    let wrong = 0;
    let words = 0;
    let failed = 0;
    for (const s of have) {
      try {
        const got = await transcribe(new Uint8Array(readFileSync(file(s.i))), 'audio/wav');
        const w = wrongWords(s.text, got);
        wrong += w.wrong;
        words += w.words;
        if (w.wrong) console.log(`  ${speaks}  ${s.i + 1}. "${s.text}"  heard: "${got}"`);
      } catch {
        failed++;
      }
    }
    console.log(`I speak "${speaks}": ${wrong} of ${words} words wrong${words ? ` (${Math.round((100 * wrong) / words)} percent)` : ''}${failed ? `, ${failed} not answered` : ''}.`);
  }
  console.log('Choose the best one in the tray, "I speak".');
}

if (process.argv[2] === 'check') void check(process.argv[3] === 'local');
else record();
