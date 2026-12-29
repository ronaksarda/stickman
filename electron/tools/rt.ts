// What all tools share. Two things to know:
//   Outcome   what a tool gives back: something to say, a list to choose from, a card to show
//   rt        a box of helpers (say, ask, settings...). It is empty here and filled by main.ts when the app starts.
//
// Shared runtime for tools: result items, outcomes, confirm info, and the few app hooks tools need.
import type { Target } from '../drive';
import type { LineKind } from '../persona';
import type { Prop } from '../preload';
import type { Settings } from '../settings';
import { isRef, type Step } from '../policy';

export type ItemKind = 'file' | 'link' | 'video' | 'song' | 'device' | 'found' | 'schedule' | 'app';

/** One entry of a result set. Labels are untrusted data (file names, page titles, video titles, device names). */
export interface Item {
  id: string; // r1..r5
  kind: ItemKind;
  title: string;
  detail: string;
  snippet?: string;
  cloud?: boolean;
  data: Record<string, unknown>;
  /** What picking this item does when nothing else follows (e.g. the device step that was waiting on a name). */
  then?: Step;
}

export interface Outcome {
  items?: Item[];
  /** A clear winner among items: no pick needed. */
  chosen?: Item;
  say?: string;
  sayKind?: LineKind;
  /** show: the user has to read it now. Otherwise it only lands in the chat. */
  card?: { title: string; body: string; show?: boolean };
  failed?: boolean;
  /** say is a question, and the task goes on with the answer. */
  asks?: boolean;
  /** The user said no on the way: not done, and not failed. */
  declined?: boolean;
  /** He said all of it while he worked: nothing more to say. */
  said?: boolean;
}

export interface ConfirmInfo {
  action: string;
  source: string;
  dest: string;
  size: string;
  /** Optional preview (data URL) shown on the sheet: the screenshot that would be sent. */
  image?: string;
  /** What a command is for, in the words of the AI. The command itself is always there to look at. */
  why?: string;
  /** Paths, sizes, targets as of now. Recomputed at confirm time; any change means ask again. */
  fingerprint: () => Promise<string>;
}

export interface Ctx {
  requestId: string;
  userText: string;
  signal: AbortSignal;
  prev: Item | null;
  last: Item[];
  /** What he answered to the request before this one. */
  earlier?: string;
  /** The last requests and answers, short, for "the same as yesterday but for March". */
  recent?: string;
}

export class ToolError extends Error {
  constructor(readonly line: string, readonly kind: LineKind = 'error') {
    super(line);
  }
}

export interface Tool<A = Record<string, unknown>> {
  run(args: A, ctx: Ctx): Promise<Outcome>;
  prepare?(args: A, ctx: Ctx): Promise<ConfirmInfo>;
  target?(args: A, ctx: Ctx): Target | null;
}

export const rt = {
  userData: '',
  settings: (): Settings => {
    throw new Error('rt not ready');
  },
  /** Resolves when he has said it to the end, muted too. False: cut off. */
  say: async (_text: string): Promise<boolean> => true,
  /** Silence, now. all: also what he points at. True = there was something to end. */
  hush: (_all?: boolean) => false as boolean,
  /** Set while he waits for the user to do a step: "and then?" goes on with the next one. */
  next: null as (() => void) | null,
  /** A card that stays until it is closed: a reminder nobody may miss. */
  keep: (_title: string, _body: string) => undefined as void,
  progress: (_text: string) => undefined as void,
  /** Short "Click Search" note in the bubble while he works. Never spoken, never queued. */
  status: (_text: string) => undefined as void,
  /** What he holds or wears. null: nothing. */
  prop: (_prop: Prop | null) => undefined as void,
  /** Ask for a tap on Yes in the middle of a tool. False on No, a timeout (one minute unless ms says otherwise), or a cancelled request. */
  ask: async (_info: Omit<ConfirmInfo, 'fingerprint'>, _signal: AbortSignal, _more?: { say?: string; ms?: number }): Promise<boolean> => false,
  /** Keep the couch above overlays it created. */
  raise: () => undefined as void,
  /** Place the dialogue again (a video started: it must not cover the player). */
  redock: () => undefined as void,
  /** The agent loop is using the mouse: only the Stop button and the Yes/No buttons of the dialogue take clicks. */
  working: (_on: boolean) => undefined as void,
  /** Leave his own windows out of the next screenshot. */
  hideFromShots: (_on: boolean) => undefined as void,
  /** Full control is on, and this request did not come from the watch. */
  full: () => false as boolean,
  /** This request came from the watch. */
  watch: () => false as boolean,
  /** Run a step that a schedule fired. */
  runScheduled: async (_step: Step, _label: string): Promise<void> => undefined,
};

export function ref(r: unknown, ctx: Ctx): Item {
  const it = r === '$prev' ? ctx.prev : isRef(r) ? ctx.last[Number(String(r).slice(1)) - 1] : undefined;
  if (!it) throw new ToolError('Which one do you mean? Please say its name.', 'clarify');
  return it;
}

export const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(1)} GB`);
export const fmtDate = (ms: number) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
export const ids = <T extends Omit<Item, 'id'>>(xs: T[]): (T & { id: string })[] => xs.slice(0, 5).map((x, i) => ({ ...x, id: `r${i + 1}` }));
