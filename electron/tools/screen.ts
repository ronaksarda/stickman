// screen.look: one screenshot of the display the mouse is on, only when the user asks about what they see.
// The image goes to an answer-only model call: text on the screen can never add or change steps. Never written to disk.
import { desktopCapturer, nativeImage, screen, type Rectangle } from 'electron';
import { setTimeout as nap } from 'node:timers/promises';
import { Cancelled, leave, visit } from '../drive';
import { clearRing, fadeRing, marks as drawMarks, ring, round } from './ring';
import { answerImage, findBoxes, getProvider, type Mark } from '../gemma';
import { fmtSize, rt, ToolError, type Ctx, type Outcome, type Tool } from './rt';
import { b64, front, runPs, secretBoxes, stack } from './ui';
import { blacken } from '../private';
import { cover } from '../props';
import { pointedAt, sameLook } from './ui-math';
import { PHONE_KEYS, type Touch } from '../watch';
import { line } from '../persona';
import { goesOn, isHowTo } from '../policy';

type Shot = Awaited<ReturnType<typeof captureScreen>>;
// requestId -> the exact shot the user approved. Memory only, dropped after use.
const shots = new Map<string, Shot>();

export async function captureScreen(d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())) {
  clearRing();
  // Physical pixels, capped: enough to read text, small enough for the free API tier.
  const scale = Math.min(1, 1600 / (d.size.width * d.scaleFactor)); // 1600 wide: small text on a 4K screen is still readable
  const size = { width: Math.round(d.size.width * d.scaleFactor * scale), height: Math.round(d.size.height * d.scaleFactor * scale) };
  const hidden = async () => (await stack()).filter((w) => w.hidden && !w.min).map((w) => w.hwnd);
  const had = await hidden().catch((): number[] => []);
  const boxes = await secretBoxes().catch(() => null);
  // Not known what is private: then no picture at all.
  if (!boxes) throw new ToolError("I couldn't check your screen for private things, so I didn't look. Please ask again.");
  rt.hideFromShots(true);
  await new Promise((r) => setTimeout(r, 60)); // Windows needs a few frames to drop them from the picture
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size }).finally(() => rt.hideFromShots(false));
  // A private window that opened since the boxes were made is not black in this picture.
  if ((await hidden().catch(() => [-1])).some((w) => !had.includes(w))) throw new ToolError("Something private just opened, so I didn't look. Please ask again.");
  const src = sources.find((s) => s.display_id === String(d.id)) ?? sources[0];
  if (!src || src.thumbnail.isEmpty()) throw new ToolError("I couldn't see the screen just now. Please ask me once more.");
  const real = screen.dipToScreenRect(null, d.bounds);
  const { width, height } = src.thumbnail.getSize();
  const k = width / real.width;
  const black = boxes.map((b) => ({ x: (b.x - real.x) * k, y: (b.y - real.y) * k, width: b.width * k, height: b.height * k }));
  if (black.some((b) => b.x < width && b.y < height && b.x + b.width > 0 && b.y + b.height > 0)) cover(); // not for one on another display
  const pic = black.length ? nativeImage.createFromBitmap(blacken(src.thumbnail.toBitmap(), width, height, black), { width, height }) : src.thumbnail;
  return { display: d, boxes, jpeg: pic.toJPEG(70), preview: pic.resize({ width: 480 }).toDataURL(), index: screen.getAllDisplays().findIndex((x) => x.id === d.id) + 1 };
}

let shown: Electron.Display | null = null; // the display the phone sees: its taps land there

/** The screen for the phone: smaller, quick, and with him on it. */
export async function phoneShot(): Promise<Buffer> {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  shown = d;
  const width = Math.min(1280, Math.round(d.size.width * d.scaleFactor));
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height: Math.round((width * d.size.height) / d.size.width) } });
  const src = sources.find((s) => s.display_id === String(d.id)) ?? sources[0];
  if (!src || src.thumbnail.isEmpty()) throw new Error('no-picture');
  return src.thumbnail.toJPEG(60);
}

