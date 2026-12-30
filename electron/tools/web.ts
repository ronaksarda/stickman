// The internet: search, read a page, download, open a link.
//
// Web tools: find, search and read work in his own hidden browser (browser.ts), or from the search service when it has a key.
import { app } from 'electron';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, unlink } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { answer } from '../gemma';
import { guardUrl, judgeSite } from '../policy';
import { freeName } from './files';
import { goToPage } from './goto';
import { siteSearch, SerpDown, webSearch, type Organic } from './serp';
import { fmtSize, ids, ref, rt, ToolError, type Ctx, type Tool } from './rt';

/** His own hidden browser does it, step by step. */
const inOwnBrowser = async (goal: string, ctx: Ctx) => (await import('./hands.js')).handsTools['agent.do'].run({ goal: `${ctx.userText}\n(${goal} Change nothing on this PC.)` }, ctx);

async function find(a: { site: string; query: string; filetype?: string }, ctx: Ctx) {
  const { domain } = judgeSite(a.site, ctx.userText);
  rt.say(`Looking on ${domain}.`);
  await guardUrl(`https://${domain}`).catch(() => {
    throw new ToolError("I don't go to that kind of site. You can open it yourself.", 'refuse');
  });
  let found: Organic[] = [];
  try {
    found = await siteSearch(domain, a.query, a.filetype, ctx.signal);
  } catch (e) {
    if (!(e instanceof SerpDown)) throw e; // no key, or its limit is reached
  }
  if (!found.length) return inOwnBrowser(`Find on ${domain}: ${a.query}. Search it with open https://duckduckgo.com/html/?q=${encodeURIComponent(`site:${domain} ${a.query}`)}, then answer with the best match and its address.`, ctx);
  const items = ids(found.slice(0, 3).map((r) => ({ kind: 'link' as const, title: r.title, detail: domain, snippet: r.snippet, data: { url: r.link } })));
  return { items, chosen: items[0], say: await answer(ctx.userText || a.query, found.map((r) => `${r.title}: ${r.snippet}`).join('\n'), ctx.signal) };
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

export const webTools: Record<string, Tool<any>> = {
  'web.find': {
    run: (a, ctx) => find(a, ctx),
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
      return inOwnBrowser(`Open ${(await urlOf(a, ctx)).href}, read it, and answer: ${a.question}`, ctx);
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
