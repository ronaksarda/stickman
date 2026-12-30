// One request from start to end. Think of a form that moves from desk to desk:
//   listen -> plan (the AI writes steps) -> check (policy.ts) -> ask you -> do it -> let you pick -> answer -> remember
// The form is "S" below: your words, the steps, what was found, what he will say. Each desk returns a copy with its part filled in.
//
// But read request() near the end first. It is where your sentence comes in, and it answers many things without the AI.
//
// steps.ts runs the desks in order and can pause for minutes while it waits for your Yes.
//
// The row: listen, stall, plan, check, then up to 4 slots of
// confirm (suspend) -> run -> pick (suspend), then respond, remember.
// Slot 4 exists only for the follow-up a pick implies ("second" opens the second file).
import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Run, type Result, type Step as Stage } from './steps';
import { z } from 'zod';
import * as drive from './drive';
import { BrainError, getProvider, plan, TAG_SIZES, ollamaTag } from './gemma';
import { asksBrief, briefMe, forgetBrief, loadBrief, note } from './brief';
import { aboutUser, profileSummary, recallGraph, recordHabit, rememberEdge } from './memory';
import { learnFrom, recall } from './learn';
import { people } from './people';
import { pushWatchEvent } from './watch';
import { captureError, requestTrace, span, type TraceRef } from './trace';
import { known } from './known';
import { isEcho, judgeTone, line, smallTalk, type LineKind, type Tone } from './persona';
import { givenByUser, hide } from './private';
import { anyCloudKey } from './lanes';
import { invented, onlyAsks } from './agent';
import { COUNTS, FRESH, THEIRS, missing, addOpen, appJob, FOR_LATER, goesOn, isHowTo, onlyLooks, savesThat, RETRY_AS_AGENT, parseQuickPower, quickSteps, catalog, createConfirm, isRef, judgeStep, parsePick, routeDim, takeConfirm, toAgent, type Step } from './policy';
import { listDevices, resolveDevice } from './devices/registry';
import { kindOf, noDeviceLine } from './tools/devices';
import { tools } from './tools';
import { lastProject } from './tools/code';
import { listSchedules } from './tools/schedule';
import { knowsApp, siteUrl } from './tools/local';
import { dropProp, withProp } from './props';
import { rt, ToolError, type ConfirmInfo, type Ctx as ToolCtx, type Item, type Outcome } from './tools/rt';
import { isNoise } from './voice';

export interface UI {
  say(text: string): void;
  progress(text: string): void;
  thinking(): void;
  idle(): void;
  sulk(): void;
  /** show = put it on the screen. Otherwise it only lands in the chat. */
  cards(items: Item[], picking: boolean, show: boolean): void;
  card(title: string, body: string, show?: boolean): void;
  confirm(id: string, info: { action: string; source: string; dest: string; size: string; image?: string; why?: string }): void;
  closeConfirm(): void;
  showTarget(t: drive.Target): void;
  /** He is done with this: the two small buttons that fit. */
  chips(tool: string): void;
  /** "Right" or "Not right" about his last job. */
  rated(ok: boolean): void;
  /** A habit crossed 3 uses on 2+ days: offer the last T0/T1 step as a tray shortcut. Never run it automatically. */
  offerShortcut(step: Step): void;
}

const SLOTS = 4;
const PICK_MS = 60_000;
const CONFIRM_MS = 60_000;

type RawStep = { tool: string; args: Record<string, unknown> };
type S = {
  requestId: string;
  text: string;
  stalled: boolean;
  steps: RawStep[];
  modes: string[];
  reply: string;
  /** The whole answer when he only says the start of it: "save that" means all of it. */
  full?: string;
  lines: string[];
  kind: string | null; // line bank for the final line when no explicit line
  stop: boolean;
  failed: boolean;
  said?: boolean; // told already, sentence by sentence
  items: any[];
  prev: any;
  chosen: boolean;
  preset: RawStep[] | null;
  ran: RawStep[];
};

// The notes of this file. current = the request he is on. pending = he waits for your answer. turns = the last five things you said.
let ui: UI;
let lastResults: Item[] = [];
let madeFile = false; // his last task may have made something
let looked = false; // his last answer was about the screen
export const lastItems = () => lastResults;
const turns: { user: string; reply: string }[] = [];
// Kept on this PC for a week, so "the same as yesterday" works after a restart. "Forget me" deletes it.
const TurnFile = z.array(z.object({ at: z.number(), user: z.string(), reply: z.string() }));
const turnFile = () => join(rt.userData, 'turns.json');
let kept: z.infer<typeof TurnFile> = [];
export function loadTurns() {
  loadBrief();
  try {
    kept = TurnFile.parse(JSON.parse(readFileSync(turnFile(), 'utf8'))).filter((t) => Date.now() - t.at < 7 * 86_400_000);
    for (const t of kept) turns.push({ user: `[${new Date(t.at).toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' })}] ${t.user}`, reply: t.reply });
  } catch {
    // none yet
  }
}
export const forgetTurns = () => void (turns.length = 0, kept = [], rmSync(turnFile(), { force: true }), forgetBrief());
function addTurn(user: string, reply: string) {
  turns.push({ user, reply });
  if (turns.length > 5) turns.shift();
  if (!rt.userData) return; // tests
  [user, reply] = [hide(user), hide(reply)];
  kept = [...kept, { at: Date.now(), user, reply: reply.slice(0, 600) }].slice(-5);
  try {
    writeFileSync(turnFile(), JSON.stringify(kept));
  } catch {
    // disk full: then only until the restart
  }
}
const stallTimers = new Map<string, NodeJS.Timeout>();

type Current = { own: boolean; text: string; requestId: string; abort: AbortController; trace: TraceRef | null; run: Run<S> };
let current: Current | null = null;
type Pending = { kind: 'pick'; step: string; items: Item[]; timer: NodeJS.Timeout } | { kind: 'confirm'; step: string; timer: NodeJS.Timeout };
let pending: Pending | null = null;
let lastAsked = { text: '', at: 0 }; // the request a correction belongs to, for ten minutes
const tone: Tone = { since: -Infinity };
const signals = new Map<string, AbortSignal>(); // requestId -> that run's own cancel signal
const sig = (requestId: string) => signals.get(requestId) ?? AbortSignal.abort();
let sheetId = ''; // the confirm sheet on screen right now; taps on any older sheet are ignored