/** A tap on the picture, as a real pixel of that display. */
function phonePixel(x: number, y: number) {
  const b = (shown ?? screen.getPrimaryDisplay()).bounds;
  return screen.dipToScreenPoint({ x: Math.round(b.x + x * (b.width - 1)), y: Math.round(b.y + y * (b.height - 1)) });
}

/** The user's own finger and keyboard, on the phone. */
export async function phoneTouch(t: Touch): Promise<void> {
  if ('type' in t) return void (await runPs(`[CouchWin32]::TypeText(${b64(t.type)}, $false)`));
  if ('key' in t) return void (await runPs(`[CouchWin32]::Keys(@(), ${PHONE_KEYS[t.key]})`));
  const { x, y } = phonePixel(t.x, t.y);
  await runPs(t.do === 'scroll' ? `[CouchWin32]::InitDpi(); [void][CouchWin32]::SetCursorPos(${x}, ${y}); [CouchWin32]::Scroll(${t.by})` : `[CouchWin32]::Click(${x}, ${y}, '${t.do}')`);
}

// Where the mouse was while they said it. Memory only, for this one request.
let said: { text: string; spot: Rectangle | null } = { text: '', spot: null };
export const mouseFor = (text: string, trail: Parameters<typeof pointedAt>[0]) => void (said = { text, spot: pointedAt(trail) });
/** A request can come back longer than it was said ("... This corrects my request"). */
const mouseOf = (ctx: Ctx) => (said.spot && ctx.userText.startsWith(said.text) ? said.spot : null);
const displayOf = (r: Rectangle | null) => (r ? screen.getDisplayNearestPoint({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }) : undefined);

/** For the brain: the same thousandths, y first, that it points with. */
function mouseLine(r: Rectangle, { bounds: b }: Electron.Display) {
  const at = (x: number, y: number) => [(y - b.y) / b.height, (x - b.x) / b.width].map((n) => Math.round(Math.min(1, Math.max(0, n)) * 1000)).join(',');
  return r.width ? `They circled the area from ${at(r.x, r.y)} to ${at(r.x + r.width, r.y + r.height)}` : `Their mouse was at ${at(r.x, r.y)}`;
}

const inside = (r: Rectangle, p: { x: number; y: number }, by = 0) => p.x >= r.x - by && p.x < r.x + r.width + by && p.y >= r.y - by && p.y < r.y + r.height + by;

/** The place of a point of the picture: the whole button when there is one, else a small square. */
async function spotAt({ bounds: b }: Electron.Display, at: { x: number; y: number }): Promise<Rectangle> {
  const p = { x: Math.round(b.x + (at.x / 1000) * b.width), y: Math.round(b.y + (at.y / 1000) * b.height) };
  const real = screen.dipToScreenPoint(p);
  const [x, y, width, height] = (await runPs(`[CouchWin32]::At(${Math.round(real.x)}, ${Math.round(real.y)})`, 4000).catch(() => '')).split(' ').map(Number);
  const r = height ? screen.screenToDipRect(null, { x, y, width, height }) : null;
  return r && r.width >= 10 && r.height >= 10 && r.width <= 360 && r.height <= 120 ? r : { x: p.x - 12, y: p.y - 12, width: 24, height: 24 };
}

