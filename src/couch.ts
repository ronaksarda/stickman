// The page of the stickman window. It draws him, plays his voice, records yours, and notices clicks and dragging.
// It decides nothing. It tells the main process what happened with api.send(...) and does what comes back in api.on(...).
//
// Good places to start: the last block (what main can tell him to do), then startListening (your voice), then play (his voice).

import type { CouchApi, CouchEvent, GuyState, Prop } from '../electron/preload';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { BEFORE_MS, ear, FIRST_MS, FRAME, loadVoiceModel, RATE, type VoiceModel } from './ear';
import { draw, nod, onHim, step } from './stick';

const api = (window as unknown as { couch: CouchApi }).couch;
// Short for "give me the element with this id". The <T ...> part only tells TypeScript which kind of element it is.
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------- the stickman (src/stick.ts) on a canvas the size of the window ----------

const canvas = $<HTMLCanvasElement>('sprite');
const ctx = canvas.getContext('2d')!;

let state: GuyState = 'idle';
let motion = { vel: 0, facing: -1 as 1 | -1 };
let point: { x: number; y: number } | null = null;
let prop: Prop | null = null;
let reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let talkOpen = false; // the chat is open and shows his lines, so no small balloon
let peeking = false; // a question or a list is open next to him
let mouth = 0; // 0..1, from audio amplitude

// Asleep 3 fps, idle 8 fps, 60 fps while anything moves. Slow states use a plain timer, not
// requestAnimationFrame: rAF wakes the process 60 times a second even when it then skips the frame.
const FAST: GuyState[] = ['departing', 'driving', 'arriving', 'working', 'returning', 'parking', 'talking', 'listening', 'thinking', 'held', 'falling', 'crawling'];
let last = performance.now();
let wake = 0;
let frame = 0;
let audioLevel: (() => number) | null = null; // declared before first loop() call (TDZ)
// With nothing to do he shrinks to a small figure in the corner. Your mouse near him, your voice or his own line make him big again.
const REST = 0.45;
const FEET = { x: 120, y: 206 };
let size = 1;
let awakeAt = last;
let near = false;
const bubble = $<HTMLDivElement>('bubble');
/** Is this point of the window on him, as big as he is now? */
const touches = (x: number, y: number) => onHim(FEET.x + (x - FEET.x) / size, FEET.y + (y - FEET.y) / size, state);
// Draw one picture, then plan the next one. That is all an animation is: many pictures, one after the other.
function loop() {
  clearTimeout(wake);
  cancelAnimationFrame(frame); // also called from outside, to wake him at once: never two loops
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (audioLevel) mouth = audioLevel();
  const t = now / 1000;
  const resting = (state === 'idle' || state === 'asleep') && bubble.hidden && !near && !talkOpen && !peeking && !point;
  if (!resting) awakeAt = now;
  const to = now - awakeAt > 4000 ? REST : 1;
  size = reducedMotion || Math.abs(to - size) < 0.01 ? to : size + (to - size) * Math.min(1, dt * 9);
  const tiny = size === REST; // then he stands still, too: nothing moves in the corner of your eye
  const look = { state, ...motion, mouth, point: prop === 'blind' ? null : point, prop, still: reducedMotion || tiny };
  const moving = step(look, t, dt) || size !== to;
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(canvas.clientWidth * dpr);
  const h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) (canvas.width = w), (canvas.height = h);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.setTransform(dpr * size, 0, 0, dpr * size, FEET.x * (1 - size) * dpr, FEET.y * (1 - size) * dpr);
  canvas.style.opacity = String(0.6 + 0.4 * ((size - REST) / (1 - REST)));
  draw(ctx, look, t);
  if (!reducedMotion && (moving || mouth > 0.05 || FAST.includes(state))) frame = requestAnimationFrame(loop);
  else wake = window.setTimeout(loop, tiny ? 500 : state === 'asleep' ? 333 : 125);
}
loop();

