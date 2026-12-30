// The real Mastra workflow with suspend/resume; brain, drive and tools are fakes.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Step } from '../electron/policy';

vi.mock('electron', () => ({ app: { getPath: () => '.', on: () => undefined }, screen: {} }));
vi.mock('../electron/drive', () => ({
  Cancelled: class extends Error {},
  errand: async (_t: unknown, action: () => unknown) => {
    await action();
  },
}));

const plans: { steps: Step[]; reply: string }[] = [];
vi.mock('../electron/gemma', async (orig) => ({
  ...(await orig<typeof import('../electron/gemma')>()),
  plan: async () => {
    const p = plans.shift()!;
    return { ok: true, plan: { steps: p.steps, clarify: null, reply: p.reply }, ms: 1 };
  },
}));

const calls: { tool: string; args: Record<string, unknown>; prev: unknown }[] = [];
const files = [1, 2, 3].map((n) => ({ id: `r${n}`, kind: 'file', title: `budget ${n}.xlsx`, detail: 'Documents', data: { path: `C:\\x\\budget ${n}.xlsx` } }));
const fp = vi.hoisted(() => ({ size: '10 KB' }));
vi.mock('../electron/tools', () => {
  const rec = (tool: string) => async (args: Record<string, unknown>, ctx: { prev: unknown }) => {
    calls.push({ tool, args, prev: ctx.prev });
    return tool === 'file.search' ? { items: files } : { say: `${tool} done` };
  };
  const tools: Record<string, unknown> = new Proxy({} as Record<string, unknown>, { get: (t, name: string) => t[name] ?? { run: rec(name) } });
  (tools as Record<string, unknown>)['file.copy'] = { run: rec('file.copy'), prepare: async () => ({ action: 'Copy file', source: 'a', dest: 'b', size: fp.size, fingerprint: async () => fp.size }) };
  return { tools };
});
vi.mock('../electron/tools/devices', () => ({ deviceKindOf: () => undefined, kindOf: () => undefined }));
vi.mock('../electron/trace', () => ({ captureError: () => undefined, requestTrace: (_r: unknown, fn: (r: object) => unknown) => fn({}), span: (_n: string, _o: string, fn: () => unknown) => fn() }));
vi.mock('../electron/memory', () => ({ profileSummary: () => '', recallGraph: () => [], recordHabit: async () => false, rememberEdge: () => undefined }));

const wf = await import('../electron/workflow');
const { rt } = await import('../electron/tools/rt');
const { recall } = await import('../electron/learn');
rt.settings = () => ({ speakFileNames: false, sendFileNames: false }) as never;
const said: string[] = [];
const confirms: string[] = [];
const offered: string[] = [];
const rated: boolean[] = [];
wf.initWorkflow({
  say: (t) => said.push(t),
  progress: () => undefined,
  thinking: () => undefined,
  idle: () => undefined,
  sulk: () => undefined,
  cards: () => undefined,
  card: () => undefined,
  confirm: (id) => confirms.push(id),
  closeConfirm: () => undefined,
  showTarget: () => undefined,
  offerShortcut: () => undefined,
  chips: (tool) => offered.push(tool),
  rated: (ok) => rated.push(ok),
});
const tick = () => new Promise((r) => setTimeout(r, 50));

beforeEach(() => {
  calls.length = 0;
  said.length = 0;
  confirms.length = 0;
});

describe('the small buttons after an answer', () => {
  const agent = (goal: string) => ({ steps: [{ tool: 'agent.do' as const, args: { goal } }], reply: '' });

  it('"Right" is silent, and only counts right after a job', async () => {
    plans.push(agent('x'));
    await wf.request('rename my holiday folder');
    expect(offered.at(-1)).toBe('agent.do');
    said.length = 0;
    await wf.request('Right');
    expect([rated.at(-1), said]).toEqual([true, []]);
    plans.push({ steps: [], reply: 'Right what?' });
    await wf.request('right');
    expect(said).toEqual(['Right what?']);
  });

  it('"Not right": the next words are the correction, whatever they start with', async () => {
    plans.push(agent('x'));
    await wf.request('write a birthday line for Mom');
    await wf.request('Not right');
    expect([rated.at(-1), said.at(-1)]).toEqual([false, "Okay, let's fix it. What should be different?"]);
    plans.push(agent('again'));
    await wf.request('make it capital letters');
    expect(recall('write a birthday line for Mom').lessons.join()).toContain('make it capital letters');
    await wf.request('Not right');
    await wf.request('never mind');
    expect(said.at(-1)).toBe("Okay, we'll leave it.");
  });

  it('"Do it for me" is the question from before as a job, and nothing for a tray click', async () => {
    await wf.request('how do I add a page number on this screen?', false, null);
    expect(calls.at(-1)?.tool).toBe('screen.look');
    await wf.request('And then?');
    await wf.request('Do it for me');
    expect(calls.at(-1)?.tool).toBe('agent.do');
    expect(calls.at(-1)?.args.goal).toMatch(/^how do I add a page number/);
    const n = offered.length;
    await wf.request('tray', false, [{ tool: 'agent.do', args: { goal: 'x' } }]);
    expect(offered).toHaveLength(n);
  });
});