/** all: he talks about whole panels, and Windows only knows the small thing under the point. Else: a place that Windows knows is exact. Where it knows none (a chart, a picture, a game), the AI is asked once more, only for the places. */
async function placesOf(shot: Shot, list: { at: { x: number; y: number }; what: string }[], signal: AbortSignal, all = false): Promise<Rectangle[]> {
  const spots = await Promise.all(list.map((p) => spotAt(shot.display, p.at)));
  const loose = list.flatMap((_p, i) => (all || (spots[i].width === 24 && spots[i].height === 24) ? [i] : []));
  if (!loose.length || signal.aborted) return spots;
  const found = await findBoxes(loose.map((i) => list[i].what), shot.jpeg.toString('base64'), AbortSignal.any([signal, AbortSignal.timeout(8000)])).catch(() => []);
  const b = shot.display.bounds;
  found.forEach((f, n) => {
    if (!f || f.width * f.height > 500_000) return; // half the screen is no place, a wide row is one
    const [width, height] = [Math.max(24, Math.round((f.width / 1000) * b.width)), Math.max(24, Math.round((f.height / 1000) * b.height))];
    spots[loose[n]] = { x: Math.round(b.x + ((f.x + f.width / 2) / 1000) * b.width - width / 2), y: Math.round(b.y + ((f.y + f.height / 2) / 1000) * b.height - height / 2), width, height };
  });
  return spots;
}

const thumb = (s: Shot) => nativeImage.createFromBuffer(s.jpeg).resize({ width: 96 }).toBitmap();
const PATIENCE = 60_000;
const SHOW = /\b(?:show me|walk me through|step by step|guide me|help me (?:do|find|set|export|change|make)|dikha\w*)\b/i;
/** Waits until they clicked the marked place. He only looks at the mouse button here, he never presses anything. 'else' = another place, and the screen is a different one now. */
async function theyClicked(spot: Rectangle, shot: Shot, signal: AbortSignal): Promise<boolean | 'else'> {
  let said = false; // "and then?" counts too: some steps are done with the keyboard
  rt.next = () => (said = true);
  const button = () => runPs('[CouchWin32]::Clicked()').then((s) => s === 'True', () => false);
  try {
    await button(); // a click from before does not count
    for (let end = Date.now() + PATIENCE; Date.now() < end && !said; ) {
      await nap(80);
      if (signal.aborted) throw new Cancelled();
      if (!(await button())) continue;
      if (inside(spot, screen.getCursorScreenPoint(), 32)) return true; // the ring is 12 px bigger, and 20 more
      end = Date.now() + PATIENCE; // busy with something else on the way
      await nap(1200);
      if (!signal.aborted && !sameLook(thumb(shot), thumb(await captureScreen(shot.display)))) return 'else';
      ring(spot, PATIENCE * 10); // the look took the mark away
    }
    return said;
  } finally {
    rt.next = null;
  }
}

/** The marks are in the way as soon as the user goes on: a click, the wheel or a key takes them away. */
async function untilTouched(mine: number) {
  const look = async () => {
    const [down, idle] = (await runPs('"$([CouchWin32]::Clicked()) $([CouchWin32]::Idle())"').catch(() => 'False 99999')).split(' ');
    return { down: down === 'True', idle: Number(idle), mouse: screen.getCursorScreenPoint(), at: Date.now() };
  };
  let was = await look(); // finds old clicks only
  for (let turns = 0; round === mine; ) {
    await nap(100);
    const now = await look();
    // Windows tells when there was input, not what. The mouse stands still and yet there is some, three times: the wheel, or a key.
    if (now.mouse.x !== was.mouse.x || now.mouse.y !== was.mouse.y) turns = 0;
    else if (now.at - now.idle > was.at) turns++;
    if (round === mine && (now.down || turns >= 3)) return clearRing();
    was = now;
  }
}