const toolCtx = (s: S, signal: AbortSignal): ToolCtx => ({ requestId: s.requestId, userText: s.text, signal, prev: (s.prev as Item) ?? null, last: lastResults, earlier: turns.at(-1)?.reply, recent: /\b(same|again|yesterday|last time|earlier|before|like (?:that|the last)|instead|also|too|not|no)\b/i.test(s.text) ? turns.map((t) => `${t.user} => ${t.reply.slice(0, 300)}`).join('\n') : undefined });

function targetFor(step: Step, ctx: ToolCtx): drive.Target | null {
  const t = tools[step.tool];
  if (t.target) return t.target(step.args, ctx);
  // He only moves for something you can see him go to: the video player, or a device tile on the open panel.
  // Searches, files, timers and answers happen from the couch.
  return catalog[step.tool].anchor === 'playerWindow' && drive.targetVisible({ kind: 'playerWindow' }) ? { kind: 'playerWindow' } : null;
}

const brainLine = (e: BrainError): string =>
  ({
    'not-installed': 'I need a free AI key to answer. Right-click me, then AI keys and setup.',
    'not-running': 'My local AI is off. Start Ollama, or add a free key: right-click me, AI keys and setup.',
    'model-missing': `My local AI is not downloaded yet (${TAG_SIZES[ollamaTag()] ?? 'a few GB'}). Right-click me, More settings, Brain, Download.`,
    oom: `This PC has too little free memory for my local AI. ${e.hint ? `Set GEMMA_MODEL=${e.hint}, a smaller one.` : 'Close a few programs, then ask again.'}`,
    timeout: 'The AI is slow right now. Please ask again in a minute.',
    cancelled: '',
    'no-key': anyCloudKey() ? 'My AI key does not work. Right-click me, then AI keys and setup.' : 'That one takes an AI, and I have no key for one yet. It is free: right-click me, AI keys and setup. Opening apps, reminders and small questions work without.',
    'rate-limit': e.hint && rt.watch() ? `My free AI is used up for today. Please ask me again after ${e.hint}.` : e.hint ? `My free AI is used up until ${e.hint}. To go on now, add a second free key: right-click me, AI keys and setup.` : 'My free AI needs a short break. Please ask again in a minute.',
    http: e.message === 'network' || e.hint === 'network' ? "I can't get online. Please check your Wi-Fi, then ask me again." : 'The AI service has a problem. Please ask again in a minute.',
  })[e.problem];

let planned = ''; // the schedule he is on, by its label
/** For the briefing: how a longer job or a schedule ended. Stopped by the user, or a question back, is neither done nor failed. */
async function job(ctx: ToolCtx, work: Promise<Outcome>): Promise<Outcome> {
  try {
    const out = await work;
    if (!out.declined && !out.asks && !ctx.signal.aborted) note(ctx.userText, out.failed ? 'failed' : 'done');
    return out;
  } catch (e) {
    if (!ctx.signal.aborted && !(e instanceof ToolError && ['cancel', 'clarify'].includes(e.kind))) note(ctx.userText, 'failed');
    throw e;
  }
}

/** Run one catalog step, driving to its anchor through errand(). Returns the tool outcome. */
async function exec(step: Step, ctx: ToolCtx): Promise<Outcome> {
  const tool = tools[step.tool];
  const target = targetFor(step, ctx);
  const run = () => span(step.tool, 'tool', () => tool.run(step.args, ctx));
  if (step.tool === 'agent.do' || step.tool === 'calendar.add' || step.tool.startsWith('code.')) {
    handsFull++;
    return job(ctx, run()).finally(() => void handsFull--);
  }
  if (ctx.userText === planned) return job(ctx, run());
  if (!target) return run();
  ui.showTarget(target);
  let out: Outcome = {};
  await span('drive', 'drive', () =>
    drive.errand(
      target,
      async () => {
        out = await run();
      },
      catalog[step.tool].tier === 0, // read-only: start it while he drives
    ),
  );
  return out;
}

/** Only a change to something of theirs is worth a question. Opening, playing or reading the best match is not. */
function mustPick(s: S, i: number, items: Item[]): boolean {
  if (items.length < 2) return false;
  const next = s.steps[i + 1] as Step | undefined;
  if (next) return Object.values(next.args).includes('$prev') && catalog[next.tool].tier >= 2;
  return !!items[0].then; // "turn off the lamp" with two lamps
}

function absorb(s: S, out: Outcome, i: number): S {
  // A list of what he found does not fit in the balloon.
  const long = s.steps[i].tool === 'agent.do' && (out.say?.length ?? 0) > 170;
  if (long) ui.card('Answer', out.say!);
  const lines = [...s.lines, ...(out.say ? [long ? brief(out.say) : out.say] : [])];
  if (out.card) ui.card(out.card.title, out.card.body, out.card.show);
  const items = out.items ?? [];
  if (out.items) {
    lastResults = items;
  }
  const ask = !out.chosen && mustPick(s, i, items);
  if (out.items) ui.cards(items, ask, ask || (!out.say && !s.steps[i + 1] && items.length > 0)); // what they asked for, or a choice only they can make
  const best = items.length && (items.length === 1 || (!ask && s.steps[i + 1])) ? items[0] : null;
  const prev = out.chosen ?? best ?? (out.items ? null : s.prev);
  const found: LineKind | undefined = out.items && !out.say && items.length && (out.chosen || best) ? 'done' : out.items && !out.say && items.length ? 'found' : undefined;
  return { ...s, said: out.said, full: (long ? out.say : out.card?.body) ?? s.full, lines, items, prev, chosen: Boolean(out.chosen ?? best), kind: out.sayKind ?? found ?? s.kind, failed: s.failed || Boolean(out.failed), stop: s.stop || Boolean(out.failed) };
}

