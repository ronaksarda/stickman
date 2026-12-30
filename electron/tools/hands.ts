// The bridge between the thinking (agent.ts) and Windows (ui.ts). "click element 12" comes in, a real click goes out.
// Two kinds of windows: a program on your PC, or his own hidden browser (browser.ts). target says which one he is in.
//
// agent.do: the agent loop wired to real Windows hands. He works in his own window behind the user's: no mouse, no focus.
// Only a few old-style controls need the window in front; then he borrows it for a moment, while the user touches nothing.
import { app, nativeImage, screen, type Rectangle, powerMonitor } from 'electron';
import { readdir, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as nap } from 'node:timers/promises';
import { HandsError, runAgent, type Hands, type Scene } from '../agent';
import * as drive from '../drive';
import { BrainError, complete, getProvider, locateOnScreen, overtake } from '../gemma';
import { SerpDown, webSearch } from './serp';
import { mayRetry, recall, recordRun } from '../learn';
import { people } from '../people';
import { COUNTS, guardPath, guardUrl, isHowTo, type SceneEl } from '../policy';
import { cover } from '../props';
import * as page from './browser';
import { findTab, goToPage, names, newTab, siteOf, windowOf } from './goto';
import { findApp, launch, listApps, siteUrl } from './local';
import { rt, ToolError, type Tool } from './rt';
import { runCommand, setThat } from './shell';
import { changedSince, copies, keepCopies } from './trace';
import { profileSummary } from '../memory';
import { blacken, isMoneyPage, isStatement } from '../private';
import { addressOf, b64, BROWSER, front, lines, onTab, pickTab, runPs, secretBoxes, stack, steer, tabs, type Tab, type Win } from './ui';
import { KEY_VK, MOD_VK, parseKeys, trimEls } from './ui-math';

type RealEl = SceneEl & { rect: Rectangle }; // physical pixels
type RealScene = Scene & { els: RealEl[] };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let target = 0; // the window he works in; 0 = the one the user is in, page.PAGE = his own hidden browser
let tab: Tab | null = null; // the tab he works in, when target is the browser of the user. The other tabs are not his
let was: Tab | null = null; // the tab that window showed before
let known = new Set<string>(); // tabs that were there before his last press
let pressed = 0;
let made = new Map<string, Tab>(); // the tabs he opened for this task, one for each website
let opens = 0; // new tabs asked for in this task, also the ones that never showed up
const MAX_TABS = 3;
let wokenUp: number[] = []; // windows that were minimised before he used them

const call = (method: string, ...args: (string | number | boolean)[]) => callUntil(undefined, method, ...args);
/** The same, and Stop ends it. */
const callUntil = (signal: AbortSignal | undefined, method: string, ...args: (string | number | boolean)[]) =>
  runPs(`[CouchWin32]::${method}(${args.map((a) => (typeof a === 'boolean' ? `$${a}` : a)).join(', ')})`, 20_000, signal);

/** A picture of his window only, also when it is covered. */
async function shot() {
  if (target === page.PAGE) {
    if ((await page.observePage([])).hidden) throw new HandsError('that is a banking page, no pictures of it');
    const jpeg = await page.shotPage();
    const [width, height] = page.pageSize();
    return { jpeg, rect: { x: 0, y: 0, width, height }, preview: nativeImage.createFromBuffer(jpeg).resize({ width: 480 }).toDataURL() };
  }
  const boxes = await secretBoxes(target);
  const raw = await call('Picture', target, 1280);
  const nl = raw.indexOf('\n');
  const [x, y, width, height] = raw.slice(0, nl).split(',').map(Number);
  let jpeg: Buffer = Buffer.from(raw.slice(nl), 'base64');
  if (boxes.length) {
    cover();
    const pic = nativeImage.createFromBuffer(jpeg);
    const size = pic.getSize();
    const k = size.width / width;
    jpeg = nativeImage.createFromBitmap(blacken(pic.toBitmap(), size.width, size.height, boxes.map((b) => ({ x: (b.x - x) * k, y: (b.y - y) * k, width: b.width * k, height: b.height * k }))), size).toJPEG(80);
  }
  return { jpeg, rect: { x, y, width, height }, preview: nativeImage.createFromBuffer(jpeg).resize({ width: 480 }).toDataURL() };
}