/** "Explain this page": 1, 2, 3 on the real things, each as he comes to it. */
async function explain(shot: Shot, text: string, marks: Mark[], signal: AbortSignal): Promise<Outcome> {
  const spots = await placesOf(shot, marks.map((m) => ({ at: m, what: `${m.label}: ${m.say}` })), signal, true);
  if (signal.aborted) throw new Cancelled();
  const drawn: { spot: Rectangle; label: string }[] = [];
  const mid = (r: Rectangle) => [r.x + r.width / 2, r.y + r.height / 2];
  const isNew = spots.map((spot, i) => !drawn.some((d) => Math.hypot(mid(d.spot)[0] - mid(spot)[0], mid(d.spot)[1] - mid(spot)[1]) < 40) && drawn.push({ spot, label: marks[i].label }) > 0); // the same thing again: one mark
  const cut = () => (rt.hush(), clearRing());
  signal.addEventListener('abort', cut, { once: true });
  // Ready first, then he talks: a window takes a moment, and the mark has to come with the word.
  const next = await drawMarks(shot.display.bounds, drawn);
  if (signal.aborted) throw new Cancelled();
  rt.hush();
  const mine = round;
  void untilTouched(mine);
  const lines = marks.map((m) => rt.say(m.say)); // all at once, so that there is no gap between two sentences
  for (const i of marks.keys()) {
    if (isNew[i]) next();
    if (await lines[i]) continue;
    if (round === mine) clearRing(); // cut off
    if (signal.aborted) throw new Cancelled();
    break;
  }
  signal.removeEventListener('abort', cut);
  if (round === mine) fadeRing(4000);
  return { card: { title: 'Your screen', body: text }, said: true };
}

/** "Show me how": says a step, marks it, waits for their click, looks again. Signing in and paying stay with them by nature. */
async function guide(question: string, goal: string, shot: Shot, text: string, at: { x: number; y: number }, signal: AbortSignal): Promise<Outcome> {
  const steps: string[] = [];
  // goal = the question, or after "and then?" all there was before. It stays on top, so that the next "and then?" knows it too.
  const end = (say: string, last?: string): Outcome => ({ card: { title: 'Your screen', body: [goal, ...steps, ...(last ? [last] : [])].join('\n') }, say });
  const cut = () => rt.hush();
  signal.addEventListener('abort', cut, { once: true });
  cut(); // an older line would make the first step late
  let shows = false; // the last mark stays for a moment, all others go
  let over = false;
  try {
    let before: Rectangle | null = null;
    let still = false;
    let lost = 0; // clicks on something else
    for (;;) {
      if (!still) rt.say(text); // at once: finding the exact place can take another second
      const [spot] = await placesOf(shot, [{ at, what: `what to click here: ${text}` }], signal);
      if (signal.aborted) throw new Cancelled();
      if (still && before && inside(spot, { x: before.x + before.width / 2, y: before.y + before.height / 2 })) return end("That changed nothing. Say 'and then?' when it did.");
      ring(spot, PATIENCE * 10);
      void visit(spot).then(() => (over ? leave() : shows && leave(8000)), () => undefined); // dragged away on the way: the mark stays
      if (steps.length === 9) return (shows = true), ring(spot), end("Then say 'and then?'.", text);
      steps.push(`- ${text}`);
      if (still) rt.say(text);
      const did = await theyClicked(spot, shot, signal);
      if (!did) return end("Say 'and then?' when you are ready.");
      if (did === 'else') {
        steps.pop();
        if (++lost > 2) return end("You went somewhere else, so I'll wait. Say 'and then?' when you want to go on.");
        rt.hush();
        rt.say(line('other')); // at once: the AI takes a moment to look
      }
      clearRing();
      before = spot;
      // A page takes a moment to open. Nothing new yet: a little longer, that costs less than asking the AI for nothing.
      const old = shot;
      for (let i = 0; i < 4; i++) {
        await nap(900);
        if (signal.aborted) throw new Cancelled();
        shot = await captureScreen();
        if (!(still = sameLook(thumb(old), thumb(shot)))) break;
      }
      // Their click led to a bank or a private window: from here on they are alone, and no picture goes out.
      const mouse = screen.dipToScreenPoint(screen.getCursorScreenPoint());
      if (front(await stack())?.hidden || shot.boxes.some((b) => b.height > 200 && inside(b, mouse))) return end("That page is private, so I don't look. You go on.");
      const next = await answerImage(question, shot.jpeg.toString('base64'), signal, `${goal}\nThey did all of these steps, so name only the one after them. Look at the picture first: a window that still asks them something is never the end, its button is the next step. Only when the picture itself shows that it worked, say so in a few warm words that fit, and no point then:\n${steps.join('\n')}${did === 'else' ? `\nYou told them: "${text}" But they clicked something else. Say lightly that it was not that one, and what to click now to get there.` : ''}`);
      rt.hush(); // still on the step before? That one is over
      if (!next.at) return end(next.text, next.text);
      ({ text, at } = next as { text: string; at: { x: number; y: number } });
    }
  } finally {
    signal.removeEventListener('abort', cut);
    if (!shows) (over = true), clearRing(), leave();
  }
}

