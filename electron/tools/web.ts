// The internet: search, read a page, download, open a link.
//
// Web tools: find (SerpApi finds, Browserbase verifies), read, download, open.
import { app } from 'electron';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import MiniSearch from 'minisearch';
import { answer, rank } from '../gemma';
import { guardUrl, isSearchBoxSelector, judgeSite, PolicyError, useCap } from '../policy';
import { chunks } from './extract';
import { freeName } from './files';
import { goToPage } from './goto';
import { siteSearch, SerpDown, webSearch, type Organic } from './serp';
import { fmtSize, ids, ref, rt, ToolError, type Ctx, type Item, type Tool } from './rt';

const BB = 'https://api.browserbase.com/v1';
const bbKey = () => process.env.BROWSERBASE_API_KEY ?? '';
export const browserReady = () => Boolean(bbKey() && process.env.BROWSERBASE_PROJECT_ID);
const sessionsFile = () => join(rt.userData, 'bb-sessions.json');

const readIds = async (): Promise<string[]> => {
  try {
    const ids: unknown = JSON.parse(await readFile(sessionsFile(), 'utf8'));
    return Array.isArray(ids) ? ids.filter((x) => typeof x === 'string') : [];
  } catch {
    return []; // none yet, or damaged
  }
};
const writeIds = (x: string[]) => writeFile(sessionsFile(), JSON.stringify(x)).catch(() => undefined);