// ---------- bubble + playback ----------

const lineEl = $<HTMLDivElement>('line');
let bubbleTimer = 0;
const AWAY: GuyState[] = ['departing', 'driving', 'arriving', 'working', 'returning', 'held', 'falling', 'crawling'];
const showBubble = () => (bubble.hidden = talkOpen || peeking); // never on top of the chat, a question or a list
let player: { stop(): void } | null = null;
let audioCtx: AudioContext | null = null;

// The two small buttons under his last line. They come when he is done talking and go after ten seconds.
const chipBox = $<HTMLDivElement>('chips');
let chips: string[] = [];
let chipsAt = 0;
function setChips(list: string[]) {
  chips = list;
  chipsAt = Date.now();
  chipBox.hidden = true;
}
/** Not while he talks, not on top of the chat, a list or a question. */
function offer() {
  if (!chips.length || active || talkOpen || peeking || !lineEl.textContent) return;
  if (Date.now() - chipsAt > 75_000) return setChips([]); // a card was open all that time: too late now
  chipBox.replaceChildren(
    ...chips.map((text) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hit';
      b.textContent = text;
      b.addEventListener('click', () => (hideBubble(), api.send({ c: 'text', text })));
      return b;
    }),
  );
  chipBox.hidden = bubble.hidden = false;
  lineEl.scrollTop = 0; // the start of a long line, now that there is less room
  clearTimeout(bubbleTimer);
  bubbleTimer = window.setTimeout(hideBubble, 10_000);
}
function hideBubble() {
  bubble.hidden = true;
  setChips([]);
}

function spoken(id: number) {
  api.send({ c: 'spoken', id });
}

let typeTimer = 0;
let voiceOn = true;

/** Types the line out at a lazy pace, pausing on punctuation, mouth moving. Returns the typing time in ms. */
function typeOut(text: string): number {
  clearTimeout(typeTimer);
  if (reducedMotion) {
    lineEl.textContent = text;
    return 0;
  }
  let i = 0;
  let total = 0;
  const letters = Array.from(new Intl.Segmenter().segment(text), (s) => s.segment); // half an emoji shows as a question mark
  for (const ch of letters) total += /[.,!?]/.test(ch) ? 80 : 18;
  const step = () => {
    i++;
    lineEl.textContent = letters.slice(0, i).join('');
    lineEl.scrollTop = lineEl.scrollHeight;
    if (!audioLevel) mouth = i < letters.length ? 0.3 : 0;
    if (i < letters.length) typeTimer = window.setTimeout(step, /[.,!?]/.test(letters[i - 1]) ? 80 : 18);
  };
  step();
  return total;
}

// ---------- speech queue: every line finishes before the next one starts, nothing gets cut in half ----------

type Line = { id: number; text: string; bytes?: Uint8Array | null; pieces?: (Uint8Array | null)[] };
const queue: Line[] = [];
let active: Line | null = null;
let waitAudio = 0;

// Lines wait here in order. enqueue = a new line, gotAudio = its sound arrived, pump = start the next one, finish = this one is over.
function enqueue(id: number, text: string) {
  queue.push({ id, text });
  while (queue.length > 5) queue.shift();
  pump();
}

function gotAudio(id: number, bytes: Uint8Array | null) {
  const it = active?.id === id ? active : queue.find((q) => q.id === id);
  if (!it) return;
  it.bytes = bytes;
  if (it === active && !player) {
    clearTimeout(waitAudio);
    speakLine(it);
  }
}

/** A line that he starts to say while the rest is still on its way. */
function gotPiece(id: number, pcm: Uint8Array | null) {
  const it = active?.id === id ? active : queue.find((q) => q.id === id);
  if (!it) return;
  (it.pieces ??= []).push(pcm);
  if (it !== active) return;
  clearTimeout(waitAudio);
  if (player) feed?.();
  else playPieces(it);
}