it('a total of their file that the planner made up is worked out instead of said', async () => {
  plans.push({ steps: [], reply: 'The total is 9,999.' }, { steps: [], reply: 'About 1,428 million people.' });
  await wf.request('what is the total in my sales file?');
  expect(calls.at(-1)?.tool).toBe('agent.do');
  expect(said.join()).not.toContain('9,999');
  await wf.request('how many people live in India?');
  expect(said.at(-1)).toContain('1,428');
});

it('a question about what he built is no order to change it', async () => {
  const change = () => ({ steps: [{ tool: 'code.change' as const, args: { what: 'x' } }], reply: '' });
  plans.push(change(), change());
  await wf.request('why does the snake not turn?');
  expect(calls.at(-1)?.tool).toBe('agent.do');
  await wf.request('can the title be blue?');
  expect(calls.at(-1)?.tool).not.toBe('screen.look');
});

describe('his question about the day', () => {
  const meeting = () => ({ steps: [{ tool: 'calendar.add' as const, args: { title: 'Meeting', start: '2027-01-01T10:00', minutes: 60 } }], reply: '' });
  it.each(["I don't know yet, forget it", 'text Dad that dinner is ready', 'sort my downloads'])('"%s" is no answer: no meeting at a time nobody said', async (words) => {
    plans.push(meeting());
    await wf.request('set up a meeting with Mom');
    expect(said.at(-1)).toBe('Which day, and what time?');
    await wf.request(words);
    expect(calls.map((c) => c.tool)).not.toContain('calendar.add');
  });
  it('is gone after "stop", so the next wish is a new one', async () => {
    plans.push(meeting());
    await wf.request('set up a meeting with Mom');
    await wf.request('stop');
    plans.push(meeting());
    await wf.request('the one on the left');
    expect(said.at(-1)).toBe('Which day, and what time?');
  });
  it('still takes a day', async () => {
    plans.push(meeting(), meeting());
    await wf.request('set up a meeting with Mom');
    await wf.request('Friday at 3pm');
    expect(calls.map((c) => c.tool)).toContain('calendar.add');
  });
});