async function release(id: string) {
  await fetch(`${BB}/sessions/${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: { 'X-BB-API-Key': bbKey(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'REQUEST_RELEASE', projectId: process.env.BROWSERBASE_PROJECT_ID }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

/** App start: release any session a crash left open. Only sessions this app created (ids kept locally). */
export async function cleanupSessions() {
  if (!browserReady()) return;
  const left = await readIds();
  await Promise.all(left.map(release));
  await writeIds([]);
}

/** One cloud browser session, always released in `finally`. */
export async function withBrowser<T>(fn: (page: Page) => Promise<T>, signal: AbortSignal): Promise<T> {
  if (!browserReady()) throw new ToolError('I need a Browserbase key for that. Right-click me, then AI keys and setup.');
  try {
    useCap(rt.userData, 'browser', rt.settings().caps.browserSessions);
  } catch (e) {
    if (e instanceof PolicyError) throw new ToolError('My website visits are used up for today. Please ask me tomorrow.');
    throw e;
  }
  const res = await fetch(`${BB}/sessions`, {
    method: 'POST',
    headers: { 'X-BB-API-Key': bbKey(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: process.env.BROWSERBASE_PROJECT_ID }),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!res?.ok) throw new ToolError("My browser didn't start. Please try again in a minute.");
  const s = (await res.json()) as { id: string; connectUrl: string };
  await writeIds([...(await readIds()), s.id]);
  let browser: Browser | null = null;
  const onAbort = () => void browser?.close().catch(() => undefined);
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    browser = await chromium.connectOverCDP(s.connectUrl, { timeout: 20_000 });
    const ctx = browser.contexts()[0] ?? (await browser.newContext());
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    return await fn(page);
  } finally {
    signal.removeEventListener('abort', onAbort);
    await browser?.close().catch(() => undefined);
    await release(s.id);
    await writeIds((await readIds()).filter((x) => x !== s.id));
  }
}

const sameSite = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);
type Loaded = { ok: true; title: string; text: string; url: string } | { ok: false; why: 'captcha' | 'login' | 'redirect' | 'load' };

/** Load one page and say what it really is. Stops on captcha, login wall or a jump to another domain. */
async function load(page: Page, url: string, domain: string): Promise<Loaded> {
  try {
    await guardUrl(url);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15_000 });
  } catch {
    return { ok: false, why: 'load' };
  }
  const now = new URL(page.url());
  if (!sameSite(now.hostname.replace(/^www\./, ''), domain)) return { ok: false, why: 'redirect' };
  await dismissCookies(page);
  const text = (await page.evaluate(() => (globalThis as unknown as { document: { body?: { innerText: string } } }).document.body?.innerText ?? '').catch(() => '')).slice(0, 50_000);
  if (/captcha|are you a robot|verify you are human|unusual traffic|press and hold/i.test(text.slice(0, 3000))) return { ok: false, why: 'captcha' };
  if ((await page.locator('input[type=password]').count().catch(() => 0)) > 0 && text.length < 3000) return { ok: false, why: 'login' };
  return { ok: true, title: await page.title().catch(() => ''), text, url: page.url() };
}

/** Cookie banners: only an obvious reject/decline/close. Never accept. */
async function dismissCookies(page: Page) {
  const btn = page.getByRole('button', { name: /^(reject( all)?|decline( all)?|close|no,? thanks|only necessary|necessary only)$/i }).first();
  if (await btn.isVisible({ timeout: 500 }).catch(() => false)) await btn.click({ timeout: 2000 }).catch(() => undefined);
}

const WHY: Record<string, string> = {
  captcha: "That site only lets people in. Please open it yourself.",
  login: 'That site wants you to sign in. Please open it yourself.',
  redirect: 'It sent me to a different site, so I stopped. Try another one.',
  load: "That site doesn't load. Please try again later.",
};

const matches = (text: string, query: string) => {
  const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 2);
  const t = text.toLowerCase();
  return words.length === 0 || words.some((w) => t.includes(w));
};
const price = (text: string) => text.match(/[$€£]\s?\d[\d,]*(\.\d{2})?/)?.[0];

async function find(a: { site: string; query: string; filetype?: string }, ctx: Ctx) {
  const { domain } = judgeSite(a.site, ctx.userText);
  rt.say(`Looking on ${domain}.`);
  await guardUrl(`https://${domain}`).catch(() => {
    throw new ToolError("I don't go to that kind of site. You can open it yourself.", 'refuse');
  });
  const deadline = AbortSignal.any([ctx.signal, AbortSignal.timeout(60_000)]);
  let found: Organic[] = [];
  let serpTrouble = '';
  try {
    found = await siteSearch(domain, a.query, a.filetype, deadline); // no second, shorter search: the site's own search box is the fallback
  } catch (e) {
    if (!(e instanceof SerpDown)) throw e;
    serpTrouble = e.message === 'cap' ? 'Search cap hit for today. ' : 'Search is down. ';
  }
  const shopping = /cheap|price|buy|cost|\$/i.test(ctx.userText);
  if (!browserReady() && found.length) {
    const items = ids(found.slice(0, 3).map((r) => ({ kind: 'link' as const, title: r.title, detail: `${domain} · not checked (no cloud browser)`, snippet: r.snippet, data: { url: r.link } })));
    // No cloud browser to read the pages with: the lines of the search answer most questions.
    return { items, chosen: items[0], say: await answer(ctx.userText || a.query, found.map((r) => `${r.title}: ${r.snippet}`).join('\n'), ctx.signal) };
  }
  return withBrowser(async (page) => {
    let loads = 0;
    let candidates = found.filter((r) => {
      try {
        return sameSite(new URL(r.link).hostname.replace(/^www\./, ''), domain) && new URL(r.link).protocol === 'https:';
      } catch {
        return false;
      }
    });
    if (!candidates.length) {
      // Fallback: the site's own search box. Only that box is ever typed into.
      rt.progress(`${serpTrouble}On the site, using its search box...`);
      loads++;
      const home = await load(page, `https://${domain}`, domain);
      if (!home.ok) throw new ToolError(WHY[home.why]);
      const box = page.locator(isSearchBoxSelector).first();
      if (!(await box.isVisible({ timeout: 2000 }).catch(() => false))) throw new ToolError("I found no search box there. Ask me to search the web instead.");
      await box.fill(a.query);
      await box.press('Enter');
      await page.waitForLoadState('domcontentloaded', { timeout: 15_000 }).catch(() => undefined);
      loads++;
      if (!sameSite(new URL(page.url()).hostname.replace(/^www\./, ''), domain)) throw new ToolError(WHY.redirect);
      const links = await page.$$eval('a[href]', (as) => as.map((x) => ({ title: (x.textContent ?? '').trim(), link: (x as unknown as { href: string }).href })));
      candidates = links
        .filter((l) => l.title.length > 3 && l.link.startsWith('https://') && sameSite(new URL(l.link).hostname.replace(/^www\./, ''), domain))
        .slice(0, 10)
        .map((l) => ({ ...l, snippet: '' }));
    }
    if (!candidates.length) throw new ToolError('I found nothing like that there. Can you describe it another way?');
    rt.progress(`on ${domain}, checking...`);
    const best = await rank(a.query, candidates.map((c) => `${c.title} | ${c.link} | ${c.snippet}`), 3, deadline);
    const order = (best.length ? best : [0, 1, 2]).map((i) => candidates[i]).filter(Boolean);
    const verified: Omit<Item, 'id'>[] = [];
    let stop = '';
    // Check the candidates side by side in one session (tabs), still at most 3 page loads in total.
    const batch = order.slice(0, Math.max(0, 3 - loads));
    const pages = await Promise.all(
      batch.map(async (c, i) => {
        const tab = i === 0 ? page : await page.context().newPage();
        try {
          return { c, r: await load(tab, c.link, domain) };
        } finally {
          if (tab !== page) await tab.close().catch(() => undefined);
        }
      }),
    );
    for (const { c, r } of pages) {
      if (!r.ok) {
        if (r.why === 'captcha' || r.why === 'login') stop = WHY[r.why];
        continue; // 38a: drop it
      }
      if (!matches(`${r.title} ${r.text.slice(0, 2000)}`, a.query)) continue;
      const p = shopping ? price(r.text.slice(0, 5000)) : undefined;
      verified.push({ kind: 'link', title: r.title || c.title, detail: `${domain}${p ? ` · ${p}` : ''}`, snippet: r.text.slice(0, 200).replace(/\s+/g, ' '), data: { url: r.url } });
    }
    if (!verified.length) throw new ToolError(stop || (deadline.aborted ? 'That site took too long. Please ask me once more.' : 'I found nothing like that there. Can you describe it another way?'));
    const items = ids(verified);
    return { items, chosen: items.length === 1 ? items[0] : undefined };
  }, deadline);
}