function pump() {
  if (active || !queue.length) return;
  const it = (active = queue.shift()!);
  $('said').textContent = it.text; // screen readers get the whole line once, not every letter
  clearTimeout(bubbleTimer);
  chipBox.hidden = true;
  showBubble();
  const typing = typeOut(it.text);
  if (it.pieces) return playPieces(it);
  if (it.bytes !== undefined) return speakLine(it);
  // Voice on: wait for the audio stream or finish after reading time
  const read = typing + Math.max(2000, it.text.length * 55);
  // main always answers, with null when there is no sound. On a Wi-Fi that swallows everything that takes too long.
  waitAudio = window.setTimeout(() => finish(it), voiceOn ? 12_000 : read);
}

function finish(it: Line) {
  if (active !== it) return;
  clearTimeout(waitAudio);
  active = null;
  spoken(it.id);
  if (queue.length) return pump();
  clearTimeout(bubbleTimer); // your words may have set one: it would hide his next line
  bubbleTimer = window.setTimeout(() => (bubble.hidden = true), 1500); // time to finish reading
  offer();
}

// Silence, now. Also throws away the lines that were still waiting. Called when you click him, press the hotkey or call him.
function stopAudio() {
  queue.length = 0;
  setChips([]);
  player?.stop();
  player = null;
  audioLevel = null;
  clearTimeout(typeTimer); // it would open his mouth again
  mouth = 0;
  if (active) (lineEl.textContent = active.text), finish(active);
}

/** No voice this time (no key, no credit, offline): the words stay up long enough to read. The robot voice of Windows is worse than none. */
const speakLine = (it: Line) => (it.bytes ? play(it) : void (waitAudio = window.setTimeout(() => finish(it), 1500 + it.text.length * 55)));

/** Opens his mouth as wide as the sound is loud. off() closes it again. */
function mouthOn() {
  audioCtx ??= new AudioContext({ latencyHint: 0.2 }); // 170 ms of sound in reserve, not 10: a busy PC tore his voice apart
  if (audioCtx.state !== 'running') void audioCtx.resume(); // the PC slept, or the headphones changed
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 512;
  analyser.connect(audioCtx.destination);
  const buf = new Float32Array(analyser.fftSize);
  audioLevel = () => {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    return Math.min(1, Math.sqrt(sum / buf.length) * 6);
  };
  return { ctx: audioCtx, analyser, off: () => (analyser.disconnect(), (audioLevel = null), (mouth = 0)) };
}

/** Plays one line that is there as a whole. */
function play(it: Line) {
  const { ctx, analyser, off } = mouthOn();
  const el = new Audio(URL.createObjectURL(new Blob([it.bytes as Uint8Array<ArrayBuffer>])));
  const src = ctx.createMediaElementSource(el);
  src.connect(analyser);
  const me = {
    stop() {
      player = null;
      el.pause();
      URL.revokeObjectURL(el.src);
      src.disconnect(); // he talks all day: free each line's audio nodes
      off();
    },
  };
  player = me;
  const end = () => player === me && (me.stop(), finish(it));
  el.addEventListener('ended', end);
  el.addEventListener('error', end);
  el.addEventListener('pause', end); // paused from outside: move on instead of hanging the line queue
  void el.play().catch(end);
}

