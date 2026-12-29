// He gets to know you, slowly. After you have not used him for a while he shows one short question, and remembers the answer.
// Clippy was hated for speaking up all the time, so the rules here are strict. shouldAsk is the whole list of them.
//
// He never says a question out loud, he only shows it. No answer is fine. Ignored twice: he waits a week.
// No Electron imports, so test/curious.test.ts can try every rule without waiting for a day.
import { asksBrief } from './brief';
import { parseQuickPower, quickSteps } from './policy';
import { line, smallTalk } from './persona';

/** id: the name under which memory.ts keeps the answer. again: ask once more after this many days. */
type Question = { id: string; ask: string; again?: number };
// Add your own here: one line is enough.
export const QUESTIONS: Question[] = [
  { id: 'name', ask: 'What should I call you?' },
  { id: 'working on', ask: 'What are you working on these days?', again: 21 },
  { id: 'uses this PC for', ask: 'What do you mostly use this PC for?' },
  { id: 'music for focus', ask: 'What do you like to listen to while you work?' },
  { id: 'first app of the day', ask: 'Which app do you open first in the morning?' },
  { id: 'annoyed by', ask: 'What on this PC annoys you that I could do for you?' },
  { id: 'free time', ask: 'What do you do when you are not on this PC?' },
  { id: 'answers', ask: 'Do you like my answers short, or with more detail?' },
];

/** His own offer, instead of a question, on a day that has something to tell. */
export const OFFER: Question = { id: 'brief', ask: 'Want the short version of today?' };

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
export const QUIET_MS = 45 * MIN; // not used for this long: "some time"
export const OPEN_MS = 5 * MIN; // this long he takes what you say as the answer

/** Kept in curious.json. asked: when each question was shown. ignored: how many in a row got no answer. */
/** jobs: how many "Right / Not right" in a row nobody touched. jobAt: when the last one was shown. */
export type State = { asked: Record<string, number>; last: number; ignored: number; jobs?: number; jobAt?: number };
export const fresh = (): State => ({ asked: {}, last: 0, ignored: 0, jobs: 0, jobAt: 0 });

/** The two small buttons after an answer, by the last thing he did. Tapping one is the same as typing it. */
const CHIPS: Record<string, string[]> = {
  'screen.look': ['And then?', 'Do it for me'],
  'code.write': ['Make it prettier', 'Make it harder'],
  'code.change': ['Make it prettier', 'Make it harder'],
  'folder.sort': ['Undo the sort'],
  'agent.do': ['Right', 'Not right'],
};
export function chipsFor(tool: string, s: State, now = Date.now()): string[] {
  if (tool === 'agent.do' && (s.jobs ?? 0) >= 3 && now - (s.jobAt ?? 0) < 7 * DAY) return []; // ignored three times: a week of peace
  return CHIPS[tool] ?? [];
}
/** "Right / Not right" was shown once more. Touching one sets jobs back to 0. */
export const jobShown = (s: State, now = Date.now()): State => ({ ...s, jobs: now - (s.jobAt ?? 0) > 7 * DAY ? 1 : (s.jobs ?? 0) + 1, jobAt: now });

/** Whole numbers and dates only, whatever is in the file. */
export function readState(raw: unknown): State {
  const r = (raw ?? {}) as Partial<State>;
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  return { asked: Object.fromEntries(Object.entries(r.asked ?? {}).filter(([, v]) => num(v))), last: num(r.last), ignored: num(r.ignored), jobs: num(r.jobs), jobAt: num(r.jobAt) };
}

/** usedAt: when you last asked him for something, or when he started. away: ms since you touched mouse or keyboard. news: there is something to brief you on. */
export function shouldAsk(s: State, now: number, usedAt: number, away: number, known: Record<string, string>, news = false): Question | null {
  if (now - usedAt < QUIET_MS) return null; // you are using him, or just started the PC
  if (away > MIN) return null; // nobody is there to read it
  if (now - s.last < (s.ignored >= 2 ? 7 * DAY : DAY)) return null; // once a day, once a week when you do not care
  if (news && !(s.asked[OFFER.id] && s.asked[OFFER.id] >= s.last)) return OFFER; // not twice in a row: the small questions get their turn
  return (
    QUESTIONS.find((q) => !known[q.id] && now - (s.asked[q.id] ?? 0) > 30 * DAY) ?? // new to him, and not ignored lately
    QUESTIONS.find((q) => q.again && known[q.id] && now - (s.asked[q.id] ?? 0) > q.again * DAY) ??
    null
  );
}

