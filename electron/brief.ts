// "Brief me": what is on today, and what happened since the last briefing. Plain code that counts, no AI, so nothing can be made up.
//
// briefing() at the end turns the facts into one spoken line and a card. Everything above it only collects them.
// No Electron imports, so test/brief.test.ts can try every kind of day.
import { readdir, stat } from 'node:fs/promises';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { isInside } from './policy';
import { hide } from './private';
import { rt } from './tools/rt';
import { weather } from './tools/serp';

const DAY = 86_400_000;
// late = it was due while he was off. at = when he noticed, due = when it should have been.
const Log = z.object({ at: z.number(), due: z.number().optional(), what: z.string(), how: z.enum(['done', 'failed', 'late']) });
type Entry = z.infer<typeof Log>;
/** Kept in brief.json. last: the last briefing. from: where that one started, so asking twice on one day tells the same. */
const State = z.object({ last: z.number(), from: z.number(), log: z.array(Log) });
let state: z.infer<typeof State> = { last: 0, from: 0, log: [] };

const file = () => join(rt.userData, 'brief.json');
function save() {
  if (!rt.userData) return; // tests
  try {
    writeFileSync(file(), JSON.stringify(state));
  } catch {
    // disk full: then only until the restart
  }
}
export function loadBrief() {
  try {
    state = State.parse(JSON.parse(readFileSync(file(), 'utf8')));
  } catch {
    // none yet
  }
}
export const forgetBrief = () => void ((state = { last: 0, from: 0, log: [] }), rmSync(file(), { force: true }));

/** A job is over, or something was due while he was off. The newest result of the same request is the one that counts. */
export function note(what: string, how: Entry['how'], due?: number) {
  const short = hide(what.split('\n')[0].trim()).slice(0, 120);
  const now = Date.now();
  state.log = [...state.log.filter((e) => now - e.at < 7 * DAY && (e.what !== short || (e.how === 'late') !== (how === 'late'))), { at: now, due, what: short, how }].slice(-50);
  save();
}

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
const since = (now: number) => (sameDay(state.last, now) ? state.from : Math.max(state.last || now - DAY, now - 7 * DAY));
const midnight = (now: number) => new Date(now).setHours(24, 0, 0, 0);

type Planned = { what: string; at: number };
/** Is there anything worth a balloon? New downloads alone are not. */
export const hasNews = (planned: Planned[], now = Date.now()) => !sameDay(state.last, now) && (planned.some((p) => p.at < midnight(now)) || state.log.some((e) => e.at >= since(now)));