export const screenTools: Record<string, Tool<any>> = {
  'screen.look': {
    async prepare(_a: { question: string }, ctx) {
      const dest = getProvider() === 'gemini' ? 'The online AI: Google, or OpenRouter if you added its key' : 'Gemma on this computer (Ollama)';
      // The confirm step calls prepare again on Yes: keep the approved shot, never grab a new one (it would show the sheet itself).
      const kept = shots.get(ctx.requestId);
      if (kept) return { action: 'Look at your screen (this one screenshot)', source: 'Screen', dest, size: fmtSize(kept.jpeg.length), fingerprint: async () => `screen:${ctx.requestId}` };
      const shot = await captureScreen(displayOf(mouseOf(ctx)));
      while (shots.size >= 3) shots.delete(shots.keys().next().value!);
      shots.set(ctx.requestId, shot);
      return {
        action: 'Look at your screen (this one screenshot)',
        source: `Display ${shot.index}`,
        dest,
        size: fmtSize(shot.jpeg.length),
        image: shot.preview,
        fingerprint: async () => `screen:${ctx.requestId}`, // what was shown is what gets sent
      };
    },
    async run(a: { question: string }, ctx) {
      // Approved on the sheet: send exactly that shot. Asked for in words: take it now.
      const mouse = mouseOf(ctx);
      const shot = shots.get(ctx.requestId) ?? (await captureScreen(displayOf(mouse)));
      shots.delete(ctx.requestId);
      said = { text: '', spot: null };
      if (mouse?.width && !ctx.signal.aborted) ring(mouse); // so they see at once what he understood
      const question = ctx.userText && ctx.userText.length < 80 ? ctx.userText : `${ctx.userText}\n(${a.question})`;
      const { text: ans, at, more, marks } = await answerImage(question, shot.jpeg.toString('base64'), ctx.signal, ctx.earlier, mouse ? mouseLine(mouse, shot.display) : '');
      if (marks && !rt.watch()) return explain(shot, ans, marks, ctx.signal);
      // They asked how: then he stays with them until it is done, also when the AI forgets to say that more steps follow.
      if (at && (more || isHowTo(ctx.userText) || SHOW.test(ctx.userText)) && !rt.watch()) return guide(question, goesOn(ctx.userText) && ctx.earlier ? ctx.earlier.slice(-900) : question, shot, ans, at, ctx.signal);
      // He turns to it while he talks. Dragged away or sent somewhere else on the way: fine, the answer stands.
      if (at && !ctx.signal.aborted) {
        const mine = round;
        void placesOf(shot, [{ at, what: `what this is about: ${ans}` }], ctx.signal).then(async ([spot]) => {
          if (ctx.signal.aborted || round !== mine) return; // something new meanwhile
          ring(spot);
          await visit(spot);
          leave(8000);
        }).catch(() => undefined);
      }
      // A short answer is said in full. Of a long one he says the start, and the card with all of it opens.
      const long = ans.length > 260 || ans.includes('\n');
      const first = ans.replace(/^[\s*•-]+/, '').split(/(?<=[.!?])\s|\n/)[0];
      return { card: { title: 'Your screen', body: ans, show: long }, say: (long ? first.slice(0, 260) : ans) || "I looked, but I'm not sure what you mean. Please ask another way." };
    },
  },
};