let feed: (() => void) | null = null;
const RESERVE = 0.35; // seconds of sound in hand: the pieces come hardly faster than he talks
/** Plays the pieces one behind the other, each at the moment where the last one ends. */
function playPieces(it: Line) {
  const { ctx, analyser, off } = mouthOn();
  const on = new Set<AudioBufferSourceNode>();
  let at = 0;
  let next = 0;
  const me = {
    stop() {
      player = feed = null;
      clearTimeout(waitAudio);
      for (const s of on) s.onended = null, s.stop(), s.disconnect();
      off();
    },
  };
  player = me;
  const end = () => player === me && (me.stop(), finish(it));
  feed = () => {
    clearTimeout(waitAudio);
    waitAudio = window.setTimeout(end, 15_000 + Math.max(0, at - ctx.currentTime) * 1000); // the rest never came
    for (; next < it.pieces!.length; next++) {
      const pcm = it.pieces![next];
      if (!pcm) {
        if (!on.size) end();
        continue;
      }
      const whole = new Int16Array(pcm.slice(0, pcm.length & ~1).buffer);
      if (!whole.length) continue;
      const buf = ctx.createBuffer(1, whole.length, 24_000);
      buf.copyToChannel(Float32Array.from(whole, (v) => v / 32768), 0);
      const s = new AudioBufferSourceNode(ctx, { buffer: buf });
      s.connect(analyser);
      s.onended = () => {
        on.delete(s);
        s.disconnect();
        if (!on.size && it.pieces!.at(-1) === null) end();
      };
      on.add(s);
      if (at < ctx.currentTime + 0.02) at = ctx.currentTime + RESERVE; // first piece, or it really ran dry. Topping it up earlier tore small holes into every second line
      s.start(at);
      at += buf.duration;
    }
  };
  feed();
}

// ---------- your voice: the microphone, and src/ear.ts that knows when you are done ----------

let model: Promise<VoiceModel | null> | null = null;
/** Loaded once and kept: the first word must not wait for it. null = it did not load: then a second click ends the recording, or the limit of two minutes. */
const voiceModel = () =>
  (model ??= loadVoiceModel(new URL('silero.onnx', location.href).href, wasmUrl).catch((e: Error) => (console.error('[couch] voice model:', e.name), null)));

setTimeout(() => (void voiceModel(), void micContext().catch(() => undefined)), 1500); // in a quiet moment after the start

type Rec = { id: number; ear: ReturnType<typeof ear>; stop(): void };
let rec: Rec | null = null;
let wanted = 0; // the recording main asked for last; 0 = none
let holding = false; // the hotkey is held down
let patience: number | undefined; // for the first word; main may change it while the microphone is still opening

/** Sound as whole numbers of 16 bits, the form the speech service wants. */
function pcm(frames: Float32Array[]): Uint8Array {
  const out = new Int16Array(frames.length * FRAME);
  frames.forEach((f, i) => f.forEach((v, k) => (out[i * FRAME + k] = Math.max(-1, Math.min(1, v)) * 32767)));
  return new Uint8Array(out.buffer);
}

// getUserMedia asks Windows for the microphone. mic.js cuts the sound into frames. Each frame goes to the model, and after your first
// word also to main, four at a time, so your words can show up while you are still talking.
let micCtx: Promise<AudioContext> | null = null;
/** Made once and kept: building it at every press cost the first words. It hears nothing until a microphone is connected. */
const micContext = () =>
  (micCtx ??= (async () => {
    const c = new AudioContext({ sampleRate: RATE });
    await c.audioWorklet.addModule('./mic.js');
    return c;
  })().catch((e) => ((micCtx = null), Promise.reject(e))));