export type Reply = { kind: 'answer'; text: string } | { kind: 'skip' } | { kind: 'private' } | { kind: 'request' };
const ORDER = /^(?:(?:hey|ok|okay|please|stick|couch|now|and|can you|could you|will you|would you|i want you to|i need you to)[ ,]+)*(?:open|close|play|pause|resume|stop|start|launch|show|find|search|look|google|send|text|message|mail|email|write|make|create|build|add|set|turn|switch|go to|remind|schedule|cancel|undo|delete|move|copy|sort|organi[sz]e|clean|download|install|run|check|read|tell|give|take|put|lock|mute|unmute|volume|dim|scroll|type|click|press|help|remember|forget|call me (?:back|later|a )|translate|summari[sz]e|explain|calculate|convert|book|order|buy|draft|reply|save|rename|fix|change|update|ask me|next|previous|bring|shut|quit|exit|restart|louder|quieter|lights?|sleep|unlock|zoom|refresh|reload|maximi[sz]e|minimi[sz]e|louder|describe|compare|count|see|watch|listen|start|log)\b/i;
const NO = /^(?:no+|nope|nah|skip|pass|not now|later|maybe later|never ?mind|none of your business|no thanks?(?: you)?|i (?:don'?t|do not) (?:know|want to (?:say|answer|tell you))|leave me alone|go away)[ .!]*$/i;
const YES = /^(?:(?:yes|yeah|yep|yup|sure|ok|okay|please|go ahead|go on|do it|haan?|why not|tell me|let'?s hear it)[ ,.!]*)+$/i;

/** Never kept, whatever the question was. */
const PRIVATE = /\b(?:pass ?(?:word|code|phrase)|pin|otp|cvv|(?:card|account|phone|aadhaa?r|pan) (?:number|no)|aadhaa?r)\b|\d(?:[ -]?\d){5,}/i;

/** While a question is open: is this the answer, a no, or something else he should do? In doubt it is a request, and that is just done. */
export function readReply(id: string, text: string): Reply {
  const t = text.trim();
  if (NO.test(t)) return { kind: 'skip' };
  if (id === OFFER.id) return asksBrief(t) || YES.test(t) ? { kind: 'answer', text: t } : { kind: 'request' };
  if (PRIVATE.test(t)) return { kind: 'private' };
  if (asksBrief(t)) return { kind: 'request' };
  if (t.includes('?') || /^(?:what|who|where|when|why|how|which|is|are|do|does|did|can|could|will|would)\b/i.test(t) || ORDER.test(t) || parseQuickPower(t) || quickSteps(t)) return { kind: 'request' };
  if (id === 'name') {
    const name = nameIn(t);
    return name ? { kind: 'answer', text: name } : { kind: 'request' };
  }
  return smallTalk(t) || /^(?:thanks?|thank you|sorry|cheers)\b/i.test(t) ? { kind: 'request' } : { kind: 'answer', text: t.replace(/\s+/g, ' ').replace(/^(?:well|so|oh|um)[ ,]+/i, '').replace(/^(?:i'?m|i am) (?:currently |mostly |still )?(?:working on|building|making|doing) /i, '').slice(0, 160) };
}

/** "My name is Mom", "call me Dad", or just "Dad". Null when it does not look like a name. */
export function nameIn(text: string): string | null {
  const t = text.trim().replace(/[.!]+$/, '').replace(/^(?:(?:hey|ok|okay|stick|well|oh)[ ,]+)*(?:(?:you can |just |please )*call me|my name is|my name's|i am called|i'm|i am|it's|it is)\s+/i, '');
  if (/^(?:an?|the|back|later|when|at|in|on|if|tomorrow|not|so|very|fine|good|ok|okay|here|busy|tired|sorry|done|yes|yeah|sure|nothing|nobody|cool|thanks|tonight|today|after|before|asap|now|soon|again|this|next|every|once|by|please|old|crazy)\b/i.test(t)) return null;
  return /^\p{L}[\p{L}\p{M}.'-]{0,24}(?: \p{L}[\p{L}\p{M}.'-]{0,24}){0,2}$/u.test(t) ? t[0].toUpperCase() + t.slice(1) : null;
}

/** The first thing he says when he starts. He shows that he knows you, in one line. */
export function welcome(known: Record<string, string>, now = new Date()): string {
  const h = now.getHours();
  const hello = `${h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 17 ? 'Hello' : 'Good evening'}${known.name ? `, ${known.name}` : ''}.`;
  const work = known['working on'];
  return work && work.length <= 60 ? `${hello} Last I heard you were on ${work.replace(/[.!]+$/, '')}. Need a hand?` : `${hello} ${line('hello', { hour: h, day: now.getDay() })}`;
}
