// "Open Discord" goes to the Discord that is open already. Something new is opened only when there is none.
//
//   goTo      the one door for "open X". In this order: its window, its browser tab, the installed app, a new tab
//   findTab   look for the tab of a website, switch to it, and check in the address bar that it really is that site
//   fits      does this tab title belong to that website? Pure text, see test/goto.test.ts
//
// Windows tells us the titles of all tabs, but the address only of the tab that is showing. So the title is a guess and the
// address is the proof. A wrong guess is switched back.
import { shell } from 'electron';
import { spawn } from 'node:child_process';
import { findApp, launch, n, SITES, type Site } from './local';
import { ref, ToolError, type Tool } from './rt';
import { addressOf, BROWSER, fold, onTab, pickTab, runPs, stack, tabs, toFrontOf, unfold, type Tab, type Win } from './ui';

// Chrome and Edge add these to the name of a tab.
const EXTRA = /(?: [-–] (?:audio (?:playing|muted)|pinned|(?:high )?memory usage|part of (?:a )?group|inactive tab|sleeping|crashed|network error)\b.*)+$/i;

/** "(3) Discord | #general" fits the pattern "Discord | ...". "..." stands for anything. */
export function fits(title: string, patterns: string[]): boolean {
  const t = title.replace(EXTRA, '').replace(/^(?:\(\d+\+?\)|[•●*])\s*/, '').trim().toLowerCase();
  return patterns.some((p) => {
    const want = p.toLowerCase();
    if (want.startsWith('...')) return t.endsWith(want.slice(3));
    return want.endsWith('...') ? t.startsWith(want.slice(0, -3)) : t === want;
  });
}

const parse = (address: string) => {
  const a = /^[a-z][\w+.-]*:\/\//i.test(address) ? address : `https://${address}`;
  return URL.canParse(a) ? new URL(a) : null;
};
const host = (u: URL) => u.hostname.replace(/^www\./, '');

/** Is the address bar on this website? exact = on this very page. */
export function isAt(address: string, url: string, exact = false): boolean {
  const a = parse(address);
  const b = parse(url);
  if (!a || !b || host(a) !== host(b)) return false;
  const page = (u: URL) => u.pathname.replace(/\/$/, '') + u.search;
  return !exact || page(a) === page(b);
}

/** The well-known website behind a name ("Discord") or behind the address of its front page. */
export function siteOf(name: string): Site | null {
  const byName = SITES[n(name.replace(/\.com$/i, ''))];
  if (byName || !/^https:/i.test(name)) return byName ?? null;
  return Object.values(SITES).find((s) => isAt(name, s.url, true) || (isAt(name, s.url) && new URL(name).pathname === '/')) ?? null;
}

/** Did the user name this website? Then he may use the tab they have of it. */
export function names(text: string, site: Site): boolean {
  const said = ` ${n(text)} `;
  // The longest name wins: "YouTube Music" is not "YouTube".
  const hits = Object.keys(SITES).filter((k) => said.includes(` ${k} `));
  return hits.some((k) => SITES[k] === site && !hits.some((x) => x !== k && x.includes(k) && SITES[x] !== site)) || said.includes(` ${n(host(new URL(site.url)))} `);
}

/** Switch to the open tab of this website, inside its window. The window itself does not come forward. */
export async function findTab(site: Site, exact = false): Promise<Tab | null> {
  const seen = await tabs().catch(() => [] as Tab[]); // no helper, no tabs: then a new one is opened, as always
  const wins = seen.some((t) => !t.id) ? await stack().catch(() => []) : [];
  const folded = seen.filter((t) => !t.id && wins.some((w) => w.hwnd === t.hwnd && w.min)).map((t) => t.hwnd);
  let found: Tab | null = null;
  try {
    for (const h of folded) await unfold(h).catch(() => false);
    found = await look(folded.length ? await tabs().catch(() => seen) : seen, site, exact);
  } finally {
    for (const h of folded) if (h !== found?.hwnd) await fold(h).catch(() => undefined);
  }
  return found && folded.includes(found.hwnd) ? { ...found, woken: true } : found;
}