async function startListening(id: number, wait?: number, hold = false) {
  patience = wait;
  holding = hold;
  if (rec?.id === id) return void ((rec.ear.wait = wait ?? FIRST_MS), (rec.ear.hold = hold));
  if (wanted === id) return; // the microphone is opening already
  rec?.stop();
  wanted = id;
  let stream: MediaStream | null = null;
  let src: MediaStreamAudioSourceNode | null = null;
  const close = () => {
    stream?.getTracks().forEach((t) => t.stop());
    src?.disconnect();
    if (node) (node.port.onmessage = null), node.port.postMessage('end');
    if (!rec || rec.id === id) void micCtx?.then((c) => c.suspend()); // costs nothing while nobody talks
  };
  let node: AudioWorkletNode | null = null;
  let actx: AudioContext;
  try {
    actx = await micContext();
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    await actx.resume();
    node = new AudioWorkletNode(actx, 'mic', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
  } catch {
    close();
    if (wanted === id) (wanted = 0), api.send({ c: 'micError' }); // blocked or no mic: main opens the text box
    else api.send({ c: 'heard', id, some: false });
    return;
  }
  if (wanted !== id) return close(), api.send({ c: 'heard', id, some: false }); // "stop" arrived while the microphone was still opening
  const heard = ear(0, patience);
  heard.hold = holding;
  const all: Float32Array[] = []; // waiting for the model
  let held: Float32Array[] = []; // waiting to be sent
  let over = false;
  let time = 0;
  const flush = () => {
    if (held.length) api.send({ c: 'sound', id, pcm: pcm(held) });
    held = [];
  };
  const stop = (byHand = true) => {
    if (over) return;
    over = true;
    close();
    if (rec?.id === id) rec = null;
    if (byHand) held.push(...all);
    const some = heard.spoke || (byHand && held.length > 0); // pressed stop: a very soft voice may have gone unnoticed, so send it all
    if (some) flush();
    api.send({ c: 'heard', id, some });
  };
  rec = { id, ear: heard, stop };
  let m: VoiceModel | null | undefined;
  let busy = false;
  node.port.onmessage = async (e: MessageEvent<Float32Array>) => {
    if (over) return;
    if (!busy && m === undefined) api.send({ c: 'hearing', id }); // sound arrives: now it is true that he listens
    all.push(e.data);
    if (busy) return; // one frame after the other, in order
    busy = true;
    if (m === undefined) (m = await voiceModel()), m?.reset();
    while (all.length && !over) {
      const frame = all[0];
      const p: number = m ? await m.hears(frame).catch(() => ((m = null), 1)) : 1;
      if (over) break;
      all.shift();
      held.push(frame);
      time += FRAME / (RATE / 1000); // the clock of the sound, not of a busy PC
      const before = heard.spoke;
      const end = heard.done(p, time);
      if (!before && heard.spoke) held = held.slice(-Math.ceil(BEFORE_MS / 32) - 3); // the silence before that stays here
      if (heard.spoke && held.length >= 4) flush();
      if (end) stop(false);
    }
    busy = false;
  };
  src = actx.createMediaStreamSource(stream);
  src.connect(node);
  // Unplugged in the middle: what was said until then still counts.
  stream.getTracks()[0].onended = () => stop();
}

function stopListening() {
  wanted = 0;
  const r = rec; // the last word is still on its way through the microphone when the key comes up
  if (r) setTimeout(() => r.stop(), 250);
}

const talkBtn = $<HTMLButtonElement>('collapse');
talkBtn.addEventListener('click', () => api.send({ c: 'toggleTalk' }));
$('halt').addEventListener('click', () => api.send({ c: 'stop' }));
$('more').addEventListener('click', () => api.send({ c: 'menu' }));

// ---------- click-through: tell main when the pointer is over something solid ----------

let hit = false;
let dragging = false;
function report(over: boolean) {
  if (over === hit) return;
  hit = over;
  api.send({ c: 'hit', over });
}

function mouseAt(x: number, y: number) {
  if (dragging) return;
  near = near ? y > 90 : y > 206 - 125 * size && Math.abs(x - FEET.x) < 40; // only when you go for him, not when you pass by
  document.body.classList.toggle('near', near); // his buttons only show then
  if (near && size === REST) loop();
  const el = x < 0 ? null : document.elementFromPoint(x, y);
  report(!!el?.closest('.hit') || (el === canvas && touches(x, y)));
}

// ---------- drag (sprite only) ----------

let down: { x: number; y: number; id: number } | null = null;
// Right-click the guy: the same menu as the tray, so Quit is always one click away.
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (touches(e.clientX, e.clientY)) api.send({ c: 'menu' });
});