async function observe(signal: AbortSignal): Promise<RealScene> {
  if (target === page.PAGE) return page.observePage((await stack()).map((r) => `${r.app}: ${r.title}`));
  await keepTab(signal);
  let scene: RealScene = { hwnd: 0, app: '', title: '', windows: [], els: [] };
  // A page needs a moment to load and a browser builds its element list only after the first question.
  for (let i = 0; i < 4; i++) {
    signal.throwIfAborted();
    const rows = await stack();
    const top = rows.find((r) => r.hwnd === target) ?? front(rows);
    if (!top) return scene;
    target = top.hwnd;
    const windows = rows.filter((r) => r !== top).map((r) => `${r.app}: ${r.title}`);
    if (top.hidden || (BROWSER.test(top.app) && isMoneyPage('', await addressOf(top.hwnd).catch(() => 'bank.com')))) return { hwnd: top.hwnd, app: top.app, title: top.hidden ? top.title : 'a banking page', windows, els: [], hidden: true };
    const raw = await call('Look', target, 400, 60, i ? 600 : 200).catch((e: Error) => (e.message === 'ps-timeout' ? null : ''));
    if (raw === null) return { ...scene, hwnd: top.hwnd, app: top.app, title: top.title }; // too much to list: he looks at a picture instead
    const els = lines(raw).map(([id, type, on, foc, pw, x, y, w, h, name = '', value = '']): RealEl => ({
      id: Number(id),
      type,
      name: name.trim(),
      value: value.trim() || undefined,
      enabled: on === '1',
      focused: foc === '1',
      password: pw === '1',
      rect: { x: Number(x), y: Number(y), width: Number(w), height: Number(h) },
    }));
    scene = { hwnd: top.hwnd, app: top.app, title: top.title, windows, els: trimEls(els) };
    if (els.length >= 5 && (!BROWSER.test(top.app) || els.some((e) => e.type === 'Document'))) break;
    await sleep(400);
  }
  return scene;
}

/** Before every look and every press: his tab is the one that shows. The user may be reading another one meanwhile. */
async function keepTab(signal: AbortSignal) {
  const mine = tab;
  if (!mine?.id || target !== mine.hwnd) return;
  for (let i = 0; (await call('Keep', mine.hwnd, `'${mine.id}'`)) !== 'True'; i++) {
    signal.throwIfAborted();
    const all = await tabs([mine.hwnd]);
    const on = all.find((t) => t.on);
    // His own press opened a new tab: carry on there.
    if (on && !known.has(on.id) && Date.now() - pressed < 3000 && (await call('Theirs')) !== 'True') {
      known.add(on.id);
      tab = on;
      return void (await call('Keep', on.hwnd, `'${on.id}'`));
    }
    if (!all.some((t) => t.id === mine.id)) throw new HandsError('that tab was closed');
    if (powerMonitor.getSystemIdleTime() >= 2) {
      if (await pickTab(mine.id)) return;
    }
    if (i >= 40) throw new HandsError('you are using that browser window. Tell me when I can have the tab back');
    await sleep(500);
  }
}

/** Right before a press: which tabs are there now. One that comes after it is his doing. */
async function ready() {
  if (tab?.id) known = new Set((await tabs([tab.hwnd])).map((t) => t.id));
  pressed = Date.now();
}

/** Work in this tab from now on. */
async function enter(t: Tab, all: Tab[], user: Win | undefined) {
  tab = t;
  if (t.woken) wokenUp.push(t.hwnd);
  // A second site in the same window: the tab to give back is still the first one.
  if (was?.hwnd !== t.hwnd) was = all.find((x) => x.hwnd === t.hwnd && x.on && x.id !== t.id) ?? null;
  known = new Set([...all.map((x) => x.id), t.id]);
  return moveTo({ hwnd: t.hwnd } as Win, user);
}

const WHY: Record<string, string> = {
  gone: 'it is not there anymore',
  changed: 'it changed into something else',
  disabled: 'it is disabled',
  missed: 'the app did not choose that row. Search for the name first, or use the arrow keys',
  nochoice: 'the list has no entry with exactly that name. Click the box to see the entries',
  covered: 'another window is on top of it',
  nofocus: 'Windows would not bring that window to the front',
  busy: 'it needs the screen for a moment and the user is busy. Use another way',
  password: 'that is a password box, use do user',
  address: 'not in the address bar. Use open with the https address',
};