/** What fits in his balloon. The whole text is on the card. */
export function brief(text: string): string {
  const parts = text.split(/(?<=[.!?])\s|\n/).filter(Boolean);
  const two = parts.slice(0, 2).join(' ');
  const start = two.length <= 150 ? two : parts[0];
  return `${start.length <= 150 ? start : `${start.slice(0, 150).replace(/\s+\S*$/, '')}...`} The rest is in the chat.`;
}

function stopWith(s: S, text: string, kind: LineKind | null = null): S {
  return { ...s, stop: true, lines: text ? [...s.lines, text] : s.lines, kind };
}

/** He asked something back. The next words are the answer, and the request goes on with it. */
let open: { text: string; question: string; at: number; fix?: boolean } | null = null;
let refused = ''; // the request in which the user tapped No
let judge = 0; // until then "right" and "not right" are about his last job
function askBack(s: S, question: string): S {
  open = { text: s.text, question, at: Date.now() };
  return stopWith(s, question, 'clarify');
}

/** Default follow-up when a pick ends the plan: open a file/link, play media, launch an app, or the device step that waited. */
function followUp(it: Item): Step | null {
  if (it.then) return it.then;
  const map: Partial<Record<Item['kind'], Step['tool']>> = { file: 'file.open', link: 'web.open', video: 'media.play', song: 'media.play' };
  const tool = map[it.kind];
  return tool ? { tool, args: { ref: '$prev' } } : null;
}

/** Replies never speak file names unless "speak file names" is on: the names stay on the cards. */
export function hideFileNames(text: string, items: Item[]): string {
  let out = text;
  for (const it of items) {
    if (it.kind !== 'file') continue;
    const stem = it.title.replace(/\.[^.]+$/, '');
    for (const n of /[^a-z]/i.test(stem) ? [it.title, stem] : [it.title]) if (n.length >= 3) out = out.replace(new RegExp(`(?<![\\w.])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`, 'gi'), 'that file');
  }
  return out;
}

// ---------- steps ----------

const listen: Stage<S> = {
  id: 'listen',
  execute: async ({ inputData: i }) => {
    const s: S = { ...i, steps: [], modes: [], reply: '', lines: [], kind: null, stop: false, failed: false, items: [], prev: null, chosen: false, ran: [] };
    if (i.preset) return s; // tray action: no speech involved
    return isNoise(i.text) ? stopWith(s, '', 'huh') : s;
  },
};

const stall: Stage<S> = {
  id: 'stall',
  execute: async ({ inputData: s }) => {
    // "Hang on" only when the brain is actually slow: a quick answer gets one line, not two cutting each other off.
    // No "on it" line: he answers when he has the answer. Only a really slow brain gets one short note.
    if (!s.stop && !s.stalled && !s.preset) stallTimers.set(s.requestId, setTimeout(() => current?.requestId === s.requestId && ui.say(line('stall')), 6000));
    if (!s.stop) ui.thinking();
    return s;
  },
};

// Ask the AI what to do. It answers with steps, a question back, or just a reply.
const planStep: Stage<S> = {
  id: 'plan',
  execute: async ({ inputData: s }) => {
    if (s.stop) return s;
    if (s.preset) return { ...s, steps: s.preset };
    // Cloud brain: file names leave only if the user turned on "send file names to the AI".
    const hideNames = getProvider() === 'gemini' && !rt.settings().sendFileNames;
    try {
      const out = await plan({
        text: s.text,
        turns,
        profile: profileSummary(),
        memoryGraph: recallGraph(s.text, 5),
        lessons: recall(s.text).lessons,
        lastResults: lastResults.map((r) => ({ id: r.id, label: hideNames && r.kind === 'file' ? 'file (name not shared)' : `${r.kind}: ${r.title} (${r.detail})` })),
        devices: listDevices().map((d) => d.name),
        people: people().map((p) => p.name),
        project: await lastProject(),
        signal: sig(s.requestId),
        onSlow: () => ui.progress('Still thinking.'),
      });
      clearTimeout(stallTimers.get(s.requestId));
      stallTimers.delete(s.requestId);
      console.log(`[couch] plan ${out.ok ? 'ok' : 'invalid'} in ${out.ms} ms`); // timing only, never the text
      // Two unusable plans for a real sentence: work it out step by step instead of giving up.
      if (!out.ok) return s.text.split(/\s+/).length < 4 || FOR_LATER.test(s.text) ? stopWith(s, line('huh')) : { ...s, steps: [{ tool: 'agent.do', args: { goal: s.text } }] };
      if (out.plan.clarify) return askBack(s, out.plan.clarify);
      const lights = listDevices().filter((d) => d.kind === 'light').map((d) => d.name);
      // A real answer goes on the card in full; he says the first sentence.
      const { reply } = out.plan;
      // The planner has not opened a file: a total it says is made up.
      if (!out.plan.steps.length && COUNTS.test(s.text) && THEIRS.test(s.text) && invented(reply, [s.text, profileSummary(), ...turns.flatMap((t) => [t.user, t.reply])].join('\n')).length) return { ...s, steps: [{ tool: 'agent.do', args: { goal: s.text.slice(0, 4000) } }] };
      // "Why does it crash?" after a job on a file: he only remembers his one line about it, and made the reason up. So he looks again.
      if (!out.plan.steps.length && madeFile && turns.length && /\b(?:it|that|this)\b/i.test(s.text) && /^(?:and |but |so |ok |okay )?(?:why|how|where|what|explain)\b/i.test(s.text.trim())) return { ...s, steps: [{ tool: 'agent.do', args: { goal: `${s.text.slice(0, 1000)}\n(It is about my last request: "${turns.at(-1)!.user}". Look at the file and its older copy, then answer. Change nothing.)` } }] };
      if (!out.plan.steps.length && FRESH.test(s.text) && !THEIRS.test(s.text) && /\?|^(?:what|who|when|how|which|is|are|tell)\b/i.test(s.text.trim())) return { ...s, steps: [{ tool: 'web.search', args: { query: s.text.slice(0, 200) } }] };
      if (!out.plan.steps.length && reply.length > 170) {
        ui.card('Answer', reply);
        return { ...s, reply: brief(reply), full: reply };
      }
      const steps = toAgent(addOpen(routeDim(out.plan.steps, s.text, lights), s.text), s.text);
      // "Why is this wrong?" about something he built: an answer, not a new version of it.
      if (steps.some((x) => /^(?:code\.change|file\.(?:delete|move|rename)|folder\.sort)$/.test(x.tool)) && /^(?:why|what|explain|does|did|is (?!it possible|there))\b/i.test(s.text.trim()) && onlyAsks(s.text)) return { ...s, steps: [{ tool: 'agent.do', args: { goal: s.text.slice(0, 4000) } }] };
      const gap = missing(steps, s.text);
      if (gap && !s.text.includes(`You asked: "${gap}"`)) return askBack(s, gap); // never twice: then the AI makes sense of "3"
      // "Make it shorter", but he built no program: then it is the thing he just made or said.
      const nothingBuilt = steps.length === 1 && steps[0].tool === 'code.change' && !(await lastProject());
      return { ...s, steps: nothingBuilt ? [{ tool: 'agent.do', args: { goal: `${s.text.slice(0, 1000)}\n${madeFile ? `("it" = the file from my last request "${turns.at(-1)?.user ?? ''}". Change that file, same name and kind, nothing else new on the desktop. A PDF: one command that writes the new HTML and calls ConvertTo-Pdf with the same PDF path, which keeps the old one by itself. Any other file: copy it first, with " (old)" in the name. Shorter means about half as long, with its headings, once and not twice.)` : '("it" = your last answer. Give the new version with done. Write no file, open nothing.)'}` } }] : steps, reply: out.plan.reply };
    } catch (e) {
      if (e instanceof BrainError) return e.problem === 'cancelled' ? { ...s, stop: true } : { ...stopWith(s, brainLine(e)), failed: true };
      throw e;
    }
  },
};

