// What he holds while he works: a magnifier to search, a broom to sort. Which thing, and for how long. How it looks is in src/stick.ts.
import type { Step, ToolName } from './policy';
import type { Prop } from './preload';
import { rt } from './tools/rt';

/** One line for each tool. null = done in a blink, or nothing fits. */
export const PROPS: Record<ToolName, Prop | null> = {
  'file.search': 'magnifier',
  'file.read': 'magnifier',
  'file.open': null,
  'file.reveal': null,
  'file.copy': null,
  'file.move': null,
  'file.undo': null,
  'file.delete': null,
  'note.add': null,
  'web.find': 'magnifier',
  'web.search': 'magnifier',
  'web.read': 'magnifier',
  'web.download': null,
  'web.open': null,
  'media.search': 'headphones',
  'media.play': 'headphones',
  'media.control': 'headphones',
  'screen.look': 'teacher',
  'screen.dim': null,
  'screen.brightness': null,
  'app.launch': null,
  'system.volume': 'headphones',
  'system.lock': null,
  'system.sleep': null,
  'timer.set': 'clock',
  'clipboard.copy': null,
  'schedule.add': 'clock',
  'schedule.list': 'clock',
  'schedule.cancel': 'clock',
  'device.list': null,
  'device.status': null,
  'device.set': null,
  'device.scene': null,
  'device.discover': 'magnifier',
  'device.add': null,
  'device.remove': null,
  'window.list': null,
  'window.focus': null,
  'ui.scroll': null,
  'ui.key': null,
  'dev.grep': 'magnifier',
  'dev.run': 'wrench',
  'shell.run': 'wrench',
  'agent.do': 'wrench',
  'code.write': 'builder',
  'code.change': 'builder',
  'mail.draft': 'letter',
  'calendar.add': 'clock',
  'folder.open': null,
  'folder.sort': 'broom',
  'folder.create': null,
};

const TROUBLE = /\b(?:errors?|warnings?|virus|scam|hacked|crash(?:ed|es)?|broken|frozen|stuck|pop-?ups?|not working|(?:does|is)n'?t work\w*|went wrong)\b/i;
const MESSAGE = /\b(?:send|message|reply|e-?mail)\b|\btext (?!files?\b|documents?\b)/i;
/** The same tool can be another job: an error on the screen needs a medic, a message a postman. */
export function propFor(step: Step, text: string): Prop | null {
  if (step.tool === 'screen.look' && TROUBLE.test(text)) return 'medic';
  if (step.tool === 'agent.do' && MESSAGE.test(text)) return 'letter';
  return PROPS[step.tool];
}

const LEAST = 1500; // a quick job shows too
const EXPLAINS = 8000; // the tool is over when his answer begins, and he points for this long
let want: Prop | null = null;
let shown: Prop | null = null;
let until = 0; // what is shown stays at least until then
let job = 0;
let change: NodeJS.Timeout | undefined;
let end: NodeJS.Timeout | undefined;

function show() {
  clearTimeout(change);
  if (want === shown) return;
  const left = shown ? until - Date.now() : 0;
  if (left > 0) return void (change = setTimeout(show, left));
  shown = want;
  until = Date.now() + LEAST;
  rt.prop(shown);
}

/** He holds the thing for this step until it is over. A newer step takes over. */
export async function withProp<T>(step: Step, text: string, run: () => Promise<T>): Promise<T> {
  const mine = ++job;
  const prop = propFor(step, text);
  clearTimeout(end);
  want = prop;
  show();
  let stay = 0;
  try {
    const out = await run();
    if (step.tool === 'screen.look') stay = EXPLAINS;
    return out;
  } finally {
    if (mine === job) end = setTimeout(() => ((want = null), show()), stay);
  }
}

/** Something private is on the screen or in his way: both hands over his eyes for 2 seconds. */
export function cover() {
  shown = 'blind';
  until = Date.now() + 2000;
  rt.prop(shown);
  rt.status('Not looking at the private part.');
  clearTimeout(change);
  change = setTimeout(show, 2000);
}

/** Stop: hands empty, now. */
export function dropProp() {
  job++;
  clearTimeout(end);
  want = null;
  until = 0;
  show();
}
