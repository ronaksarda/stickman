// Timers and reminders. Every five seconds tick() looks if something is due. That simple.
//
// Timers and schedules, persisted in userData/schedules.json. They survive restarts; overdue ones fire at once.
import { Notification } from 'electron';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { NOT_SAVED, readKept, writeKept } from '../kept';
import { catalog, checkScheduledStep, type Step, type ToolName } from '../policy';
import { note } from '../brief';
import { line } from '../persona';
import { hide } from '../private';
import { fmtDate, ids, rt, ToolError, type Tool } from './rt';

const Entry = z.object({ id: z.string(), label: z.string(), at: z.number().min(0), repeat: z.enum(['none', 'daily', 'weekdays', 'weekly']), step: z.object({ tool: z.enum(Object.keys(catalog) as [ToolName, ...ToolName[]]), args: z.record(z.string(), z.unknown()) }).nullable() });
type Entry = Omit<z.infer<typeof Entry>, 'step'> & { step: Step | null };
let entries: Entry[] = [];
const file = () => join(rt.userData, 'schedules.json');
const save = () => writeKept(file(), JSON.stringify(entries, (_k, v) => (typeof v === 'string' ? hide(v) : v))); // "pay with card 4242..." is not kept

function following(e: Entry): number | null {
  if (e.repeat === 'none') return null;
  const d = new Date(e.at);
  do d.setDate(d.getDate() + (e.repeat === 'weekly' ? 7 : 1));
  while (e.repeat === 'weekdays' && (d.getDay() === 0 || d.getDay() === 6));
  return d.getTime();
}
/** due: the last time it should have been. next: the first one that is still to come. */
function times(e: Entry) {
  let due = e.at;
  let n = following(e);
  for (; n && n < Date.now(); n = following({ ...e, at: n })) due = n;
  return { due, next: n };
}
const next = (e: Entry) => times(e).next;