describe('couch-request workflow', () => {
  it('several matches: a list and no quiz; "second" opens the second', async () => {
    plans.push({ steps: [{ tool: 'file.search', args: { keywords: ['budget'], nameHints: [], extensions: [], modifiedAfter: null, modifiedBefore: null, folderHint: null } }], reply: 'Ugh.' });
    await wf.request('find the budget spreadsheet');
    expect(calls.map((c) => c.tool)).toEqual(['file.search']);
    await wf.request('second');
    await tick();
    expect(calls.map((c) => c.tool)).toEqual(['file.search', 'file.open']);
    expect(calls[1].args).toEqual({ ref: 'r2' });
    expect(said).not.toContain('Found a few. Pick one.');
  });

  it('opens the best match right away; asks which one only before changing something', async () => {
    const find = { tool: 'file.search' as const, args: {} };
    plans.push({ steps: [find, { tool: 'file.open', args: { ref: '$prev' } }], reply: 'k' });
    await wf.request('open the budget');
    expect(calls.map((c) => c.tool)).toEqual(['file.search', 'file.open']);
    plans.push({ steps: [find, { tool: 'file.delete', args: { ref: '$prev' } }], reply: 'k' });
    await wf.request('delete the budget');
    expect(calls.map((c) => c.tool)).toEqual(['file.search', 'file.open', 'file.search']);
    await wf.request('none');
    await tick();
    expect(calls).toHaveLength(3);
  });

  it('unrelated speech after a list is a new request', async () => {
    plans.push({ steps: [{ tool: 'file.search', args: {} }], reply: 'k' });
    await wf.request('find budget');
    await wf.request('take a note call the plumber');
    expect(calls.map((c) => c.tool)).toEqual(['file.search', 'note.add']);
    expect(said).not.toContain('Dropping that one. Doing this instead.'); // no chatter about switching: he just answers
  });

  it('T2 step waits for the confirm; Yes runs it once; a second tap does nothing', async () => {
    plans.push({ steps: [{ tool: 'file.copy', args: { ref: 'r1', dest: 'Desktop' } }], reply: 'k' });
    await wf.request('copy that to my desktop');
    expect(calls).toHaveLength(0);
    expect(confirms).toHaveLength(1);
    wf.answerConfirm(confirms[0], true);
    wf.answerConfirm(confirms[0], true);
    await tick();
    expect(calls.map((c) => c.tool)).toEqual(['file.copy']);
  });

  it('a spoken "yes" never approves; a spoken "no" cancels', async () => {
    plans.push({ steps: [{ tool: 'file.copy', args: { ref: 'r1', dest: 'Desktop' } }], reply: 'k' });
    await wf.request('copy that to my desktop');
    await wf.request('yes');
    await tick();
    expect(calls).toHaveLength(0);
    expect(said).toContain('Please tap Yes yourself. That way nobody else can say it.');
    await wf.request('no');
    await tick();
    wf.answerConfirm(confirms[0], true); // a late tap after the No does nothing
    await tick();
    expect(calls).toHaveLength(0);
  });

  it('No means nothing runs', async () => {
    plans.push({ steps: [{ tool: 'file.copy', args: { ref: 'r1', dest: 'Desktop' } }], reply: 'k' });
    await wf.request('copy that to my desktop');
    wf.answerConfirm(confirms[0], false);
    await tick();
    expect(calls).toHaveLength(0);
  });

  it('file changed between plan and confirm: asks again instead of running', async () => {
    fp.size = '10 KB';
    plans.push({ steps: [{ tool: 'file.copy', args: { ref: 'r1', dest: 'Desktop' } }], reply: 'k' });
    await wf.request('copy that to my desktop');
    fp.size = '99 KB';
    wf.answerConfirm(confirms[0], true);
    await tick();
    expect(calls).toHaveLength(0);
    expect(confirms).toHaveLength(2);
    wf.answerConfirm(confirms[1], true);
    await tick();
    expect(calls.map((c) => c.tool)).toEqual(['file.copy']);
  });
});