const HEY = "(?:(?:hey|hi|ok|okay|so|and|please|stick|couch|can you|could you|now|good morning|morning) )*";
const ASKS = new RegExp(
  `^${HEY}(?:brief me(?: on (?:my day|today))?|(?:give me )?(?:a |the |my )?(?:(?:quick|short|daily|morning) )*briefing|give me (?:a |the )?(?:quick |short )?(?:rundown|summary)(?: of (?:my day|today))|catch me up|what(?: did|'?ve| have) i miss(?:ed)?|did i miss (?:anything|something)|what(?:'?s| is) (?:on|planned)(?: for)? today|what(?:'?s| is) on my plate|what do i have(?: on| planned)? today|(?:(?:give|tell) me )?(?:the )?short version(?: of today)?|(?:how does my day look|what does my day look like))(?: (?:for )?(?:today|please|stick|now|then|while i was (?:away|gone|out|off)))*$`,
);
const MAIL = '(?:calendar|e ?mails?|mails?|inbox|meetings?|appointments?|messages)';
const ASKS_MAIL = new RegExp(`^${HEY}(?:brief me on|catch me up on|did i miss) (?:my |any |the )?(?:new )?${MAIL}(?: (?:and|or) (?:my )?${MAIL})?(?: today)?$`);
/** mail: they want their calendar or mail, and hear that he cannot read those. "Brief me on the elections" is for the brain. */
export function asksBrief(text: string): 'day' | 'mail' | null {
  const t = text.toLowerCase().replace(/[’`]/g, "'").replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  return ASKS.test(t) ? 'day' : ASKS_MAIL.test(t) ? 'mail' : null;
}

/** Files that arrived in Downloads, newest first. Null = he may not look there. */
async function newFiles(dir: string, from: number): Promise<string[] | null> {
  if (!rt.settings().roots.some((r) => isInside(dir, r))) return null;
  try {
    const names = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isFile() && !/^(?:[.~]|desktop\.ini$)|\.(?:crdownload|part|partial|tmp|download|opdownload)$/i.test(e.name));
    const all = await Promise.all(names.map(async (e) => ({ name: e.name, at: (await stat(join(dir, e.name)).catch(() => null))?.birthtimeMs ?? 0 })));
    return all.filter((f) => f.at >= from).sort((a, b) => b.at - a.at).map((f) => f.name);
  } catch {
    return null;
  }
}

/** "I live in Pune", from what they told him to remember. */
export const cityIn = (told: string) => [...told.matchAll(/\bI(?:'m| am)? (?:live|stay|based) in (\p{L}[\p{L} .'-]{1,40}?)(?=\s*(?:[,;|.!]|\b(?:and|with|since|now|but)\b|$))/giu)].at(-1)?.[1] ?? null;

/** known.told: what he remembers about the user, as text. */
export async function briefMe(ask: 'day' | 'mail', planned: Planned[], downloads: string, known: { workingOn?: string; told: string }) {
  const now = Date.now();
  const from = since(now);
  const city = cityIn(known.told);
  const [files, sky] = await Promise.all([newFiles(downloads, from), city ? weather(city, AbortSignal.timeout(4000)).catch(() => null) : null]);
  state = { ...state, last: now, from };
  save();
  return briefing({ now, from, mail: ask === 'mail', planned, log: state.log.filter((e) => e.at >= from), files, workingOn: known.workingOn, weather: sky && `${city}: ${sky}` });
}

export type Facts = { now: number; from: number; mail?: boolean; planned: Planned[]; log: Entry[]; files: string[] | null; workingOn?: string; weather?: string | null };

const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
/** "5:00 PM", with the day in front when it is not today. */
const clock = (at: number, now: number) => new Date(at).toLocaleString('en-US', { ...(sameDay(at, now) ? {} : { weekday: 'short' }), hour: 'numeric', minute: '2-digit' });

/** The facts as one spoken line (25 words at most) and a card with all of it. An empty card = there is nothing to show. */
export function briefing(f: Facts): { say: string; card: string } {
  const today = f.planned.filter((p) => p.at < midnight(f.now)).sort((a, b) => a.at - b.at);
  const of = (how: Entry['how']) => f.log.filter((e) => e.how === how);
  const [late, failed, done] = [of('late').sort((a, b) => (a.due ?? a.at) - (b.due ?? b.at)), of('failed'), of('done')];
  const files = f.files ?? [];

  const news = [
    failed.length ? `${n(failed.length, 'job')} failed` : '',
    done.length ? `${failed.length ? done.length : n(done.length, 'job')} finished` : '',
    files.length ? `${n(files.length, 'new file')} in Downloads` : '',
  ].filter(Boolean).join(', ');
  const lines = (names: boolean) => [
    f.mail ? "I can't read calendars or mail." : '',
    late.length ? (names ? `Due while I was off: ${late[0].what}${late.length > 1 ? `, and ${late.length - 1} more` : ''}.` : `${late.length} due while I was off.`) : '',
    today.length ? `${n(today.length, 'thing')} today${names ? `${today.length > 1 ? ', first' : ':'} ${today[0].what}, ${clock(today[0].at, f.now)}` : ''}.` : 'Nothing planned today.',
    news && `${news}.`,
  ].filter(Boolean).join(' ');
  let say = lines(true);
  if (words(say) > 25) say = lines(false);
  const work = f.workingOn?.replace(/[.!]+$/, '');
  for (const more of [f.weather && `${f.weather}.`, work && `Last I heard you were on ${work}.`]) if (more && words(`${say} ${more}`) <= 25) say += ` ${more}`;

  const list = (title: string, xs: string[]) => (xs.length ? `${title}\n${[...xs.slice(0, 8), ...(xs.length > 8 ? [`and ${xs.length - 8} more`] : [])].map((x) => `- ${x}`).join('\n')}` : '');
  const card = [
    list('Due while I was off', late.map((e) => `${e.what} (${clock(e.due ?? e.at, f.now)})`)),
    list('Still to come today', today.map((p) => `${clock(p.at, f.now)} ${p.what}`)),
    list('Did not work', failed.map((e) => `${e.what} (${clock(e.at, f.now)})`)),
    list('Finished', done.map((e) => `${e.what} (${clock(e.at, f.now)})`)),
    list(`New in Downloads since ${clock(f.from, f.now)}`, files),
    f.weather ?? '',
    work ? `Last I heard you were on: ${work}` : '',
  ].filter(Boolean);
  return { say, card: card.length ? [...card, "Your calendar and mail are not in here. I can't read those."].join('\n') : '' };
}