// The most important desk: the AI has proposed something, now our own code decides. Do it, ask you, or refuse.
const check: Stage<S> = {
  id: 'check',
  execute: async ({ inputData: s }) => {
    if (s.stop) return s;
    const modes: string[] = [];
    for (const step of s.steps as Step[]) {
      const v = judgeStep(step, { userText: s.text === planned ? asPlanned(step, s.text) : s.text, deviceKind: kindOf(step), full: rt.full(), watch: rt.watch(), now: !rt.watch() });
      if (v.mode === 'refuse') return stopWith(s, v.reason === 'watch-schedule' ? 'Please set that one up on the PC, not on the watch.' : v.reason.startsWith('schedule') ? 'That one needs your Yes each time. Ask me when you are here.' : line('refuse'));
      modes.push(v.mode);
    }
    return { ...s, modes };
  },
};

// Up to four steps per request, and each needs the same three desks: ask for a Yes, do it, let the user pick from a list.
function slot(i: number) {
  const confirm: Stage<S> = {
    id: `confirm-${i}`,
    execute: async ({ inputData: s, resumeData, suspend, suspendData }) => {
      if (s.stop || i >= s.steps.length || s.modes[i] !== 'confirm') return s;
      const step = s.steps[i] as Step;
      const ctx = toolCtx(s, sig(s.requestId));
      let info: ConfirmInfo;
      try {
        info = tools[step.tool].prepare
          ? await tools[step.tool].prepare!(step.args, ctx)
          : step.tool === 'web.find'
            ? { action: 'Search a site I do not know', source: String(step.args.site), dest: 'SerpApi + cloud browser', size: '-', fingerprint: async () => String(step.args.site) }
            : { action: step.tool, source: '-', dest: '-', size: '-', fingerprint: async () => JSON.stringify(step.args) };
      } catch (e) {
        if (e instanceof ToolError) return stopWith(s, e.line, e.kind);
        throw e;
      }
      if (resumeData && suspendData) {
        const why = resumeData.yes ? takeConfirm(suspendData.id, s.requestId, await info.fingerprint()) : 'no';
        if (why === null) return s;
        if (why !== 'changed') return stopWith(s, why === 'expired' ? 'No tap, so I left it alone. Ask me again any time.' : '', 'cancel');
        ui.say('Something changed just now. Please look again.'); // edge 45: ask again with fresh details
      }
      const id = randomUUID();
      createConfirm(id, s.requestId, await info.fingerprint());
      sheetId = id;
      ui.say(line('confirm-ask'));
      ui.confirm(id, { action: info.action, source: info.source, dest: info.dest, size: info.size, image: info.image });
      return suspend({ id });
    },
  };

  const run: Stage<S> = {
    id: `run-${i}`,
    execute: async ({ inputData: s }) => {
      if (s.stop || i >= s.steps.length) return s;
      const step = s.steps[i] as Step;
      // Full control: a lookup that finds nothing is not the end. He goes and looks himself.
      const another = rt.full() && !s.preset && RETRY_AS_AGENT.has(step.tool) && i + 1 < SLOTS;
      const retry = (): S => {
        ui.progress('Nothing there yet. Trying another way.');
        return { ...s, steps: [...s.steps.slice(0, i + 1), { tool: 'agent.do', args: { goal: s.text } }], modes: [...s.modes.slice(0, i + 1), 'auto'] };
      };
      try {
        const done = await withProp(step, s.text, () => exec(step, toolCtx(s, sig(s.requestId))));
        if (done.asks) return askBack(s, done.say!);
        const out = absorb({ ...s, chosen: false }, done, i);
        if (out.failed && another) return retry();
        return out.failed ? out : { ...out, ran: [...s.ran, step] };
      } catch (e) {
        if (e instanceof drive.Cancelled || sig(s.requestId).aborted) return { ...s, stop: true };
        if (e instanceof ToolError && another && e.kind === 'error') return retry();
        if (e instanceof ToolError) return { ...stopWith(s, e.line, e.kind), failed: e.kind === 'error' || e.kind === 'device-fail' || e.kind === 'device-offline' };
        if (e instanceof BrainError) return e.problem === 'cancelled' ? { ...s, stop: true } : { ...stopWith(s, brainLine(e)), failed: true };
        console.error('[couch] tool failed:', step.tool, e instanceof Error ? e.name : 'unknown');
        captureError(e); // scrubbed to the error type in trace.ts
        return { ...stopWith(s, (e as NodeJS.ErrnoException)?.code === 'ENOSPC' ? 'The disk is full. I could not save that.' : line('error')), failed: true };
      }
    },
  };

  const pick: Stage<S> = {
    id: `pick-${i}`,
    execute: async ({ inputData: s, resumeData, suspend }) => {
      if (s.stop || i >= s.steps.length || s.chosen || s.items.length < 2) return s;
      const next = s.steps[i + 1] as Step | undefined;
      if (!mustPick(s, i, s.items as Item[])) return s;
      if (!resumeData) {
        ui.say(line('pick-ask'));
        return suspend({ count: s.items.length });
      }
      if (resumeData.index < 0) return stopWith(s, resumeData.index === -2 ? 'No choice yet, so I stopped. Ask me again any time.' : '', 'cancel');
      const it = s.items[resumeData.index] as Item;
      let steps = s.steps;
      let modes = s.modes;
      const follow = next ? null : followUp(it);
      if (follow) {
        const v = judgeStep(follow, { userText: s.text, deviceKind: kindOf(follow), full: rt.full(), watch: rt.watch() });
        if (v.mode === 'refuse') return stopWith(s, line('refuse'));
        steps = [...steps, follow];
        modes = [...modes, v.mode];
      }
      return { ...s, prev: it, chosen: true, steps, modes };
    },
  };
  return [confirm, run, pick] as const;
}

