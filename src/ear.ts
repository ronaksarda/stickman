// When did the user stop talking? A small AI model called Silero listens for speech. It was trained on thousands of voices, so a
// fan, a keyboard or a quiet last word do not fool it like plain loudness did. It runs on this PC and sends nothing.
//
// Two parts: loadVoiceModel answers "how sure is this a voice, 0 to 1?" for every 32 thousandths of a second of sound.
// ear() turns those numbers into one decision: go on listening, or stop. Tests: test/ear.test.ts.
import * as ort from 'onnxruntime-web/wasm';

export const RATE = 16_000; // sound samples per second, what the model wants
export const FRAME = 512; // samples per look: 32 ms

// Try it: change 1400 to 2500, start him, and he gives you more time to think.
export const END_MS = 1400; // this long without speech = done
export const LONG_END_MS = 2600; // someone who tells a longer story stops to think in between: up to this long
export const FIRST_MS = 7000; // this long without a first word = nothing is coming
export const MAX_MS = 120_000; // half a minute cut people off in the middle of a sentence
export const BEFORE_MS = 800; // sound kept from before the first word, so its start is never lost

const REAL_MS = 96; // three looks in a row: a click or a cough is shorter

/** wait: how long he waits for a first word. main changes it when the request was already in the breath after "hey stick". */
export function ear(startMs: number, wait = FIRST_MS) {
  let since = 0; // when this piece of speech began, 0 = no speech now
  let last = startMs;
  let talked = 0; // ms of speech so far
  return {
    wait,
    spoke: false,
    /** The hotkey is held down: silence does not end it. */
    hold: false,
    /** p = how sure the model is that this is a voice. True = stop listening. */
    done(p: number, now: number): boolean {
      // It takes more to start than to go on: the end of a word is quieter than its beginning.
      if (p > (since ? 0.35 : 0.5)) {
        since ||= now;
        if (now - since >= REAL_MS - FRAME / 16) this.spoke = true;
        if (this.spoke) (last = now), (talked += FRAME / (RATE / 1000));
      } else since = 0;
      return (!this.hold && now - last > (this.spoke ? Math.min(LONG_END_MS, END_MS + Math.max(0, talked - 1500) / 2) : this.wait)) || now - startMs > MAX_MS;
    },
  };
}

export type VoiceModel = { hears(frame: Float32Array): Promise<number>; reset(): void };

/** model: the file, or where it is. wasm: where the program that runs the model is, only needed in a page. */
export async function loadVoiceModel(model: string | Uint8Array, wasm?: string): Promise<VoiceModel> {
  ort.env.wasm.numThreads = 1; // one is plenty, and more would need a special kind of page
  if (wasm) ort.env.wasm.wasmPaths = { wasm };
  const session = await ort.InferenceSession.create(model as string);
  const rate = new ort.Tensor('int64', BigInt64Array.from([BigInt(RATE)]), []);
  const fresh = () => new ort.Tensor('float32', new Float32Array(2 * 128), [2, 1, 128]);
  let state: ort.Tensor = fresh(); // what the model remembers from the sound before
  let input = new Float32Array(64 + FRAME); // it also wants the last 64 samples of the frame before
  return {
    async hears(frame) {
      input.copyWithin(0, FRAME);
      input.set(frame, 64);
      const out = await session.run({ input: new ort.Tensor('float32', input.slice(), [1, input.length]), state, sr: rate });
      state = out.stateN;
      return (out.output.data as Float32Array)[0];
    },
    reset() {
      state = fresh();
      input = new Float32Array(64 + FRAME);
    },
  };
}
