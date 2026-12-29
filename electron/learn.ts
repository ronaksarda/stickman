// How he gets better. After a job he writes down the way that worked (a recipe) or what went wrong. Before the next similar job
// he looks it up. No AI training here: it is a list in a file, and the best matching lines go into the text for the AI.
//
/** One more try after a failure is only safe when nothing was pressed or sent yet. A question to the user is not a failure. */
export const mayRetry = (goal: string, trail: string[], say: string) =>
  !say.trim().endsWith('?') && !MESSAGE.test(goal.toLowerCase()) && trail.every((s) => /^(open|read|search|look|scroll|wait|switch) /.test(`${s} `) || (s.startsWith('run ') && !/Send-|Invoke-(RestMethod|WebRequest)[^|]*-Method|Remove-|Recycle|Move-|Stop-|Restart-|winget|install|Add-Content|-Append|AppendAll|>>/i.test(s)));

// What he learned: recipes that worked, runs that failed, and rules the user taught him.
// One local JSON file, readable and wiped by "Forget me". Message text is never kept. No Electron imports.
import { hide } from './private';
import { dropKept, readKept, writeKept } from './kept';
import { join } from 'node:path';

type Recipe = { goal: string; steps: string[]; ok: number; bad: number; at: number };
type Failure = { goal: string; why: string; at: number };
/** goal = null: applies to everything ("from now on..."). */
type Lesson = { goal: string | null; text: string; at: number };
type Learned = { recipes: Recipe[]; failures: Failure[]; lessons: Lesson[] };

const empty = (): Learned => ({ recipes: [], failures: [], lessons: [] });
let file = '';
let learned = empty();

const FILE = 'learned.json';

export function initLearn(dir: string) {
  file = join(dir, FILE);
  const raw = (readKept(file) ?? {}) as Partial<Learned>;
  const list = <T>(x: T[] | undefined) => (Array.isArray(x) ? x : []).filter((e) => !!e && typeof e === 'object');
  learned = {
    recipes: list(raw.recipes).filter((r) => typeof r.goal === 'string' && Array.isArray(r.steps) && r.steps.every((s) => typeof s === 'string')),
    failures: list(raw.failures).filter((f) => typeof f.goal === 'string' && typeof f.why === 'string'),
    lessons: list(raw.lessons).filter((l) => typeof l.text === 'string' && (l.goal === null || typeof l.goal === 'string')),
  };
}

function save() {
  if (file) writeKept(file, JSON.stringify(learned, (_k, v) => (typeof v === 'string' ? hide(v) : v), 2));
}