describe('mid-task questions, stop and corrections', () => {
  const info = { action: 'Press Enter', source: 'Chat', dest: '-', size: '-' };
  const live = () => new AbortController();

  it('only a tap on the sheet on screen says yes; a spoken no says no', async () => {
    const a = wf.ask(info, live().signal);
    await wf.request('yes');
    expect(said.at(-1)).toContain('tap Yes');
    wf.answerConfirm('00000000-0000-4000-8000-000000000000', true); // some other sheet
    wf.answerConfirm(confirms.at(-1)!, true);
    expect(await a).toBe(true);
    const b = wf.ask(info, live().signal);
    await wf.request('no');
    expect(await b).toBe(false);
  });

  it('a cancelled request answers its own question with no', async () => {
    const c = live();
    const a = wf.ask(info, c.signal);
    c.abort();
    expect(await a).toBe(false);
  });

  it('stop halts the running request', async () => {
    const { tools } = await import('../electron/tools');
    let signal: AbortSignal | undefined;
    (tools as Record<string, unknown>)['agent.do'] = { run: (_a: unknown, ctx: { signal: AbortSignal }) => new Promise((_r, rej) => ((signal = ctx.signal), ctx.signal.addEventListener('abort', () => rej(new Error('aborted'))))) };
    plans.push({ steps: [{ tool: 'agent.do', args: { goal: 'x' } }], reply: '' });
    void wf.request('do a long thing in some app');
    await tick();
    expect(wf.busy()).toBe(true);
    await wf.request('stop');
    expect(signal?.aborted).toBe(true);
    expect(wf.busy()).toBe(false);
  });

  it('a scheduled task waits for the running one, and Stop reaches it', async () => {
    const { tools } = await import('../electron/tools');
    const running: AbortSignal[] = [];
    (tools as Record<string, unknown>)['agent.do'] = { run: (_a: unknown, ctx: { signal: AbortSignal }) => new Promise((_r, rej) => (running.push(ctx.signal), ctx.signal.addEventListener('abort', () => rej(new Error('aborted'))))) };
    plans.push({ steps: [{ tool: 'agent.do', args: { goal: 'first' } }], reply: '' });
    void wf.request('do a long thing in some app');
    await tick();
    void wf.runScheduled({ tool: 'agent.do', args: { goal: 'second' } }, 'nightly job');
    await tick();
    expect(running.length).toBe(1);
    await wf.stop();
    await new Promise((r) => setTimeout(r, 1200));
    expect(running.length).toBe(2);
    expect(await wf.stop()).toBe(true);
    expect(running[1].aborted).toBe(true);
  });

  it('a scheduled page opens although its label does not name the site', async () => {
    void wf.runScheduled({ tool: 'web.open', args: { url: 'https://otterfans.example/news' } }, 'morning news');
    await new Promise((r) => setTimeout(r, 400));
    expect(calls.map((c) => c.tool)).toEqual(['web.open']);
  });

  it('a second wish waits for the running task; a correction replaces it', async () => {
    const { tools } = await import('../electron/tools');
    const goals: string[] = [];
    let finish = () => undefined as void;
    (tools as Record<string, unknown>)['agent.do'] = { run: (a: { goal: string }, ctx: { signal: AbortSignal }) => new Promise((res, rej) => (goals.push(a.goal), (finish = () => res({ say: 'ok' })), ctx.signal.addEventListener('abort', () => rej(new Error('aborted'))))) };
    void wf.request('message Ana Lee that lunch is on');
    await tick();
    void wf.request('text Priya the notes');
    await tick();
    expect(goals).toEqual(['message Ana Lee that lunch is on']);
    finish();
    await new Promise((r) => setTimeout(r, 700));
    expect(goals.at(-1)).toBe('text Priya the notes');
    plans.push({ steps: [{ tool: 'agent.do', args: { goal: 'right one' } }], reply: '' });
    void wf.request('no, I meant Priya Shah');
    await tick();
    expect(goals.at(-1)).toBe('right one');
    await wf.stop();
  });

  it('a wish right after Stop runs, and the next one waits behind it', async () => {
    const { tools } = await import('../electron/tools');
    const goals: string[] = [];
    // Stopped, he still needs a moment to put things down.
    (tools as Record<string, unknown>)['agent.do'] = { run: (a: { goal: string }, ctx: { signal: AbortSignal }) => new Promise((res, rej) => (goals.push(a.goal), setTimeout(() => res({ say: 'ok' }), 900), ctx.signal.addEventListener('abort', () => setTimeout(() => rej(new Error('aborted')), 400)))) };
    void wf.request('message Mom that lunch is on');
    await tick();
    void wf.stop();
    void wf.request('text Dad the notes');
    await new Promise((r) => setTimeout(r, 900));
    void wf.request('text Mom the notes');
    await new Promise((r) => setTimeout(r, 2500));
    expect(goals).toEqual(['message Mom that lunch is on', 'text Dad the notes', 'text Mom the notes']);
  });

  it('Stop also drops a wish that waits behind a job he is still putting down', async () => {
    const { tools } = await import('../electron/tools');
    const goals: string[] = [];
    (tools as Record<string, unknown>)['agent.do'] = { run: (a: { goal: string }, ctx: { signal: AbortSignal }) => new Promise((_res, rej) => (goals.push(a.goal), ctx.signal.addEventListener('abort', () => setTimeout(() => rej(new Error('aborted')), 500)))) };
    void wf.request('message Mom that lunch is on');
    await tick();
    void wf.stop();
    void wf.request('text Dad the notes');
    await tick();
    await wf.request('stop');
    await new Promise((r) => setTimeout(r, 1300));
    expect(goals).toEqual(['message Mom that lunch is on']);
    expect(wf.waitsForUser()).toBe(false);
  });

  it('a question in the middle of a task does not count as busy, so the watch can answer it', async () => {
    const { tools } = await import('../electron/tools');
    (tools as Record<string, unknown>)['agent.do'] = { run: async (_a: unknown, ctx: { signal: AbortSignal }) => ({ say: (await wf.ask(info, ctx.signal)) ? 'sent' : 'left it' }) };
    plans.push({ steps: [{ tool: 'agent.do', args: { goal: 'x' } }], reply: '' });
    const done = wf.request('message somebody for me');
    await tick();
    expect(wf.busy()).toBe(false);
    expect(wf.answerConfirm(confirms.at(-1)!, true)).toBe('mid');
    await done;
    expect(said.at(-1)).toBe('sent');
  });

  it('a long answer goes on the card, he says the first sentence', async () => {
    plans.push({ steps: [], reply: `Recursion is a function calling itself. ${'More detail. '.repeat(30)}` });
    await wf.request('explain recursion to me please');
    expect(said.at(-1)).toBe('Recursion is a function calling itself. More detail. The rest is in the chat.');
    expect(wf.brief(`${'word '.repeat(60)}end.`).length).toBeLessThan(180);
  });

  it('opens a well-known site at once, in the browser of the user', async () => {
    for (const t of ['open youtube', 'open chrome and go to youtube', 'go to youtube.com']) {
      calls.length = 0;
      await wf.request(t);
      expect(calls.map((c) => [c.tool, c.args]), t).toEqual([['app.launch', { name: 'youtube' }]]);
    }
  });

  it('with Full control, a lookup that finds nothing becomes an agent task; without it, he just says so', async () => {
    const { tools } = await import('../electron/tools');
    const { ToolError } = await import('../electron/tools/rt');
    const box = tools as Record<string, unknown>;
    box['app.launch'] = { run: async () => { throw new ToolError("Can't find it."); } };
    box['agent.do'] = { run: async (a: { goal: string }) => ({ say: `agent: ${a.goal}` }) };
    const go = async (full: boolean) => {
      rt.full = () => full;
      plans.push({ steps: [{ tool: 'app.launch', args: { name: 'x' } }], reply: '' });
      await wf.request('open my weird little program');
      return said.at(-1);
    };
    expect(await go(false)).toBe("Can't find it.");
    expect(await go(true)).toBe('agent: open my weird little program');
    rt.full = () => false;
  });

  it('a rule is learned without running anything', async () => {
    await wf.request('from now on use Edge for links');
    expect(calls).toEqual([]);
    expect(said.length).toBe(1);
  });

  it('a short right answer to a question is not taken for an echo', async () => {
    plans.push({ steps: [], reply: 'Venus is bigger.' });
    await wf.request('which is bigger, mars or venus');
    expect(said.at(-1)).toBe('Venus is bigger.');
  });

  it('picking waits for the task, so a request from the watch stays one until the end', async () => {
    rt.full = () => true; // else the delete asks first
    plans.push({ steps: [{ tool: 'file.search', args: {} }, { tool: 'file.delete', args: { ref: '$prev' } }], reply: 'k' });
    await wf.request('delete the budget');
    let done = false;
    const { tools } = await import('../electron/tools');
    (tools as Record<string, unknown>)['file.delete'] = { run: async () => (await tick(), (done = true), { say: 'gone' }) };
    await wf.request('first');
    rt.full = () => false;
    expect(done).toBe(true);
  });

  it('"done" or a second wish while he waits for a tap does not kill the task', async () => {
    const { tools } = await import('../electron/tools');
    let cancelled = false;
    (tools as Record<string, unknown>)['agent.do'] = { run: async (_a: unknown, ctx: { signal: AbortSignal }) => (rt.working(true), ctx.signal.addEventListener('abort', () => (cancelled = true)), { say: (await wf.ask(info, ctx.signal)) ? 'sent' : 'left it' }) };
    plans.push({ steps: [{ tool: 'agent.do', args: { goal: 'x' } }], reply: '' });
    const run = wf.request('sign in for me somewhere');
    await tick();
    await wf.request('done');
    expect(said.at(-1)).toBe('Please tap Yes yourself. That way nobody else can say it.');
    void wf.request('what is the weather in Delhi');
    await tick();
    expect(cancelled).toBe(false);
    plans.push({ steps: [], reply: 'Sunny there.' });
    wf.answerConfirm(confirms.at(-1)!, true);
    await run;
    expect(said).toContain('sent');
    await new Promise((r) => setTimeout(r, 500));
    expect(said.at(-1)).toBe('Sunny there.');
  });
});