async function look(all: Tab[], site: Site, exact: boolean): Promise<Tab | null> {
  const hits = all.filter((t) => fits(t.title, site.tabs)).sort((a, b) => Number(b.on) - Number(a.on));
  for (const t of hits.slice(0, 3)) {
    if (!t.id) {
      if (exact) continue;
      return t; // a website installed as an app: a window without tabs or address bar
    }
    if (!t.on && !(await pickTab(t.id).catch(() => false))) continue;
    const at = await addressOf(t.hwnd).catch(() => '');
    if (!(await onTab(t.id).catch(() => false))) return null; // the user switched meanwhile: that was the address of their tab
    if (isAt(at, site.url, exact) || (!at && !exact)) return t;
    const before = all.find((x) => x.hwnd === t.hwnd && x.on);
    if (before && before !== t) await pickTab(before.id);
  }
  return null;
}

/** The window of a program: by its process ("Spotify") or by the end of its title ("Letter - Word"). */
export function windowOf(rows: Win[], ...called: string[]): Win | undefined {
  const want = new Set(called.map(n).filter(Boolean));
  const mine = (w: Win) => {
    const parts = w.title.split(/ [-–—|] /);
    // A folder with the name of the app is not the app.
    if (/^explorer$/i.test(w.app)) return want.has(n(parts.at(-1)!)) && parts.length > 1;
    return want.has(n(w.app.split('.')[0])) || want.has(n(w.title)) || want.has(n(parts.at(-1)!));
  };
  return rows.find(mine);
}

const WAS_OPEN = 'It was open already.';
const show = async (hwnd: number) => ((await toFrontOf(hwnd).catch(() => false)) ? WAS_OPEN : 'It is open already, but Windows would not bring it to the front.');

/** "It's an app on my desktop": then the website is the wrong answer. */
const APP_ONLY = /\b(desktop app|(app|installed) on (my|the|this) (pc|desktop|laptop|computer)|not (in )?(the |my )?(browser|website|web))\b/i;
/** "Open a new tab with YouTube", "open another Notepad": they want one more. */
const ONE_MORE = /\b(new|another|second) (one|tab|window|\w+ (tab|window))\b|\banother\b/i;

/** A new tab in the browser they are using right now. The default one of Windows can be another one, and then the same page stood in two browsers. */
async function newTabIn(url: string) {
  const used = (await stack().catch(() => [])).find((w) => BROWSER.test(w.app) && w.hidden !== 'private');
  const exe = used && /^https?:/i.test(url) ? (await runPs(`(Get-Process ${used.app} | Where-Object Path | Select-Object -First 1).Path`).catch(() => '')).trim() : '';
  if (!/^[a-z]:\\.+\.exe$/i.test(exe)) return shell.openExternal(url);
  const p = spawn(exe, [url], { detached: true, stdio: 'ignore' });
  p.on('error', () => void shell.openExternal(url));
  p.unref();
}

/** The window that shows this very page already. */
async function showing(url: string): Promise<number | null> {
  for (const w of await stack().catch(() => [])) if (BROWSER.test(w.app) && !w.hidden && !w.min && isAt(await addressOf(w.hwnd).catch(() => ''), url, true)) return w.hwnd;
  return null;
}

const called = new Map<string, string>(); // what the tabs of the pages he opened are called: Windows does not tell the address of a tab behind another one
async function learnTitle(url: string) {
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 700));
    const hwnd = await showing(url);
    const title = hwnd && (await tabs([hwnd]).catch(() => [])).find((t) => t.on)?.title.replace(EXTRA, '').trim();
    if (!title || URL.canParse(title)) continue; // still loading: the tab shows its address
    if (called.size > 50) called.clear();
    return void called.set(url, title);
  }
}

/** A website or a page: the tab that is open already, else one normal new tab. title = what its tab would be called. */
export async function goToPage(url: string, title = '', userText = ''): Promise<string | null> {
  title ||= called.get(url) ?? '';
  const site = siteOf(url);
  const tab = ONE_MORE.test(userText) ? null : site ? await findTab(site) : title ? await findTab({ url, tabs: [title] }, true) : null;
  const at = tab?.hwnd ?? (ONE_MORE.test(userText) ? null : await showing(url));
  if (!at) await newTabIn(url);
  if (!tab) void learnTitle(url);
  if (at) return show(at);
  return null;
}