/** Quietly when the control allows it, otherwise with the window in front for a moment. */
async function act(signal: AbortSignal, soft: () => Promise<string>, hard: () => Promise<string>, force = false) {
  await keepTab(signal);
  signal.throwIfAborted();
  // Windows itself can refuse too (the window is gone): he looks again instead of dropping the task.
  const slip = (e: Error) => {
    signal.throwIfAborted();
    throw new HandsError(e.message === 'ps-timeout' ? 'the app did not answer' : 'Windows did not allow that');
  };
  let out = force ? 'front' : await soft().catch(slip);
  if (out === 'front') {
    signal.throwIfAborted();
    await keepTab(signal);
    out = await hard().catch(slip);
  }
  if (out !== 'ok') throw new HandsError(WHY[out] ?? 'it did not take that');
}

/** Work in this window from now on, behind whatever the user is looking at. */
async function moveTo(w: Win, user: Win | undefined): Promise<number> {
  target = w.hwnd;
  const under = user && user.hwnd !== w.hwnd ? user.hwnd : 0;
  if ((await call('Behind', w.hwnd, under)) === 'min') wokenUp.push(w.hwnd);
  return under;
}

const named = (w: Win, name: string) => `${w.title} ${w.app}`.toLowerCase().includes(name.toLowerCase());

/** The window an app just opened, or the open one it switched to. Never a window the user opened or switched to meanwhile. */
async function newcomer(before: Win[], name: string, signal: AbortSignal): Promise<Win | undefined> {
  const old = front(before);
  const his = (w: Win) => named(w, name);
  for (let i = 0; i < 40; i++) {
    signal.throwIfAborted();
    await sleep(200);
    const rows = await stack();
    const fresh = rows.filter((r) => !before.some((b) => b.hwnd === r.hwnd));
    // Under another name than expected: only a program that was not running before.
    const hit = fresh.find(his) ?? (i >= 15 ? fresh.find((r) => !before.some((b) => b.app === r.app)) : undefined);
    if (hit) return hit;
    const now = front(rows);
    if (now && now.hwnd !== old?.hwnd && named(now, name)) return now;
    // Already open under another title: Windows may refuse to bring it forward, which suits us.
    const same = i === 10 && rows.find((r) => r.title.toLowerCase().includes(name.toLowerCase()));
    if (same) return same;
  }
  return undefined;
}

/** Pressing something can open a second window of the same app: carry on there. One the user just opened is theirs. */
async function follow(before: Win[], app: string) {
  const rows = await stack();
  const fresh = rows.find((r) => r.app === app && !before.some((b) => b.hwnd === r.hwnd));
  if (!fresh || (fresh === front(rows) && (await call('Theirs')) === 'True')) return;
  const user = front(before);
  await moveTo(fresh, user?.hwnd === target ? undefined : user);
}