/** One result chosen: say what it is and what happened to it, in a few words. */
function foundLine(s: S): string | null {
  const it = s.prev;
  if (!it || !s.chosen) return null;
  const t = it.title.length > 40 ? `${it.title.slice(0, 38)}…` : it.title;
  const did = (tool: string) => s.ran.some((r) => r.tool === tool);
  if (did('media.play')) return `Playing ${t}. Enjoy.`;
  if (did('file.open') || did('web.open')) return `Opened ${t}.`;
  if (did('file.read') || did('web.read')) return null; // the answer is the line
  return `Found ${t}. Here it is.`;
}

const ASKS_TOO = /\b(?:and|then|also)\b.*\b(?:what|who|how|why|when|where|which)(?:'?s)?\b/i;
const ANSWERS_NOTHING = /^(?:timer|note|app|media|system|device|schedule)\.|^screen\.(?:dim|brightness)$/;

// What does he say at the end? Only things that are known to be true: a result, not the promise the AI wrote beforehand.
const respond: Stage<S> = {
  id: 'respond',
  execute: async ({ inputData: s }) => {
    if (s.stop && !s.lines.length && !s.kind) return s; // cancelled by a newer request: that one talks
    const last = s.lines.length ? [...new Set(s.lines)].slice(-3).join(' ') : undefined; // two things done: both are told
    if (s.said && !last) return ui.idle(), { ...s, reply: s.full ?? '' };
    // Order: what a tool said > the reply to plain chat > the tool's line bank > "done".
    const kindLine = s.kind ? line(s.kind as LineKind) : '';
    clearTimeout(stallTimers.get(s.requestId));
    stallTimers.delete(s.requestId);
    // The brain wrote s.reply before anything was done: after a task it is a guess or the request said back. Only for chat.
    const said = last ?? foundLine(s) ?? (s.steps.length ? '' : s.reply);
    const raw = s.failed || s.stop ? (last ?? kindLine) : said && !(s.steps.length && !s.steps.some((x) => x.tool === 'screen.look') && isEcho(said, s.text)) ? said : kindLine || line(s.steps.length ? 'done' : 'huh');
    // "Remind me in 5 minutes, and what is 18 percent of 90?": the reminder is done, the answer still has to be said.
    const answer = !s.failed && !s.stop && s.reply && s.reply !== raw && ASKS_TOO.test(s.text) && s.steps.every((x) => ANSWERS_NOTHING.test(x.tool)) ? ` ${s.reply}` : '';
    const text = answer ? raw + answer : rt.settings().speakFileNames ? raw : hideFileNames(raw, lastResults);
    if (text) ui.say(text);
    if (s.failed) ui.sulk();
    else ui.idle();
    return { ...s, reply: text };
  },
};

const remember: Stage<S> = {
  id: 'remember',
  execute: async ({ inputData: s }) => {
    // For "the second one" and "move it". Kept on this PC.
    if (!isNoise(s.text)) addTurn(s.text.slice(0, 300), (s.full ?? s.reply).slice(0, 3000));
    madeFile = (s.ran as Step[]).some((x) => x.tool === 'agent.do');
    looked = (s.ran as Step[]).some((x) => x.tool === 'screen.look');
    const last = (s.ran as Step[]).at(-1);
    // Not for tray clicks and timers, and not when he asked something back or they said No.
    if (last && !s.failed && !s.stop && current?.requestId === s.requestId && current.own && refused !== s.requestId && !s.reply.trim().endsWith('?')) {
      if (last.tool === 'agent.do') judge = Date.now() + 10 * 60_000;
      ui.chips(last.tool);
    }
    // Habits: tool names only go to memory. A shortcut is only offered for a step that runs without a confirm or a ref.
    for (const st of s.ran as Step[]) {
      if (st.tool === 'app.launch' && typeof st.args.name === 'string') rememberEdge('user', 'uses', st.args.name, 'app');
      else if (st.tool === 'window.focus' && typeof st.args.title === 'string') {
        rememberEdge('user', 'switches_to', st.args.title, 'app');
        const t = st.args.title.toLowerCase();
        pushWatchEvent({ type: 'context', mode: /code|terminal|powershell|cmd|cursor/.test(t) ? 'code' : /chrome|edge|firefox|brave|browser/.test(t) ? 'browser' : 'default' });
      } else if (st.tool === 'dev.run' && typeof st.args.check === 'string') {
        rememberEdge('user', 'checks', st.args.check, 'project');
        pushWatchEvent({ type: 'context', mode: 'code' });
      }
      const plain = !Object.values(st.args).some(isRef);
      // Not waited for: the next request must not queue behind a database.
      void recordHabit(st.tool).then((offer) => offer && plain && judgeStep(st, { userText: '', deviceKind: kindOf(st) }).mode === 'auto' && ui.offerShortcut(st)).catch(() => undefined);
    }
    return s;
  },
};

let row: Stage<S>[] = [];

/** One span per step. Skipped slots (nothing to do) still show up, with near-zero duration. */
const traced = (st: Stage<S>): Stage<S> => ({ id: st.id, execute: (go) => span(st.id, 'step', () => st.execute(go)) });

export function initWorkflow(deps: UI) {
  ui = deps;
  row = [listen, stall, planStep, check, ...Array.from({ length: SLOTS }, (_, i) => slot(i)).flat(), respond, remember].map(traced);
}

function clearPending() {
  if (!pending) return;
  clearTimeout(pending.timer);
  if (pending.kind === 'confirm') ui.closeConfirm();
  else ui.cards([], false, false); // the list is no question any more, and must not stand in the way of what he says next
  pending = null;
}

/** Nothing of a request that is over stays in memory, also when it was stopped or replaced. */
function drop(requestId: string) {
  signals.delete(requestId);
  clearTimeout(stallTimers.get(requestId));
  stallTimers.delete(requestId);
}

async function settle(requestId: string, result: Result) {
  if (current?.requestId !== requestId) return drop(requestId);
  if (result.status === 'suspended') {
    const { step } = result;
    if (step.startsWith('pick-')) {
      const timer = setTimeout(() => void answerPick(-2), PICK_MS);
      pending = { kind: 'pick', step, items: lastResults, timer };
    } else if (step.startsWith('confirm-')) {
      const timer = setTimeout(() => void resume({ yes: false }), CONFIRM_MS);
      pending = { kind: 'confirm', step, timer };
    }
    ui.idle();
    return;
  }
  if (result.status === 'failed') {
    console.error('[couch] workflow failed:', result.error.name);
    ui.say(line('error'));
    ui.sulk();
  }
  current = null;
  drop(requestId);
}

async function resume(data: { yes: boolean } | { index: number }) {
  const c = current;
  const p = pending;
  if (!c || !p) return;
  clearPending();
  ui.thinking();
  await settle(c.requestId, await requestTrace(c.trace, () => c.run.resume(data)));
}

/** Card click or "second"/"none". -1 = none, -2 = timed out. */
export function answerPick(index: number) {
  if (pending?.kind !== 'pick') return;
  if (index >= pending.items.length) return;
  return resume({ index }); // the watch waits on it: until the task is over it stays a watch request
}

/** Confirm sheet tap. Ids are checked again inside the step (single use, bound to this request, 60 s). */
export function answerConfirm(id: string, yes: boolean) {
  if (asking?.id === id) return asking.done(yes), 'mid' as const; // the task it belongs to is still running
  if (pending?.kind !== 'confirm' || id !== sheetId) return;
  return resume({ yes }); // the watch waits on it to collect the follow-up lines
}

// ---------- a question in the middle of a running step (the agent loop) ----------

let asking: { id: string; done(yes: boolean): void } | null = null;

/** Same sheet and same rules as a confirm step: a tap only, 60 seconds, and silence means no. A bit the user does by hand gets longer. */
export function ask(info: { action: string; source: string; dest: string; size: string; image?: string; why?: string }, signal: AbortSignal, more: { say?: string; ms?: number } = {}): Promise<boolean> {
  asking?.done(false);
  return new Promise((resolve) => {
    const id = randomUUID();
    const done = (yes: boolean) => {
      if (asking?.id !== id) return;
      asking = null;
      if (!yes) refused = current?.requestId ?? '';
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      ui.closeConfirm();
      resolve(yes);
    };
    const stop = () => done(false);
    const timer = setTimeout(stop, more.ms ?? CONFIRM_MS);
    asking = { id, done };
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    ui.say(more.say ?? line('confirm-ask'));
    ui.confirm(id, info); // after the line, so the question stays the last balloon
  });
}

/** The stop hotkey, or "stop" while he is working. */
export async function stop() {
  dropProp();
  rt.hush(true);
  waiting++; // what the user put in line is dropped too, schedules are not
  const old = current;
  if (!old) {
    if (handsFull) ui.say(line('cancel')), ui.idle(); // a stopped job still puts things down: only the ones behind it are left to stop
    return handsFull > 0;
  }
  current = null;
  clearPending();
  old.abort.abort();
  signals.delete(old.requestId);
  old.run.cancel();
  drop(old.requestId);
  ui.say(line('cancel'));
  ui.idle();
  return true;
}

/** Anything at all is going on: a request, or a question that waits for the user. */
export const waitsForUser = () => current !== null || pending !== null || asking !== null;

/** A request is running and not waiting on the user. */
export const busy = () => current !== null && pending === null && !asking;

// Read this one with a sentence in mind, for example "open Discord", and go through the ifs one by one.
// "Open X" ends in app.launch, and that goes to X when it is open already: tools/goto.ts.
const bare = (s: string) => s.toLowerCase().replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
const STOPS = /^((no|hey|please|stick|wait|ok|can you|could you|just) )*(stop|cancel|abort|halt|ruko|bas)( (it|that|this|now|please|everything|the task|right now|what you ?a?re doing))*$/;

const NEVER = /^(no|nope|never ?mind|forget it|leave it|nothing|dont)$/;
/** "I don't know yet, forget it". Only for a day or a name he asked for: in a message these can be the words to send. */
const GIVES_UP = /^(?:no idea|not now|i (?:dont|do not) know(?: yet)?)$|\b(?:never ?mind|forget (?:it|about it))$/;
const ORDER = /^(?:(?:hey|ok|please|stick|can you|could you)[ ,]+)*(?:text|message|send|write|e?mail|call|sort|tidy|clean|tell|start|launch|close|mute|remember|schedule|book|summari[sz]e|read|explain|translate|change|move|copy|rename|download)\b/i;
/** The request goes on with what they answered. */
function answered(q: NonNullable<typeof open>, text: string, stalled: boolean) {
  open = null;
  return request(`${q.text}\n(You asked: "${q.question}" I answer: ${text})`, stalled, null, true);
}

/** A new request. While a pick is open, "second"/"none" answers it; anything else cancels the old request and starts fresh. */
export async function request(text: string, stalled = false, preset: Step[] | null = null, again = false): Promise<void> {
  // "What should it say?" "How are you?": any words are the message now, also thanks or a question.
  if (!preset && !again && open && /what should it say\?$/i.test(open.question) && Date.now() - open.at < 5 * 60_000 && !busy() && !STOPS.test(bare(text)) && !NEVER.test(bare(text)) && !/^(?:open|play|search|remind me|set an?|turn (?:on|off|up|down)) /i.test(text)) return answered(open, text, stalled);
  const own = !preset;
  if (own && !again && STOPS.test(bare(text))) open = null; // his question is off the table, also while he still talks
  const verdict = own && !waitsForUser() && Date.now() < judge ? /^(?:that(?:'?s| is) )?(not )?right[.! ]*$/i.exec(text.trim()) : null;
  if (own) judge = 0;
  if (verdict) {
    ui.rated(!verdict[1]);
    if (verdict[1]) (open = { text: lastAsked.text, question: "Okay, let's fix it. What should be different?", at: Date.now(), fix: true }), ui.say(open.question);
    return ui.idle();
  }
  if (!preset && !again) {
    const v = judgeTone(text, tone);
    if (v.kind === 'apology' || v.kind === 'thanks') {
      ui.say(v.line);
      return ui.idle();
    }
    if (v.kind === 'warn') ui.say(v.line); // complains, then does it anyway
  }
  if (!preset && (busy() || (handsFull && !current)) && STOPS.test(bare(text))) return void (await stop());
  // Answered before everything else: a running task, an open choice or a question goes on.
  const wants = preset ? null : asksBrief(text);
  if (wants) {
    const b = await briefMe(wants, listSchedules(), app.getPath('downloads'), { workingOn: aboutUser()['working on'], told: profileSummary() });
    if (b.card && !pending && !asking) ui.card('Today', b.card, true); // a card would cover the question that waits for a tap
    ui.say(b.say);
    addTurn(text.slice(0, 300), b.say); // without the card: file names stay here
    return ui.idle();
  }
  if (!preset && !waitsForUser() && STOPS.test(bare(text)) && rt.hush(true)) return ui.idle(); // done already, but he still talked or pointed
  if (!preset && rt.next && goesOn(text)) return rt.next();
  if ((pending?.kind === 'confirm' || asking) && !preset) {
    const t = bare(text);
    // A spoken "no" counts. A spoken "yes" does not: a Yes is always a tap, so a voice in the room can't approve a change.
    if (STOPS.test(t) || /^(no|nope|nah|dont|never ?mind|nahi|mat karo)( (thanks|thank you|dont|do not|do it|please|not now))*$/.test(t)) return void (asking ? asking.done(false) : resume({ yes: false }));
    if (/^(yes|yeah|yep|yup|ok|okay|sure|please|do it|go( ahead| on)?|confirm|done|ready|finished|im done|all done|haan?|kar do|sounds good)( (yes|please|do it|go ahead|then|now|thanks|sure|thats fine|its fine|you can))*$/.test(t)) {
      ui.say('Please tap Yes yourself. That way nobody else can say it.');
      return ui.idle();
    }
  }
  if (pending?.kind === 'pick' && !preset) {
    const p = parsePick(text, pending.items);
    if (p !== null) return answerPick(p === 'none' ? -1 : p);
  }
  const was = preset ? null : open;
  if (!preset) open = null;
  if (was && Date.now() - was.at < 5 * 60_000 && !STOPS.test(bare(text))) {
    if (NEVER.test(bare(text)) || (!was.fix && !/say\?$/i.test(was.question) && GIVES_UP.test(bare(text)))) {
      ui.say("Okay, we'll leave it.");
      return ui.idle();
    }
    // "Use capital letters" after "Not right" is a correction, however it starts.
    if (was.fix) {
      if (!quickSteps(text) && !onlyLooks(text)) (lastAsked = { text: was.text, at: Date.now() }), (text = /^no\b/i.test(text) ? text : `No, ${text}`);
    }
    // A short reply is the answer. Something long, or a new order, is a new request.
    else if (!(/^(?:which day|what time)\b/i.test(was.question) && ORDER.test(text)) && text.split(/\s+/).length <= 25 && !/^(?:(?:hey|ok|please|stick)[ ,]+)*(?:open|play|find|search|show|turn|set|make|create|delete|remind|what|who|how|why|where)\b/i.test(text)) {
      if (!busy()) return answered(was, text, stalled);
    }
  }
  // "From now on..." and "no, I meant..." teach him something. The second kind usually is a new request too.
  const taught = preset ? null : learnFrom(text, Date.now() - lastAsked.at < 10 * 60_000 ? lastAsked.text : null);
  if (taught?.done) {
    ui.say(bare(text).split(' ').length < 3 ? 'My mistake. What would you like instead?' : line('learned'));
    return ui.idle();
  }
  // "No, I meant the other one" alone does not say what to do with it.
  const wish = taught ? `${text}\n(This corrects my request: "${lastAsked.text}")` : text;
  if (!preset && !taught) lastAsked = { text, at: Date.now() };
  if (!preset && !pending) {
    // Chit-chat and plain on/off are answered here: instant, and no brain call for "hey, what's up".
    const chat = smallTalk(text) ?? (looked ? null : known(text)); // after a look at the screen, "how do I" means that screen
    if (chat) {
      ui.say(chat);
      addTurn(text.slice(0, 300), chat);
      return ui.idle();
    }
    // "summarize my screen": skip the planning call, the question is the user's own words.
    if (onlyLooks(text) || (looked && (goesOn(text) || isHowTo(text)))) preset = [{ tool: 'screen.look', args: { question: text } }];
    // "Do it for me" after an answer about the screen: the question they asked, this time as a job. What he answered goes along as data.
    const looking = looked || (current?.text && onlyLooks(current.text)) || (current?.text && isHowTo(current.text)); // also while he waits for their click
    const before = looking && /^(?:(?:ok|okay|please|now|and|then|can you|could you)[ ,]+)*do (?:it|that|this) for me[.!? ]*$/i.test(text.trim()) ? (current && !looked ? { user: current.text } : turns.findLast((t) => !goesOn(t.user))) : undefined;
    if (before) {
      preset = [{ tool: 'agent.do', args: { goal: `${before.user.slice(0, 1000)}\n(Do it for me now, do not only explain it.)` } }];
      lastAsked = { text: before.user, at: Date.now() };
    }
    if (savesThat(text) && turns.length) preset = [{ tool: 'agent.do', args: { goal: `${text}\n(that = what you answered just before)${/\blists?\b/i.test(text) ? '\nWrite it new as a list: one item on each line, only the items, no sentence, no introduction. Do not use $env:STICK_THAT.' : ''}` } }];
    // "Second", "open the third one": from the list he showed last.
    const nth = lastResults.length > 1 && /^(?:(?:open|play|show|the|me|please) )*(?:first|second|third|fourth|fifth|last|\d(?:st|nd|rd|th))(?: one)?(?: please)?[.! ]*$/i.test(text.trim()) ? parsePick(text, lastResults) : null;
    const after = typeof nth === 'number' && lastResults[nth] ? followUp(lastResults[nth]) : null;
    if (after) preset = [{ ...after, args: after.args.ref === '$prev' ? { ref: lastResults[nth as number].id } : after.args }];
    const app = preset ? undefined : /^(?:(?:hey|ok|couch|stick|please|can you)[ ,]+)*(?:open (?:up )?(?:chrome|edge|firefox|(?:my |the |a )?browser) and )?(?:open|launch|start|go to)(?: up)? (.{2,40}?)(?:\.com)?(?: please| for me)?[.! ]*$/i.exec(text)?.[1];
    if (app && (knowsApp(app) || (!/^https:/i.test(app) && siteUrl(app)))) preset = [{ tool: 'app.launch', args: { name: app } }];
    const job = preset ? null : appJob(text);
    if (job && knowsApp(job)) preset = [{ tool: 'agent.do', args: { goal: text.slice(0, 4000) } }];
    preset ??= quickSteps(text);
    const quick = preset ? null : parseQuickPower(text);
    const r = quick && resolveDevice(quick.device);
    if (quick && r && (r.kind === 'one' || r.kind === 'group')) {
      const device = r.kind === 'one' ? r.device.name : quick.device;
      if ((r.kind === 'one' ? r.device.capabilities : r.devices[0].capabilities).includes('power'))
        preset = [{ tool: 'device.set', args: { device, capability: 'power', value: quick.on } }];
    }
    // "close the light" with no light: answer now instead of a slow brain call that ends in "don't know that one".
    if (quick && r?.kind === 'unknown' && /\b(lights?|lamps?|bulbs?|leds?|led lights?|fans?|ac|tv|plugs?|heater)\b/.test(quick.device)) {
      const say = noDeviceLine(quick.device);
      ui.say(say);
      turns.push({ user: text.slice(0, 300), reply: say });
      if (turns.length > 5) turns.shift();
      return ui.idle();
    }
  }
  // He works in the background, so a second wish waits its turn. A correction ("no, I meant...") replaces the task.
  if (handsFull && !taught) {
    ui.say(line('queued'));
    return later(() => request(text, stalled, preset, true));
  }
  if (current) {
    const old = current;
    current = null;
    clearPending();
    old.abort.abort();
    if (old.text !== text) ui.progress(`Left "${old.text.slice(0, 60)}" for this`);
    old.run.cancel();
    drop(old.requestId);
  }
  const requestId = randomUUID();
  const abort = new AbortController();
  signals.set(requestId, abort.signal);
  const cur: Current = { own, text, requestId, abort, trace: null, run: new Run(row) };
  current = cur;
  givenByUser(wish); // here, not for a wish that only waits in line: the running job still types its own numbers
  const r = await requestTrace(null, (ref) => {
    cur.trace = ref;
    return cur.run.start({ requestId, text: wish, stalled, preset } as S); // listen fills in the rest
  });
  await settle(requestId, r);
}

let queue: Promise<unknown> = Promise.resolve();
let waiting = 0; // goes up when Stop clears the line
let handsFull = 0; // tasks of the agent loop, also a stopped one that still puts things down

/** He has one pair of hands: this one starts when everything before it is done. */
function later(job: () => Promise<unknown>, keep = false) {
  const mine = waiting;
  const run = queue.then(async () => {
    // handsFull too: a request that starts before that is put in line again, behind itself, and he waits for ever.
    while (current || handsFull) await new Promise((r) => setTimeout(r, 300));
    if (keep || mine === waiting) await job();
  });
  queue = run.catch(() => undefined);
  return run;
}

/** The address of a scheduled step was judged by their own words when they planned it. The label alone may not name the site. */
const asPlanned = (step: Step, label: string) => `${label} ${typeof step.args.url === 'string' ? step.args.url : ''}`;

/** A schedule fired. It runs like any request, so Stop works on it, and it waits its turn: he has one pair of hands. */
export function runScheduled(step: Step, label: string) {
  if (judgeStep(step, { userText: asPlanned(step, label), deviceKind: kindOf(step), full: rt.full() }).mode !== 'auto') return note(label, 'failed'), ui.say(`I skipped "${label.slice(0, 60)}", it needs your Yes. Ask me for it now.`);
  return later(() => ((planned = label), request(label, false, [step]).finally(() => (planned = ''))), true);
}