/** due: when it should have been, only given when that is over. */
async function fire(e: Entry, due?: number) {
  const late = due !== undefined;
  if (late) note(e.label, 'late', due);
  // A reminder stays on the screen until it is closed: eight seconds are over before the tea is.
  new Notification({ title: 'Stick', body: `${e.label}${late ? ' (late: I was off)' : ''}`, timeoutType: e.step ? 'default' : 'never' }).show();
  if (!e.step) rt.keep('Reminder', `${e.label}\n${new Date(due ?? Date.now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
  rt.say(e.step ? line('schedule-fire') : `Reminder: ${e.label}.${late ? " Sorry it's late, the PC was off." : ''}`);
  if (e.step) {
    // Checked again now: Full control may have been turned off since.
    if (checkScheduledStep(e.step, undefined, rt.full())) return note(e.label, 'failed'), rt.say(`I skipped "${e.label.slice(0, 60)}", it needs your Yes. Ask me for it now.`);
    await rt.runScheduled(e.step, e.label).catch(() => undefined);
  }
}

function tick() {
  const now = Date.now();
  const due = entries.filter((e) => e.at <= now);
  if (!due.length) return;
  for (const e of due) {
    const { due: at, next: n } = times(e);
    if (n) e.at = n;
    else entries = entries.filter((x) => x !== e);
    void fire(e, now - at > 60_000 ? at : undefined); // the PC was asleep
  }
  save();
}

export function startSchedules() {
  const raw = readKept(file());
  entries = (Array.isArray(raw) ? raw : []).flatMap((x) => Entry.safeParse(x).data ?? []);
  // Something in it cannot be read: keep it aside instead of overwriting the user's schedules below.
  if (existsSync(file()) && (!Array.isArray(raw) || raw.length !== entries.length)) {
    try {
      copyFileSync(file(), `${file()}.bad-${Date.now()}`);
    } catch {
      // the disk is full: the good ones still count
    }
  }
  // Overdue after a restart: fire immediately, with a note.
  const now = Date.now();
  for (const e of entries.filter((x) => x.at <= now)) {
    const { due: at, next: n } = times(e);
    void fire(e, at);
    if (n) e.at = n;
    else entries = entries.filter((x) => x !== e);
  }
  save();
  setInterval(tick, 1000).unref();
}

function add(label: string, at: number, repeat: Entry['repeat'], step: Step | null) {
  const e = { id: randomUUID(), label, at, repeat, step };
  entries.push(e);
  return { ...e, note: save() ? '' : NOT_SAVED };
}

const when = (ms: number) => {
  if (ms - Date.now() < 59_000) return `in ${Math.max(1, Math.round((ms - Date.now()) / 1000))} seconds`;
  const mins = Math.round((ms - Date.now()) / 60_000);
  return mins < 60 ? `in ${mins} minute${mins === 1 ? '' : 's'}` : `${fmtDate(ms)} ${new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
};

export const listSchedules = () => [...entries].sort((x, y) => x.at - y.at).map((e) => ({ id: e.id, what: e.label, at: e.at, label: `${e.label} (${when(e.at)})` }));
export function cancelSchedule(id: string) {
  entries = entries.filter((e) => e.id !== id);
  save();
}

export const scheduleTools: Record<string, Tool<any>> = {
  'timer.set': {
    async run(a: { minutes: number; label: string }) {
      const e = add(a.label, Date.now() + a.minutes * 60_000, 'none', null);
      return { say: `Noted. I'll remind you ${when(e.at)}.${e.note}` };
    },
  },
  'schedule.add': {
    async run(a: { at?: string; inMinutes?: number; repeat: Entry['repeat']; label: string; step: Step | null }) {
      if (checkScheduledStep(a.step, undefined, rt.full())) throw new ToolError('That one needs your Yes each time. Ask me when you are here.', 'refuse');
      const at = a.inMinutes ? Date.now() + a.inMinutes * 60_000 : new Date(String(a.at)).getTime();
      if (!Number.isFinite(at)) throw new ToolError("I didn't get the time. When shall I do it?", 'clarify');
      // Save the parsed args: schema defaults (nameHints, extensions...) must be there when the step fires later.
      const step = a.step && { ...a.step, args: catalog[a.step.tool as ToolName].args.parse(a.step.args) as Record<string, unknown> };
      if (a.repeat === 'none' && at < Date.now() - 60_000) throw new ToolError('That time is already over. When shall I do it?', 'clarify');
      const dayOff = a.repeat === 'weekdays' && [0, 6].includes(new Date(at).getDay());
      const e = add(a.label, (at <= Date.now() || dayOff) && a.repeat !== 'none' ? (next({ id: '', label: '', at, repeat: a.repeat, step: null }) ?? at) : at, a.repeat, step);
      return { say: `Scheduled ${when(e.at)}${a.repeat !== 'none' ? `, ${a.repeat}` : ''}: ${a.label}.${e.note}` };
    },
  },
  'schedule.list': {
    async run() {
      if (!entries.length) return { say: 'Nothing planned. Enjoy the quiet.' };
      const items = ids([...entries].sort((x, y) => x.at - y.at).map((e) => ({ kind: 'schedule' as const, title: e.label, detail: `${when(e.at)}${e.repeat !== 'none' ? ` · ${e.repeat}` : ''}`, data: { id: e.id } })));
      return { items, say: `${entries.length} thing${entries.length === 1 ? '' : 's'} on the list.`, chosen: items[0] };
    },
  },
  'schedule.cancel': {
    async run(a: { label?: string }, ctx) {
      const words = (a.label ?? '').toLowerCase().split(/\W+/).filter((w) => w.length > 2 && !['timer', 'reminder', 'schedule', 'the'].includes(w));
      const pool = words.length ? entries.filter((e) => words.some((w) => e.label.toLowerCase().includes(w))) : entries;
      const victim = pool.findLast((e) => e.repeat === 'none') ?? pool.at(-1); // the one set last. "Cancel the timer" must not take the medicine of every day
      if (!victim) throw new ToolError(entries.length ? "I can't find that one. Ask what is scheduled to see them all." : 'Nothing is planned, so there is nothing to cancel.', 'refuse');
      if (!words.length && victim.repeat !== 'none' && /\btimer\b/i.test(ctx.userText ?? '')) throw new ToolError(`No timer is running. "${victim.label}" stays, that one repeats.`, 'refuse');
      entries = entries.filter((e) => e !== victim);
      save();
      return { say: `Cancelled "${victim.label}".` };
    },
  },
};