// Press, move, let go. Moved more than 4 pixels? Then it is dragging. Otherwise it was a click, and a click means "listen".
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !touches(e.clientX, e.clientY)) return;
  down = { x: e.screenX, y: e.screenY, id: e.pointerId };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!down) return;
  if (!dragging && Math.hypot(e.screenX - down.x, e.screenY - down.y) > 4) {
    dragging = true;
    api.send({ c: 'drag', phase: 'start', x: down.x, y: down.y });
  }
  if (dragging) api.send({ c: 'drag', phase: 'move', x: e.screenX, y: e.screenY });
});
canvas.addEventListener('pointerup', letGo);
canvas.addEventListener('pointercancel', letGo); // Windows took the mouse away: that is letting go too
function letGo(e: PointerEvent) {
  if (!down) return;
  if (canvas.hasPointerCapture(down.id)) canvas.releasePointerCapture(down.id);
  if (dragging) api.send({ c: 'drag', phase: 'end', x: e.screenX, y: e.screenY });
  else api.send({ c: 'mic' }); // a plain click on him: talk. He stops listening when you go quiet, or on the next click. Never always-on.
  down = null;
  dragging = false;
}

// ---------- events from main ----------

api.on((ev: CouchEvent) => {
  switch (ev.t) {
    case 'state':
      state = ev.state;
      if (size === REST) loop();
      document.body.classList.toggle('away', AWAY.includes(state));
      document.body.classList.toggle('busy', !['idle', 'asleep', 'sulking'].includes(state));
      return;
    case 'motion':
      motion = { vel: ev.vel, facing: ev.facing };
      return;
    case 'point':
      point = ev.at;
      return;
    case 'prop':
      prop = ev.prop;
      return;
    case 'status':
      if (active) return; // a real line is up: do not talk over it
      clearTimeout(bubbleTimer);
      clearTimeout(typeTimer);
      setChips([]);
      showBubble();
      lineEl.textContent = ev.text;
      bubbleTimer = window.setTimeout(() => (bubble.hidden = true), 3500);
      return;
    case 'say':
      return enqueue(ev.id, ev.text);
    case 'audio':
      return gotAudio(ev.id, ev.bytes);
    case 'piece':
      return gotPiece(ev.id, ev.pcm);
    case 'stopAudio':
      return stopAudio();
    case 'listen':
      if (ev.on) void startListening(ev.id, ev.wait, ev.hold);
      else stopListening();
      return;
    case 'words':
      clearTimeout(bubbleTimer);
      clearTimeout(typeTimer);
      if (!audioLevel) mouth = 0;
      setChips([]);
      bubble.hidden = false;
      lineEl.textContent = ev.text;
      lineEl.scrollTop = lineEl.scrollHeight;
      bubbleTimer = window.setTimeout(() => (bubble.hidden = true), ev.ms ?? 6000);
      return;
    case 'chips':
      if (!ev.list.length && !chipBox.hidden) bubble.hidden = true;
      setChips(ev.list);
      return offer();
    case 'nod':
      return nod(performance.now() / 1000);
    case 'mouse':
      return mouseAt(ev.x, ev.y);
    case 'talk':
      talkOpen = ev.open;
      peeking = false; // the chat came or went, and the card with it
      document.body.classList.toggle('beside', talkOpen);
      talkBtn.setAttribute('aria-pressed', String(ev.open));
      if (ev.open) showBubble();
      return;
    case 'peek':
      peeking = ev.on;
      document.body.classList.toggle('beside', talkOpen || peeking);
      if (ev.on) showBubble();
      else offer();
      return;
    case 'dock':
      return void document.body.classList.toggle('chat-right', ev.side === 'right');
    case 'settings':
      reducedMotion = ev.reducedMotion;
      voiceOn = ev.voice && !ev.muted;
      return;
  }
});

api.send({ c: 'ready', osReducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches });
