import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ear, FIRST_MS, FRAME, loadVoiceModel, MAX_MS, RATE } from '../src/ear';

const STEP = FRAME / (RATE / 1000); // 32 ms

/** talks = seconds in which the model is sure. Returns the second he stops listening. */
function stopsAt(talks: [from: number, to: number][], opts: { wait?: number; sure?: number } = {}) {
  const e = ear(0, opts.wait);
  for (let ms = STEP; ; ms += STEP) if (e.done(talks.some(([a, b]) => ms >= a * 1000 && ms < b * 1000) ? (opts.sure ?? 0.9) : 0.02, ms)) return { at: ms / 1000, spoke: e.spoke };
}

describe('he lets you finish', () => {
  it('a short order: stops 1.4 seconds after the last word, not before', () => {
    const { at, spoke } = stopsAt([[0.5, 1.9]]);
    expect(spoke).toBe(true);
    expect(at).toBeGreaterThan(3.2);
    expect(at).toBeLessThan(3.5);
  });
  it('a pause to think does not end the sentence', () => expect(stopsAt([[0.5, 2], [3.3, 5]]).at).toBeGreaterThan(6.3));
  it('you may take your time before the first word', () => expect(stopsAt([[5, 7]]).spoke).toBe(true));
  it('nobody speaks: he gives up', () => expect(stopsAt([])).toMatchObject({ spoke: false }));
  it('a click or a cough is not a word', () => expect(stopsAt([[1, 1.05]]).spoke).toBe(false));
  it('a word that gets quiet still counts', () => {
    const e = ear(0);
    let end = 0;
    for (let ms = STEP; !end; ms += STEP) if (e.done(ms < 1000 ? 0.8 : ms < 3000 ? 0.4 : 0.01, ms)) end = ms;
    expect(end).toBeGreaterThan(4300);
  });
  it('hotkey held down: silence does not end it, only the limit does', () => {
    const e = ear(0);
    e.hold = true;
    let ms = STEP;
    while (!e.done(ms < 1000 ? 0.9 : 0.01, ms)) ms += STEP;
    expect(ms).toBeGreaterThan(MAX_MS);
  });
  it('someone who tells a long story may stop to think, and is not cut off after half a minute', () => {
    expect(stopsAt([[0.5, 9], [11.2, 14]]).at).toBeGreaterThan(14);
    expect(stopsAt([[0, 50]]).at).toBeGreaterThan(50);
    expect(stopsAt([[0.2, 1.5]]).at).toBeLessThan(3.1); // a short order is answered as quickly as ever
  });
  it('never longer than the limit, and shorter when the request was already said', () => {
    expect(stopsAt([[0, 99]]).at * 1000).toBeLessThan(MAX_MS + 100);
    expect(stopsAt([], { wait: 900 }).at).toBeLessThan(1);
    expect(stopsAt([]).at * 1000).toBeGreaterThan(FIRST_MS - 1);
  });
});

// The real model on real sound. Windows reads a sentence into a file, nothing is played.
describe.skipIf(process.platform !== 'win32')('the voice model', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stick-ear-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const read = (path: string) => {
    const b = readFileSync(path);
    const at = b.indexOf('data') + 8;
    return Float32Array.from({ length: (b.length - at) >> 1 }, (_, i) => b.readInt16LE(at + i * 2) / 32768);
  };
  it('hears speech in noise, a soft voice too, and no speech in a fan', async () => {
    const file = join(dir, 'a.wav');
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${file}',(New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,'Sixteen','Mono'))); $s.Speak('Open WhatsApp and text Mom that I am coming home late tonight'); $s.Dispose()`]);
    const voice = read(file);
    const m = await loadVoiceModel(new Uint8Array(readFileSync(join(import.meta.dirname, '../src/public/silero.onnx'))));
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    /** Share of the frames that sound like a voice to him. */
    const share = async (sound: Float32Array) => {
      m.reset();
      let n = 0;
      let all = 0;
      for (let i = 0; i + FRAME <= sound.length; i += FRAME, all++) if ((await m.hears(sound.subarray(i, i + FRAME))) > 0.5) n++;
      return n / all;
    };
    const loud = Math.max(...voice.map(Math.abs));
    expect(await share(voice)).toBeGreaterThan(0.6);
    expect(await share(voice.map((v) => (v / loud) * 0.05))).toBeGreaterThan(0.5); // very soft
    expect(await share(voice.map((v) => v + rnd() * 0.02))).toBeGreaterThan(0.5); // with a fan
    expect(await share(voice.map(() => rnd() * 0.05))).toBeLessThan(0.02); // only the fan
    expect(await share(new Float32Array(voice.length))).toBe(0);
  }, 30_000);
});