/** An app or a well-known website, by the name people say. Returns what he can say about it. */
export async function goTo(name: string, userText = ''): Promise<string> {
  const appOnly = APP_ONLY.test(userText);
  const rows = ONE_MORE.test(userText) ? null : await stack().catch(() => []); // null = they want one more
  const open = rows && windowOf(rows, name);
  if (open) return show(open.hwnd);
  // Before the list of installed apps: that one can take a while, and an open tab is there at once.
  const site = rows && !appOnly ? siteOf(name) : null;
  const tab = site && (await findTab(site));
  if (tab) return show(tab.hwnd);

  const r = await findApp(name);
  if ('none' in r || ('site' in r && appOnly)) throw new ToolError(`I can't find ${name} on this PC. Does it have another name?`);
  if ('site' in r) {
    await newTabIn(r.site);
    return `Opening ${name} in your browser.`;
  }
  // Several match: the shortest name is the app itself, the longer ones are its helpers.
  const first = (s: string) => Number(n(s).startsWith(n(name)));
  const hit = 'many' in r ? [...r.many].sort((x, y) => first(y.name) - first(x.name) || x.name.length - y.name.length)[0] : r.app;
  const under = rows && windowOf(rows, hit.name); // "word" is called "Microsoft Word"
  if (under) return show(under.hwnd);
  await launch(hit.path);
  return `Opening ${hit.name}.`;
}

/** For the agent: open a page in the browser of the user as a normal new tab, and say which tab it became. */
export async function newTab(url: string, signal: AbortSignal): Promise<Tab | null> {
  const old = await tabs().catch(() => null);
  if (!old) {
    await newTabIn(url);
    return null; // without the list from before, their own tab would look new
  }
  const before = new Set(old.map((t) => t.id));
  const dark = new Set(old.filter((t) => !t.id).map((t) => t.hwnd)); // windows that kept their tabs to themselves: all of them look new now
  await newTabIn(url);
  let touched = false;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 300));
    signal.throwIfAborted();
    const fresh = (await tabs().catch(() => [])).filter((t) => t.id && t.on && !before.has(t.id));
    for (const t of fresh) if (isAt(await addressOf(t.hwnd).catch(() => ''), url)) return t;
    // The site moved on to its sign-in page: then the address is another one. Only when it is the one new tab, and the user pressed nothing.
    const other = fresh.filter((t) => !dark.has(t.hwnd));
    if ((await runPs('[CouchWin32]::Theirs()').catch(() => 'True')) === 'True') touched = true;
    if (i >= 10 && other.length === 1 && !touched) return other[0];
  }
  return null;
}

export const gotoTools: Record<string, Tool<any>> = {
  'app.launch': {
    async run(a: { name: string }, ctx) {
      return { say: await goTo(a.name, ctx.userText) };
    },
  },
  'window.focus': {
    async run(a: { title?: string; ref?: string }, ctx) {
      const item = a.ref ? ref(a.ref, ctx) : null;
      const needle = (item ? String(item.data.title ?? item.title) : a.title ?? '').trim();
      if (!needle) throw new ToolError('Which window should I switch to?');
      const wins = await stack();
      const q = needle.toLowerCase();
      const site = item ? null : siteOf(needle);
      let hit: { hwnd: number; title: string } | null | undefined = item ? wins.find((w) => w.hwnd === item.data.hwnd) : windowOf(wins, needle);
      hit ??= site && (await findTab(site));
      hit ??= wins.find((w) => w.title.toLowerCase().includes(q) || w.app.toLowerCase().includes(q));
      if (!hit) {
        const tab = (await tabs()).find((t) => t.id && t.title.toLowerCase().includes(q));
        if (tab && (await pickTab(tab.id))) hit = tab;
      }
      if (!hit) throw new ToolError(`I see no open window called "${needle}". Ask me to open it.`);
      if (!(await toFrontOf(hit.hwnd))) throw new ToolError("I couldn't bring that window up. Please click it in the taskbar.");
      return { say: `Switched to ${hit.title.replace(EXTRA, '')}.` };
    },
  },
};