async function urlOf(a: { ref?: string; url?: string }, ctx: Ctx): Promise<URL> {
  const raw = a.ref ? String(ref(a.ref, ctx).data.url ?? '') : String(a.url);
  if (!raw) throw new ToolError("That one has no link. Please pick another one.", 'refuse');
  try {
    return await guardUrl(raw);
  } catch {
    throw new ToolError("That address is not safe, so I don't open it.", 'refuse');
  }
}

// ---------- download: allowed types, 100 MB, Downloads/Stick, every redirect hop re-checked ----------

const ALLOWED = new Set(['pdf', 'docx', 'xlsx', 'pptx', 'csv', 'txt', 'jpg', 'jpeg', 'png']);
const MAX_DL = 100 * 1024 * 1024;
const MIME: Record<string, string> = { 'application/pdf': 'pdf', 'text/csv': 'csv', 'text/plain': 'txt', 'image/jpeg': 'jpg', 'image/png': 'png', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx' };

async function fetchGuarded(u: URL, method: 'HEAD' | 'GET', signal: AbortSignal): Promise<Response> {
  let url = u;
  for (let hop = 0; hop < 4; hop++) {
    const res = await fetch(url, { method, redirect: 'manual', signal });
    if (res.status < 300 || res.status >= 400) return res;
    const next = res.headers.get('location');
    if (!next) break;
    url = await guardUrl(new URL(next, url).href);
  }
  throw new ToolError('That page keeps sending me around, so I stopped. Try another link.');
}

async function probe(u: URL, signal: AbortSignal) {
  const res = await fetchGuarded(u, 'HEAD', signal).catch((e) => {
    if (e instanceof ToolError) throw e;
    throw new ToolError("That site doesn't answer. Please try again later.");
  });
  const type = MIME[(res.headers.get('content-type') ?? '').split(';')[0].trim()] ?? extname(u.pathname).slice(1).toLowerCase();
  const size = Number(res.headers.get('content-length') ?? NaN);
  const cd = res.headers.get('content-disposition')?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i)?.[1];
  let raw = cd ?? u.pathname;
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // malformed %-escape: keep it as is
  }
  const stem = basename(raw).replace(/[\\/:*?"<>|]/g, '_').replace(/\.[^.]*$/, '').slice(0, 120) || 'download';
  const name = `${stem}.${type}`; // the extension always matches the checked type: a "pdf" can't land as .exe
  return { type, size, name };
}

/** Without extra keys: his own hidden browser does it, step by step. */
const inOwnBrowser = async (goal: string, ctx: Ctx) => (await import('./hands.js')).handsTools['agent.do'].run({ goal: `${ctx.userText}\n(${goal} Change nothing on this PC.)` }, ctx);

export const webTools: Record<string, Tool<any>> = {
  'web.find': {
    run: async (a, ctx) => (browserReady() ? find(a, ctx) : inOwnBrowser(`Find on ${a.site}: ${a.query}. Search it with open https://duckduckgo.com/html/?q=${encodeURIComponent(`site:${a.site} ${a.query}`)}, then answer with the best match and its address.`, ctx)),
  },
  'web.search': {
    async run(a: { query: string }, ctx) {
      const r = await webSearch(a.query, ctx.signal).catch((e) => {
        if (e instanceof SerpDown) return null;
        throw e;
      });
      if (!r?.facts) {
        // No search key, or its limit is used up: he looks it up in his own hidden browser and answers. Without a result the user gets the search page.
        const own = await inOwnBrowser(`Look this up on the web and answer it. Start with open https://duckduckgo.com/html/?q=${encodeURIComponent(a.query)}, then read.`, ctx);
        if (!own.failed) return own;
        const open = await goToPage(`https://www.google.com/search?q=${encodeURIComponent(a.query)}`, `${a.query} - Google Search`);
        return { say: open ?? 'Opened the search in your browser.' };
      }
      const items = ids(r.hits.slice(0, 3).map((h) => ({ kind: 'link' as const, title: h.title, detail: new URL(h.link).hostname, snippet: h.snippet, data: { url: h.link } })));
      return { items, chosen: items[0], say: await answer(`${ctx.userText || a.query}\n(Today is ${new Date().toDateString()}.)`, r.facts, ctx.signal) };
    },
  },
  'web.read': {
    async run(a: { ref?: string; url?: string; question: string }, ctx) {
      const u = await urlOf(a, ctx);
      const domain = u.hostname.replace(/^www\./, '');
      if (!browserReady()) return inOwnBrowser(`Open ${u.href}, read it, and answer: ${a.question}`, ctx);
      return withBrowser(async (page) => {
        const r = await load(page, u.href, domain);
        if (!r.ok) throw new ToolError(WHY[r.why]);
        const parts = chunks(r.text);
        const idx = new MiniSearch({ fields: ['t'], storeFields: ['t'] });
        idx.addAll(parts.map((t, id) => ({ id, t })));
        const top = idx.search(a.question, { fuzzy: 0.2, prefix: true }).slice(0, 3);
        const ans = await answer(a.question, (top.length ? top.map((h) => String(h.t)) : parts.slice(0, 3)).join('\n...\n'), ctx.signal);
        return { card: { title: r.title || domain, body: ans }, say: ans.split(/(?<=[.!?])\s/)[0].slice(0, 140) };
      }, AbortSignal.any([ctx.signal, AbortSignal.timeout(60_000)]));
    },
  },
  'web.download': {
    async prepare(a, ctx) {
      const u = await urlOf(a, ctx);
      const p = await probe(u, ctx.signal);
      if (!ALLOWED.has(p.type)) throw new ToolError(`I only download documents and pictures, not ${p.type || 'unknown'} files. You can get it yourself.`, 'refuse');
      if (p.size > MAX_DL) throw new ToolError('That is over 100 MB, too big for me. Please download it yourself.', 'refuse');
      const dir = join(app.getPath('downloads'), 'Stick');
      return { action: 'Download file', source: u.href, dest: join(dir, p.name), size: Number.isFinite(p.size) ? fmtSize(p.size) : 'unknown', fingerprint: async () => JSON.stringify(await probe(u, ctx.signal)) };
    },
    async run(a, ctx) {
      const u = await urlOf(a, ctx);
      const p = await probe(u, ctx.signal);
      if (!ALLOWED.has(p.type) || p.size > MAX_DL) throw new ToolError('That file changed into something unsafe, so I left it.', 'refuse');
      const dir = join(app.getPath('downloads'), 'Stick');
      await mkdir(dir, { recursive: true });
      const dest = await freeName(dir, p.name);
      const part = `${dest}.part`;
      try {
        const res = await fetchGuarded(u, 'GET', AbortSignal.any([ctx.signal, AbortSignal.timeout(300_000)]));
        if (!res.ok || !res.body) throw new Error('http');
        const served = MIME[(res.headers.get('content-type') ?? '').split(';')[0].trim()];
        if (served && served !== p.type && !(served === 'jpg' && p.type === 'jpeg')) throw new Error('type-changed');
        let got = 0;
        const body = Readable.fromWeb(res.body as never);
        body.on('data', (c: Buffer) => {
          got += c.length;
          if (got > MAX_DL) body.destroy(new Error('too-big'));
        });
        await pipeline(body, createWriteStream(part, { flags: 'wx' }));
        await rename(part, dest);
      } catch (e) {
        await unlink(part).catch(() => undefined); // never leave a partial file behind
        throw new ToolError((e as Error).message === 'too-big' ? 'That is over 100 MB, too big for me. Please download it yourself.' : "The download didn't work. Please ask me once more.");
      }
      return { card: { title: 'Downloaded', body: dest }, say: "Saved in Downloads, in the Stick folder. I haven't opened it." };
    },
  },
  'web.open': {
    async run(a, ctx) {
      const open = await goToPage((await urlOf(a, ctx)).href, a.ref ? ref(a.ref, ctx).title : '', ctx.userText);
      return open ? { say: open } : { sayKind: 'done' };
    },
  },
};