/** The user wrote this address themself. A machine called "printer" is not meant by "fix my printer". */
const saidHost = (asked: string, host: string) => asked.toLowerCase().split(/[\s/,;"'()?#]+|:(?=\d|\/)/).some((w) => w.replace(/[.!]+$/, '') === host) && (host.includes('.') || asked.includes(`//${host}`));
/** Send a tab that is open already to this address, instead of opening one more. */
async function reuse(t: Tab | null | undefined, url: string): Promise<Tab | null> {
  if (!t?.id || !((await onTab(t.id).catch(() => false)) || (await pickTab(t.id).catch(() => false)))) return null;
  if (!(await steer(t.hwnd, url).catch(() => false))) return null;
  await sleep(1500);
  return t;
}
/** These two save a draft by themselves or ask before it is lost, so he may use the tab of the user for another page of the site. */
const KEEPS_DRAFTS = /^(mail|calendar)\.google\.com$/;
const MEDIA = /\b(play|watch|listen|stream)\b/i;
const THEIRS = /\b(this|that|my|the|current|open) (page|tab|window|site|article|video|form)\b|\btabs?\b|\bon (my|the) screen\b|\bhere\b/i;

const hands = (signal: AbortSignal, goal: string, asked: string): Hands => ({
  observe: () => observe(signal),
  async open(name, mine) {
    if (MEDIA.test(goal)) mine = true; // his own browser is hidden and silent
    if (/^https?:/i.test(name)) {
      // Text on a page could send him to the router or to a program on this PC. Only the user can.
      const url = URL.canParse(name) && saidHost(asked, new URL(name).hostname) ? new URL(name) : await guardUrl(name).catch(() => null);
      if (!url) throw new HandsError('that is not a public web address, or it does not exist');
      name = url.href;
    }
    if (/^https?:/i.test(name) && !mine) {
      await page.go(name);
      target = page.PAGE;
      return name;
    }
    await listApps(); // installed apps win over websites with the same name
    const before = await stack();
    const user = front(before);
    // Taken before he switches anything: it says which tab they were on.
    const all = await tabs().catch(() => []);
    const place = siteOf(name);
    let site = siteUrl(name);
    let w: Win | undefined;
    let opened = name;
    let t: Tab | null = null;
    if (!site) {
      // Already open: use that window, nothing to start and nothing to wait for.
      const open = windowOf(before.filter((r) => !BROWSER.test(r.app)), name);
      if (open) {
        tab = null;
        await moveTo(open, user);
        return name;
      }
      // Installed, but not running, and they have it in a tab: the tab. Only a site that they named, never another one of their tabs.
      t = place && names(asked, place) ? await findTab(place) : null;
      const r = t ? { site: place!.url } : await findApp(name);
      if ('many' in r) throw new HandsError(`several apps match: ${r.many.slice(0, 6).map((x) => x.name).join(', ')}. Use the exact name`);
      if ('none' in r) throw new HandsError('no app with that name is installed');
      if ('site' in r) site = r.site;
      else {
        opened = r.app.name;
        await launch(r.app.path);
        w = await newcomer(before, opened, signal);
      }
    }
    let under = 0;
    if (site) {
      const at = new URL(site).host;
      t ??= await reuse(made.get(at), site);
      t ??= place && names(asked, place) ? await findTab(place) : null;
      const whole = place || !KEEPS_DRAFTS.test(at) ? null : siteOf(`https://${at}/`);
      if (!t && whole && names(asked, whole)) t = await reuse(await findTab(whole), site);
      if (!t) {
        if (opens >= MAX_TABS) throw new HandsError('you opened enough tabs for this. Work in the one you have');
        opens++;
        t = await newTab(site, signal);
        if (t) made.set(at, t);
      }
      if (t) {
        under = await enter(t, all, user);
        w = { hwnd: t.hwnd } as Win;
      } else {
        // A browser that does not show its tabs: only a window that is really new.
        w = (await stack()).find((r) => BROWSER.test(r.app) && !before.some((b) => b.hwnd === r.hwnd));
        if (w) (tab = null), (under = await moveTo(w, user));
      }
    } else if (w) (tab = null), (under = await moveTo(w, user));
    if (!w) throw new HandsError('its window did not open');
    // Fresh windows push themselves forward a little later, some more than once. If the user clicked it, it stays in front.
    for (let i = 0; under && i < 5; i++) {
      await sleep(200);
      if ((await call('Behind', w.hwnd, under)) === 'theirs') break;
    }
    return opened;
  },
  async focus(want) {
    const q = want.toLowerCase().replace(/^[\w.]+: /, '');
    const rows = await stack();
    const site = siteOf(q);
    if (site && names(asked, site)) {
      const all = await tabs().catch(() => []);
      const t = await findTab(site);
      if (t) {
        await enter(t, all, front(rows));
        return t.title;
      }
    }
    const hit = rows.find((r) => r.title.toLowerCase().includes(q) || r.app.toLowerCase().includes(want.toLowerCase()));
    if (!hit) throw new HandsError('no open window matches that');
    // What they are browsing stays theirs, unless they asked about it.
    if (BROWSER.test(hit.app)) {
      if (hit.hwnd !== tab?.hwnd && !THEIRS.test(asked)) throw new HandsError('that is the browser window of the user. Use open with the https address, it gets a tab of its own');
      if (hit.hwnd !== tab?.hwnd) {
        const all = await tabs([hit.hwnd]).catch(() => []);
        const on = all.find((t) => t.on);
        if (on) {
          await enter(on, all, front(rows)); // the page they are on, not the ones beside it
          return hit.title;
        }
      }
    } else tab = null;
    await moveTo(hit, front(rows));
    return hit.title;
  },
  async click(scene, el, button, force) {
    // In an app Windows is asked again at the press: his own list of actions may just have enabled it.
    if (scene.hwnd === page.PAGE && !el.enabled) throw new HandsError('it is disabled');
    if (scene.hwnd === page.PAGE) return page.clickPage(el, button);
    const before = await stack();
    const press = (e: SceneEl) => {
      const on = [scene.hwnd, e.id, b64(e.name), `'${button}'`] as const;
      return act(signal, () => call('BgPress', ...on), () => callUntil(signal, 'HardPress', ...on), force);
    };
    await ready();
    await press(el).catch(async (e) => {
      // Search results move while he decides. The same row, if there is exactly one, has another number now.
      if (!(e instanceof HandsError) || (e.message !== WHY.changed && e.message !== WHY.gone)) throw e;
      const same = (await observe(signal)).els.filter((x) => x.name === el.name && x.type === el.type);
      if (same.length !== 1) throw e;
      await press(same[0]);
    });
    await follow(before, scene.app);
  },
  async type(scene, el, text, clear) {
    if (scene.hwnd === page.PAGE) return page.typePage(el, text, clear);
    const on = [scene.hwnd, el?.id ?? 0, b64(el?.name ?? ''), b64(text), clear] as const;
    await act(signal, () => call('BgType', ...on), () => callUntil(signal, 'HardType', ...on));
  },
  async key(scene, keys, force) {
    let k: ReturnType<typeof parseKeys>;
    try {
      k = parseKeys(keys);
    } catch {
      throw new HandsError('unknown key');
    }
    if (scene.hwnd === page.PAGE) return page.keyPage(keys);
    const before = await stack();
    const on = [scene.hwnd, `[uint16[]]@(${k.mods.map((m) => MOD_VK[m]).join(',')})`, KEY_VK[k.key]] as const;
    await ready();
    await act(signal, () => call('BgKeys', ...on), () => callUntil(signal, 'HardKeys', ...on), force);
    await follow(before, scene.app);
  },
  async scroll(scene, dir) {
    if (scene.hwnd === page.PAGE) return page.scrollPage(dir);
    const on = [scene.hwnd, dir === 'up' ? 600 : -600] as const;
    await act(signal, () => call('BgScroll', ...on), () => callUntil(signal, 'HardScroll', ...on));
  },
  async run(command) {
    if ((await keepCopies(command)).length) kept = true;
    const r = await runCommand(command, signal);
    return { ok: r.code === 0, text: `exit code ${r.code}\n${r.out || '(no output)'}` };
  },
  search: (query) =>
    webSearch(query, signal).then((r) => r.facts, (e) => {
      if (e instanceof SerpDown) return '';
      throw e;
    }),
  async see(want) {
    await keepTab(signal);
    const pic = await shot();
    const loc = await locateOnScreen(want, pic.jpeg.toString('base64'), signal);
    if (!loc.found) return null;
    const on = [target, Math.round(pic.rect.x + (loc.x / 1000) * pic.rect.width), Math.round(pic.rect.y + (loc.y / 1000) * pic.rect.height)] as const;
    if (target === page.PAGE) return { label: loc.label, click: () => page.clickAtPage((loc.x / 1000) * pic.rect.width, (loc.y / 1000) * pic.rect.height) };
    return { label: loc.label, click: () => act(signal, () => call('BgClickAt', ...on), () => callUntil(signal, 'HardClickAt', ...on)) };
  },
  async read() {
    if (target === page.PAGE) return (await page.readPage()).replace(/\n\s*\n+/g, '\n').trim();
    await keepTab(signal);
    return Buffer.from(await call('Read', target, 300_000), 'base64').toString('utf8').replace(/\r/g, '').replace(/\n\s*\n+/g, '\n').trim();
  },
  async still(scene) {
    if (scene.hwnd === page.PAGE) return target === page.PAGE && (await page.pageTitle()) === scene.title;
    const w = (await stack()).find((r) => r.hwnd === scene.hwnd);
    return w?.title === scene.title;
  },
  /** Showing the user something is the one time the window comes to the front, and he walks over. */
  async point(el) {
    await show();
    await drive.visit(target === page.PAGE ? page.onScreen((el as RealEl).rect) : screen.screenToDipRect(null, (el as RealEl).rect));
  },
  wait: sleep,
});

const show = async () => {
  if (target === page.PAGE) page.showPage(true);
  else if (target) await call('FocusHandle', target);
};

/** A long job outlives a busy or flaky cloud brain: wait and ask again instead of dropping everything done so far. */
async function patient(system: string, user: string, signal: AbortSignal): Promise<string> {
  const t0 = Date.now();
  const onSlow = () => rt.status('Still waiting for the AI');
  for (let i = 0; ; i++) {
    try {
      return await overtake((alt) => complete(system, user, { alt, json: 'json', signal, onSlow: alt ? undefined : onSlow }));
    } catch (e) {
      const again = e instanceof BrainError && ['rate-limit', 'http', 'timeout'].includes(e.problem);
      if (!again || i >= 3 || e.hint === 'network' || (e.problem !== 'rate-limit' && Date.now() - t0 > 20_000)) throw e;
      if (e.problem === 'rate-limit') rt.status('Short pause for the free AI');
      await nap(e.problem === 'rate-limit' ? 20_000 : 1500, undefined, { signal });
    }
  }
}

/** The Windows helper and the app list take a few seconds the first time. Do that before the first request. */
export const warmUp = () => Promise.allSettled([stack(), listApps()]);

/** With OneDrive the real Desktop is not ~/Desktop: what he put there was never seen by anyone. */
const folders = () => (['desktop', 'documents', 'downloads', 'pictures'] as const).map((n) => `${n} = ${app.getPath(n)}`).join(', ');

/** The text of the PDF he made last, kept by ConvertTo-Pdf: a PDF cannot be read back. */
let kept = false;
let lastFiles: string[] = []; // what his last task made or changed
const namesStay = () => getProvider() === 'gemini' && !rt.settings().sendFileNames;
async function lastPdf(): Promise<string | undefined> {
  const dir = join(tmpdir(), 'stick-pdf-text');
  const all = await Promise.all((await readdir(dir)).map(async (f) => ({ f, at: (await stat(join(dir, f))).mtimeMs })));
  const last = all.sort((x, y) => y.at - x.at)[0];
  if (last && Date.now() - last.at < 60 * 60_000) return `${last.f.replace(/html$/, 'pdf')} was made from this HTML:\n${(await readFile(join(dir, last.f), 'utf8')).slice(0, 9000)}`;
}

/** A picture cannot be read back either: asked for a new price on a poster, he drew a bare new one. So he gets the command that drew it. */
let drawing: { command: string; at: number } | null = null;
export const drew = (command: string) => void (/new-chart|drawing\.bitmap/i.test(command) && (drawing = { command, at: Date.now() }));
export const drawingFor = (asked: string) =>
  drawing && Date.now() - drawing.at < 60 * 60_000 && /\b(?:it|that|this|poster|picture|chart|card|flyer|image)\b/i.test(asked) && /\b(?:change|make|put|add|remove|replace|write|use|bigger|smaller|instead)\b/i.test(asked) && !/\b(?:make|draw|create) (?:me )?(?:an?|another)\b/i.test(asked)
    ? `The picture you made last came from this command. To change it, run the same command again with only that one thing different:\n${drawing.command.slice(0, 8000)}`
    : undefined;

/** "Add up the invoices in the folder Invoices", "rename the photos in Goa": what is in there, looked up by our own code in a folder they allowed. It saves him three looks, and them three taps. */
export async function folderFor(asked: string): Promise<string | undefined> {
  const cloud = getProvider() === 'gemini';
  if (namesStay()) return;
  const words = asked.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !/^(the|and|for|with|from|into|desktop|documents|downloads|pictures|folder|files?|my|new)$/.test(w));
  for (const dir of (['desktop', 'documents', 'downloads', 'pictures'] as const).map((n) => app.getPath(n))) {
    const hit = (await readdir(dir, { withFileTypes: true }).catch(() => [])).find((f) => f.isDirectory() && words.includes(f.name.toLowerCase()));
    if (!hit || !(await guardPath(join(dir, hit.name), rt.settings().roots)).ok) continue;
    const path = join(dir, hit.name);
    const files = (await readdir(path, { withFileTypes: true })).filter((f) => f.isFile()).map((f) => f.name);
    const tables = files.filter((f) => /\.(csv|tsv)$/i.test(f)).slice(0, 6);
    let heads = '';
    if (tables.length && (!cloud || rt.settings().sendFileContents)) {
      const texts = await Promise.all(tables.map((f) => readFile(join(path, f), 'utf8').then((t) => t.slice(0, 2000))));
      if (texts.some(isStatement)) return;
      heads = (await runCommand(tables.map((f) => `${b64(`== ${f}`)}; Read-Table (${b64(join(path, f))}) | Select-Object -First 3 | Format-Table -AutoSize | Out-String -Width 200`).join('; '), AbortSignal.timeout(15_000)).catch(() => ({ out: '' }))).out;
    }
    return `${path} holds ${files.length} files: ${files.slice(0, 40).join(', ')}${files.length > 40 ? ', ...' : ''}${heads ? `\nLooked into already with Read-Table, no need to look again:\n${heads.slice(0, 5000)}` : ''}`;
  }
}

/** "Write an essay from my notes monsoon file": a text they name is read by our own code, like a table. */
export async function textFor(asked: string): Promise<string | undefined> {
  if (getProvider() === 'gemini' && !rt.settings().sendFileContents) return;
  const said = ` ${asked.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  for (const dir of (['desktop', 'documents', 'downloads'] as const).map((n) => app.getPath(n))) {
    const hit = (await readdir(dir).catch(() => [])).find((f) => /\.(txt|md)$/i.test(f) && f.length > 7 && said.includes(` ${f.toLowerCase().replace(/\.\w+$/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `));
    if (!hit || !(await guardPath(join(dir, hit), rt.settings().roots)).ok) continue;
    const text = await readFile(join(dir, hit), 'utf8');
    if (isStatement(text.slice(0, 4000))) return;
    // "Send file names" off: he gets the text they asked about, not what the file is called.
    return `${namesStay() ? 'A text file of theirs (its name is not shared)' : join(dir, hit)}${text.length > 6000 ? ', its first part' : ', all of it, no need to read it again'}:\n${text.slice(0, 6000)}`;
  }
}

/** "Plot my electricity use, it is in electricity.csv": the AI guessed the columns, and the chart was empty. So it gets the first lines. */
export async function dataFor(asked: string): Promise<string | undefined> {
  if (!/\b(csv|charts?|plot|graph|diagram|average|sum|totals?|column|invoices?|spent|overdue|how much|how many|per (?:customer|month|person))\b/i.test(asked) && !COUNTS.test(asked)) return;
  if (namesStay()) return;
  if (getProvider() === 'gemini' && !rt.settings().sendFileContents) return;
  const words = asked.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3 && !/^(chart|charts|plot|graph|diagram|file|make|from|with|desktop|documents|downloads|line)$/.test(w));
  for (const dir of (['desktop', 'documents', 'downloads'] as const).map((n) => app.getPath(n))) {
    const hit = (await readdir(dir).catch(() => [])).find((f) => /\.(csv|tsv)$/i.test(f) && words.some((w) => f.toLowerCase().includes(w)));
    if (!hit || !(await guardPath(join(dir, hit), rt.settings().roots)).ok) continue;
    const lines = (await readFile(join(dir, hit), 'utf8')).slice(0, 2000).split(/\r?\n/).slice(0, 5);
    if (isStatement(lines.join('\n'))) return;
    return `${join(dir, hit)}, its first lines with the real column names:\n${lines.join('\n')}`;
  }
}

export const handsTools: Record<string, Tool<any>> = {
  'agent.do': {
    /** open = a page that our own code made, to start on. The AI cannot fill it in: the list in policy.ts does not know it. */
    async run(a: { goal: string; open?: string }, ctx) {
      // Recipes are keyed on what the user said, not on how the model rephrased it.
      const asked = ctx.userText.trim().split(/\s+/).length >= 3 ? ctx.userText.trim() : a.goal;
      const goal = asked === a.goal ? a.goal : `${a.goal}\nThe user's exact words: "${asked}"`;
      setThat(ctx.earlier);
      kept = false;
      const t0 = Date.now() - 1000;
      const old = drawingFor(asked);
      const data = old ?? (await (a.goal.includes('"it" = the file') ? lastPdf() : folderFor(asked).then((d) => d ?? textFor(asked)).then((d) => d ?? dataFor(asked))).catch(() => undefined));
      let stay = 0;
      let shown = false;
      target = 0;
      tab = was = null;
      made = new Map();
      opens = 0;
      wokenUp = [];
      rt.working(true);
      try {
        // "Reply to him" is about the mail they have open, also when they do not say Gmail.
        const his = hands(ctx.signal, goal, /\b(?:e-?mails?|mails?|inbox|reply)\b/i.test(ctx.userText) ? `${ctx.userText} (in my Gmail tab)` : ctx.userText);
        if (a.open) await his.open(a.open, true);
        const run = () => runAgent(goal, {
          hands: his,
          decide: async (system, user) => {
            const t0 = Date.now();
            const out = await patient(system, user, ctx.signal);
            console.log(`[couch] agent step decided in ${Date.now() - t0} ms`); // timing only, never the text
            return out;
          },
          confirm: async (what, where, why) => {
            const pic = await shot().catch(() => null); // so the user can check who it goes to
            return rt.ask({ action: what, why, source: where || 'Screen', dest: '-', size: '-', image: what.startsWith('Run: ') ? undefined : pic?.preview }, ctx.signal, { ms: 10 * 60_000 }); // they are busy with their own work: the question waits for them
          },
          handOver: async (what, where) => {
            const user = front(await stack());
            await show(); // their hands are needed in his window
            try {
              return await rt.ask({ action: what, source: where || 'Screen', dest: '-', size: '-' }, ctx.signal, { say: 'Your turn. Tap Yes when you are done.', ms: 5 * 60_000 });
            } finally {
              if (target === page.PAGE) page.showPage(false);
              else if (user && user.hwnd !== target) await call('Behind', target, user.hwnd);
            }
          },
          status: rt.status,
          cover,
          signal: ctx.signal,
          full: rt.full(),
          hints: { ...recall(asked), about: profileSummary(), files: namesStay() ? [] : lastFiles, copies: copies(), recent: ctx.recent, names: people().map((p) => p.name), data, howTo: isHowTo(asked), folders: folders(), earlier: /\b(that|this|it|those|these|them|same)\b/i.test(ctx.userText) ? ctx.earlier : undefined },
        });
        // A bank statement in a file: only with a tap, each task anew.
        const plainRun = his.run;
        let agreed: boolean | null = getProvider() === 'gemini' ? null : true;
        his.run = async (command) => {
          const r = await plainRun(command);
          if (r.ok) drew(command);
          if (agreed || !isStatement(r.text)) return r;
          agreed ??= await rt.ask({ action: 'Read a bank statement. The AI sees the entries, card and account numbers stay hidden', source: 'Your files', dest: 'The online AI', size: '-' }, ctx.signal);
          return agreed ? r : { ok: false, text: '(not shown: this is a bank statement and the user said no. Finish with stuck)' };
        };
        let out = await run();
        // It went wrong: he writes down why, and tries once more knowing that.
        if (!out.ok && !out.declined && !a.open && mayRetry(goal, out.trail, out.say)) {
          recordRun(asked, out.trail, false, out.why ?? out.say);
          rt.status('Trying another way');
          out = await run();
        }
        shown = !!(out.pointing || out.show);
        if (out.pointing) stay = 8000;
        else if (out.show && target === page.PAGE) await goToPage(page.pageUrl()); // a page they want to see belongs in their own browser
        // Busy somewhere else: the window stays behind theirs, nothing jumps in front of someone who is typing.
        else if (out.show && powerMonitor.getSystemIdleTime() >= 3) await show();
        const asks = !out.ok && !out.declined && out.say.trim().endsWith('?');
        if (!out.declined && !asks && !a.open) recordRun(asked, out.trail, out.ok, out.why ?? out.say);
        const now = await changedSince(t0);
        if (now.length) lastFiles = now;
        return { say: out.say, failed: !out.ok && !out.declined && !asks, asks, declined: out.declined, ...(kept && out.ok ? { card: { title: 'The old version is safe', body: 'I kept a copy from before my change. Say "bring back the old one" if you want it.' } } : {}) };
      } catch (e) {
        if (ctx.signal.aborted) throw new BrainError('cancelled');
        if (e instanceof HandsError) throw new ToolError(`I got stuck: ${e.message}. Please ask me once more.`);
        throw e;
      } finally {
        rt.working(false);
        if (!stay) page.restPage();
        // They get back the tab they were on, unless the result is what they want to see or they moved on.
        const mine = tab as Tab | null;
        const old = was as Tab | null;
        if (!shown && old && mine?.id && (await onTab(mine.id).catch(() => false))) await pickTab(old.id).catch(() => false);
        for (const h of new Set([target, ...wokenUp])) if (h > 0) void call('Rest', h, wokenUp.includes(h)).catch(() => undefined);
        drive.leave(stay);
      }
    },
  },
};