/** "message Mom on WhatsApp saying I'm late" -> "message mom on whatsapp": the message itself is private and useless for matching. */
const MESSAGE = /^(?:(?:hey|ok|please|couch|stick|can you|could you)[ ,]+)*((?:text|message|dm|whatsapp|(?:e-?)?mail|tell|reply to) \S+)(?:.*?( (?:on|in|via|with) (?:whatsapp|gmail|outlook|telegram|signal|discord|slack|teams|instagram|messenger))\b)?/;
export const goalKey = (goal: string) =>
  goal
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    // "Text Mom on WhatsApp that I'll be late": only who and where. Everything after that can be the message.
    .replace(new RegExp(`${MESSAGE.source}.*$`), '$1$2')
    .replace(/^(.*\b(?:message|text|(?:e-?)?mail) (?:to|for) \S+) .*$/, '$1')
    .replace(/["“”].*$/, '')
    .replace(/\b((?:send|write|leave)\b.*\b(?:message|text|mail|note)|(?:write|say|mail|email|tell)(?: to)? \S+) that\b.*$/, '$1')
    .replace(/\b(saying|says?|that says|telling (him|her|them)|and tell (him|her|them)|with the (message|text))(\s.*)?$/, '')
    .replace(/:\s.*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

const STOP = new Set('a an the to in on at for of and or my me i it is this that with please can could you would open go up from by do make create draw need want put save file files folder desktop documents downloads new some called named into as'.split(' '));
// People ask for the same thing in other words.
const SAME: Record<string, string> = Object.fromEntries(['picture png jpg jpeg image images photo photos pictures pic pics', 'chart graph plot charts graphs diagram', 'melody tune song jingle beep wav', 'sum total add', 'zip compress archive', 'small smaller shrink resize half'].flatMap((l) => l.split(' ').map((w) => [w, l.split(' ')[0]])));
const words = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !STOP.has(w)).map((w) => (Object.hasOwn(SAME, w) ? SAME[w] : w)));

/** Share of the shorter goal's words found in the other one, 0..1. */
export function similar(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return 0;
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return n / Math.min(x.size, y.size);
}
const CLOSE = 0.5;

const best = <T extends { goal: string | null; at: number }>(xs: T[], key: string, n: number) =>
  xs
    .map((x) => ({ x, s: similar(x.goal ?? '', key) }))
    .filter((r) => r.s >= CLOSE)
    .sort((a, b) => b.s - a.s || b.x.at - a.x.at)
    .slice(0, n)
    .map((r) => r.x);

/** What helps with this goal: one recipe that works more often than it fails, the user's rules, and recent failures. */
export function recall(goal: string): { recipe: string[]; lessons: string[]; failures: string[] } {
  const key = goalKey(goal);
  return {
    recipe: best(learned.recipes.filter((r) => r.ok > r.bad), key, 1)[0]?.steps ?? [],
    lessons: [...learned.lessons.filter((l) => l.goal === null).slice(-10), ...best(learned.lessons.filter((l) => l.goal !== null), key, 3)].map((l) => l.text),
    failures: best(learned.failures, key, 2).map((f) => f.why),
  };
}

/** After a run. A recipe that starts failing loses its place; the way that works now replaces its steps. */
export function recordRun(goal: string, steps: string[], ok: boolean, why = '', now = Date.now()) {
  const key = goalKey(goal);
  if (!key) return;
  // A message may be written inside a command: of those only the start is kept.
  if (/\b(message|text(?! files?\b)|dm|whatsapp|e?-?mail|tell|reply|note|saying|says)\b/i.test(goal)) steps = steps.map((s) => (s.startsWith('run ') ? s.slice(0, 40) : s));
  const old = learned.recipes.find((r) => r.goal === key);
  if (ok) {
    learned.failures = learned.failures.filter((f) => f.goal !== key); // solved
    // "Save that" is something else every time, and a long wander is not a way worth repeating.
    if (!steps.length || steps.length > 10 || /\b(that|this|it|those|these)\b/i.test(goal)) return save();
    if (old) Object.assign(old, { steps: steps.slice(0, 20), ok: old.ok + 1, at: now });
    else learned.recipes.push({ goal: key, steps: steps.slice(0, 20), ok: 1, bad: 0, at: now });
  } else {
    const used = old ?? best(learned.recipes, key, 1)[0]; // the hint he followed did not hold
    if (used) used.bad++;
    learned.failures = [...learned.failures.filter((f) => f.goal !== key), { goal: key, why: why.slice(0, 160), at: now }];
  }
  learned.recipes = learned.recipes.sort((a, b) => b.at - a.at).slice(0, 200);
  learned.failures = learned.failures.slice(-100);
  save();
}

// "always open links in Edge", "from now on be brief", "next time use the work account". "never mind" is not a rule.
const RULE = /^(?:(?:hey|ok|okay|no|stick)[ ,]+)*(?:from now on|next time|in (?:the )?future|always|never(?! ?(?:mind|gonna|say never)))\b/i;
const WRONG = /^(?!no (?:problem|worries|thanks|thank|need|idea|way|rush)\b)(?:(?:no+|nope)(?=[,.!]|$| (?:i|i'm|not|it|that|thats|the|this|wrong|you|open|use|send|play|close|call|show|do)\b)|wrong(?=[,.!]|$| (?:one|file|app|tab|window|person|song|the|that|i)\b)|not that|that'?s (?:wrong|not (?:it|right|what i))|you (?:got|did|picked|opened|sent|clicked) .*wrong|i (?:meant|said)|undo that,? i)\b/i;

/**
 * Is this the user teaching him? A rule applies to everything. A correction belongs to the last request.
 * done = nothing left to do, just acknowledge. Otherwise the text is also a new request ("no, I meant the other Ana").
 */
export function learnFrom(text: string, lastGoal: string | null, now = Date.now()): { done: boolean } | null {
  const t = text.trim().replace(/\s+/g, ' ').slice(0, 200);
  if (RULE.test(t) && t.split(' ').length >= 3) {
    addLesson({ goal: null, text: t, at: now });
    return { done: true };
  }
  if (!lastGoal || !WRONG.test(t)) return null;
  const key = goalKey(lastGoal);
  const recipe = learned.recipes.find((r) => r.goal === key);
  if (recipe) recipe.bad++;
  const more = t.replace(/^(?:no+|nope|wrong|not that(?: one)?|that'?s (?:wrong|not (?:it|right)))[ ,.!]*/i, '').trim();
  // "The other one" is true once, never a rule for next time.
  if (more && !/\bone\b/i.test(more)) addLesson({ goal: key, text: `When asked "${key}", the user corrected: ${more}`, at: now });
  else save();
  return { done: !more };
}

function addLesson(l: Lesson) {
  learned.lessons = [...learned.lessons.filter((x) => x.text.toLowerCase() !== l.text.toLowerCase()), l].slice(-60);
  save();
}

/** Plain list for the "What I learned" card. */
export function learnedSummary(): string {
  const rules = learned.lessons.map((l) => `- ${l.text}`);
  const how = learned.recipes.filter((r) => r.ok > r.bad).slice(0, 15).map((r) => `- ${r.goal}: ${r.steps.map((s) => (s.length > 80 ? `${s.slice(0, 80)}…` : s)).join(', ')} (worked ${r.ok}x)`);
  const bad = learned.failures.slice(-5).map((f) => `- ${f.goal}: ${f.why}`);
  return [rules.length && `Rules you taught me\n${rules.join('\n')}`, how.length && `Things I know how to do\n${how.join('\n')}`, bad.length && `Still working on\n${bad.join('\n')}`].filter(Boolean).join('\n\n') || 'Nothing yet. Ask me to do something, and correct me when I get it wrong.';
}

export function forgetLearned() {
  learned = empty();
  if (file) dropKept(file);
}
