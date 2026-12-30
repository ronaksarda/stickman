// Your files. He never searches the disk himself: a helper in the background (index-worker.ts) keeps a list, this file asks it.
// Every path is checked by guardPath in policy.ts before anything is opened or moved. Nothing is ever overwritten.
//
// File tools: search (index worker), read, open, reveal, copy, move, undo. Paths only ever come from index results.
import { clipboard, shell } from 'electron';
import MiniSearch from 'minisearch';
import { constants } from 'node:fs';
import { copyFile, lstat, readFile, rename, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { execFile, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { answer, getProvider, rank } from '../gemma';
import type { FromWorker, Hit, Query, ToWorker } from '../index-worker';
import { guardPath, resolveDestRoot } from '../policy';
import { isStatement } from '../private';
import { chunks, extractText, fileAttrs } from './extract';
import { fmtDate, fmtSize, ids, ref, rt, ToolError, type Ctx, type Item, type Tool } from './rt';

// "Open" runs a program only under Full control.
const EXECUTABLE =
  /\.(exe|com|bat|cmd|msi|msix|msixbundle|appx|appxbundle|appinstaller|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|scr|pif|cpl|lnk|url|website|reg|jar|dll|sys|inf|application|gadget|msc|appref-ms|settingcontent-ms|chm|scf|xll|diagcab|library-ms|search-ms|searchconnector-ms|py|pyw|pyz|pyc|ahk|rdp|msp)$/i;
export const isExecutable = (p: string) => EXECUTABLE.test(p);

let worker: Worker | null = null;
let restarts = 0;
let reqId = 0;
const waiting = new Map<number, (r: { hits: Hit[]; partial: boolean }) => void>();
let lastQuery: Query | null = null;

const roots = () => rt.settings().roots;

// v2: smaller text per file. The v1 cache (up to tens of MB) is dropped once and rebuilt.
const indexFile = () => join(rt.userData, 'file-index-v3.json');

export function startIndex() {
  void rm(join(rt.userData, 'file-index.json'), { force: true }); // old v1 cache
  void rm(join(rt.userData, 'file-index-v2.json'), { force: true }); // the old one still had card numbers in it
  worker = new Worker(join(__dirname, '..', 'index-worker.js'), { workerData: { roots: roots(), indexFile: indexFile() } });
  worker.on('message', (m: FromWorker) => {
    if (m.t === 'result') waiting.get(m.id)?.(m), waiting.delete(m.id); // search results carry their own "partial" flag
  });
  worker.on('error', (e: Error) => console.error('[couch] index worker error:', e.name)); // never the message: it can hold a path
  worker.on('exit', (code) => {
    worker = null;
    if (code !== 0 && restarts++ < 3) setTimeout(startIndex, 30_000);
  });
}


/** Forget me: stop the worker and delete the index file. Started again only by the caller. */
export async function resetIndex() {
  worker?.removeAllListeners('exit'); // a deliberate stop is not a crash: no restart
  await worker?.terminate();
  worker = null;
  await rm(indexFile(), { force: true });
}
export const setRoots = (r: string[]) => worker?.postMessage({ t: 'roots', roots: r } satisfies ToWorker);

function query(q: Query): Promise<{ hits: Hit[]; partial: boolean }> {
  if (!worker) return Promise.resolve({ hits: [], partial: true });
  const id = ++reqId;
  worker.postMessage({ t: 'search', id, q } satisfies ToWorker);
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    setTimeout(() => waiting.delete(id) && resolve({ hits: [], partial: true }), 5000);
  });
}

const toItem = (h: Hit): Omit<Item, 'id'> => ({
  kind: 'file',
  title: h.name,
  detail: `${basename(h.folder)} · ${fmtDate(h.mtime)} · ${fmtSize(h.size)}${h.cloud ? ' · in the cloud' : ''}`,
  snippet: h.snippet,
  cloud: h.cloud,
  data: { path: h.path, size: h.size, mtime: h.mtime },
});

async function runSearch(q: Query, ctx: Ctx, again = false): Promise<{ items: Item[]; chosen?: Item; say?: string; failed?: boolean }> {
  if (!worker) throw new ToolError('Please finish setup first. Right-click me, then AI keys and setup.', 'clarify');
  lastQuery = q;
  let { hits, partial } = await query(q);
  // Right after the start he is still counting. A few seconds are better than half an answer.
  for (let i = 0; partial && i < 16; i++) {
    if (!i) rt.status('Counting your files first');
    await new Promise((r) => setTimeout(r, 500));
    ctx.signal.throwIfAborted();
    ({ hits, partial } = await query(q));
  }
  const pre = partial ? 'I am still going through your files. ' : again ? 'That one moved. ' : '';
  if (!hits.length) return { items: [], say: `${pre}I found nothing yet. Do you remember another word from it?`, failed: true };
  let ordered = hits;
  const clearWinner = hits.length === 1 || hits[0].score >= 1.5 * hits[1].score;
  // Local brain: Gemma reranks the top 10 (nothing leaves the machine). Cloud brain: code order only.
  if (!clearWinner && hits.length > 2 && (getProvider() === 'ollama' || rt.settings().sendFileNames)) {
    const desc = [...q.keywords, ...q.nameHints].join(' ');
    // File text goes to a cloud brain only when the user allowed contents, not just names.
    const text = getProvider() === 'ollama' || rt.settings().sendFileContents;
    const best = await rank(desc, hits.map((h) => `${h.name} | ${basename(h.folder)} | ${fmtDate(h.mtime)}${text ? ` | ${h.snippet}` : ''}`), 5, ctx.signal);
    if (best.length) ordered = [...best.map((i) => hits[i]), ...hits.filter((_, i) => !best.includes(i))];
  }
  const items = ids(ordered.map(toItem));
  // "open the DLC assignment": do it with the best match; the others stay in the popup to click instead.
  const decide = clearWinner || /\b(open|show|pull up|bring up|read)\b/i.test(ctx.userText);
  return { items, chosen: decide ? items[0] : undefined, say: pre ? `${pre}${decide ? 'Got it.' : 'Which one is it?'}` : undefined };
}

/** Real path check for a result item. A file that vanished leaves the index and we search once more. */
async function resolveFile(it: Item, ctx: Ctx, exactNamed = false, again = false): Promise<string | { retry: Item[]; say?: string }> {
  if (it.kind !== 'file') throw new ToolError('That one is not a file. Which file do you mean?', 'refuse');
  const p = String(it.data.path);
  // exactNamed paths skip the hidden check, so the attribute lookup (a PowerShell start) is only paid when it matters.
  const g = await guardPath(p, roots(), { attrs: exactNamed ? 0 : await fileAttrs(p), exactNamed });
  if (g.ok) return g.real;
  if (g.reason === 'missing') {
    worker?.postMessage({ t: 'remove', path: p } satisfies ToWorker);
    if (lastQuery) {
      const r = await runSearch(lastQuery, ctx, true);
      // One clear match after the re-search: do what was asked with it (edge 21). Otherwise show the new cards.
      if (r.chosen && !again) return resolveFile(r.chosen, ctx, exactNamed, true);
      return { retry: r.items, say: r.say };
    }
    throw new ToolError('That file was moved or deleted. Ask me to search for it again.');
  }
  if (g.reason === 'outside') throw new ToolError('I may not look there yet. Right-click me, More settings, Allowed folders, to add it.', 'refuse');
  throw new ToolError('That one may be private, so I leave it. You can open it yourself.', 'refuse');
}

// ---------- undo log: 10 minutes, only if the file is unchanged since ----------

/** run, dir: this move belongs to sorting that folder. A sort is undone as a whole, on any day. tried: an undo could not bring it back. */
export type Undo = { kind: 'copy' | 'move'; from: string; to: string; size: number; mtime: number; at: number; run?: string; dir?: string; tried?: boolean };
const UNDO_MS = 10 * 60_000;
const undoFile = () => join(rt.userData, 'undo.json');
async function readUndo(): Promise<Undo[]> {
  try {
    const log = JSON.parse(await readFile(undoFile(), 'utf8')) as (Undo | null)[];
    // One damaged line must not cost the way back for the rest.
    return log.filter((u): u is Undo => typeof u?.from === 'string' && typeof u.to === 'string' && typeof u.at === 'number' && (u.run ? typeof u.dir === 'string' && u.dir !== '' : Date.now() - u.at < UNDO_MS));
  } catch {
    return [];
  }
}
/** First a second file, then swap: a crash in the middle must not cost the way back. */
const saveUndo = (u: Undo[]) => writeFile(`${undoFile()}.tmp`, JSON.stringify(u)).then(() => rename(`${undoFile()}.tmp`, undoFile()));
const writeUndo = (u: Undo[]) => saveUndo(u).then(() => true, () => false);

/** Before a sort: the way back for all of it. Fails loudly, because without it nothing may be moved. The last ten sorts are kept. */
export async function keepRun(run: Undo[]) {
  const old = await readUndo();
  const last = new Set([...new Set(old.flatMap((u) => u.run ?? []))].slice(-9));
  await saveUndo([...old.filter((u) => !u.run || last.has(u.run)), ...run]).catch(() => {
    throw new ToolError("I couldn't save the way back, so I moved nothing. Please try again.");
  });
}
/** After it: forget what was planned but not moved. */
export const trimRun = async (run: string, moved: Set<string>) => writeUndo((await readUndo()).filter((u) => u.run !== run || moved.has(u.from)));

/** Puts a sorted folder back. What cannot go back now stays in the log, so it can be tried again. */
async function undoRun(run: Undo[]): Promise<{ say: string; keep: Undo[] }> {
  let back = 0;
  let edited = 0;
  const keep: Undo[] = [];
  const dirs = new Set<string>();
  for (const u of run.reverse()) {
    const now = await stat(u.to).catch(() => null);
    const free = !(await lstat(u.from).catch(() => null));
    if (!now && !free) continue; // it is back already
    if (now && (now.size !== u.size || now.mtimeMs !== u.mtime)) edited++; // you worked on it since: it is yours now
    else if (now && free && (await rename(u.to, u.from).then(() => true, () => false))) back++;
    else keep.unshift({ ...u, tried: true });
    for (let d = dirname(u.to); d !== u.dir && d.startsWith(u.dir!); d = dirname(d)) dirs.add(d);
  }
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) await rmdir(d).catch(() => undefined); // only works on an empty folder
  const say = [`Put ${back} ${back === 1 ? 'file' : 'files'} back.`, edited && `${edited} changed since, so I left ${edited === 1 ? 'it' : 'them'}.`, keep.length && `${keep.length} could not go back. Close open files, then say undo the sort again.`];
  return { say: say.filter(Boolean).join(' '), keep: back || !run.every((u) => u.tried) ? keep : [] }; // twice for nothing: give up, so an older sort can be undone
}

/** Opens a local file in the user's default web browser (read from the Windows URL association). False if none found. */
async function openInBrowser(path: string): Promise<boolean> {
  const url = pathToFileURL(path).href;
  const reg = (args: string[]) => new Promise<string>((res) => execFile('reg', args, { windowsHide: true }, (_e, out) => res(String(out ?? ''))));
  const prog = /ProgId\s+REG_SZ\s+(\S+)/.exec(await reg(['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', '/v', 'ProgId']))?.[1];
  const cmd = prog && /REG_\w+\s+"([^"]+\.exe)"/i.exec(await reg(['query', `HKCR\\${prog}\\shell\\open\\command`, '/ve']))?.[1];
  if (!cmd) return false; // the caller falls back to shell.openPath; never build a cmd.exe line from a file name
  return new Promise((res) => {
    const child = spawn(cmd, [url], { detached: true, stdio: 'ignore', windowsHide: false });
    child.on('error', () => res(false));
    child.on('spawn', () => (child.unref(), res(true)));
  });
}

/** "name (1).ext", "name (2).ext"... never overwrite. */
export async function freeName(dir: string, name: string, taken?: Set<string>): Promise<string> {
  const e = extname(name);
  const stem = name.slice(0, name.length - e.length);
  for (let i = 0; i < 1000; i++) {
    const p = join(dir, i === 0 ? name : `${stem} (${i})${e}`);
    if (!taken?.has(p.toLowerCase()) && !(await lstat(p).catch(() => null))) return p;
  }
  throw new ToolError('There are many copies with that name. Please rename one first.');
}

async function destDir(dest: string): Promise<string> {
  const d = resolveDestRoot(dest, roots());
  if (!d) throw new ToolError("I may not put things there. Pick another folder, like your Desktop.", 'refuse');
  const g = await guardPath(d, roots());
  if (!g.ok) throw new ToolError(g.reason === 'missing' ? "I can't find that folder. What is its name?" : 'I may not use that folder. Please pick another one.', 'refuse');
  if (!(await stat(g.real)).isDirectory()) throw new ToolError("That's a file, not a folder. Which folder do you mean?", 'refuse');
  return g.real;
}

const fp = async (src: string, dir: string) => {
  const s = await stat(src).catch(() => null);
  return `${src}|${s?.size}|${s?.mtimeMs}|${dir}`;
};

type CopyArgs = { ref: string; dest: string; newName?: string };

async function change(a: CopyArgs, ctx: Ctx) {
  const src = await resolveFile(ref(a.ref, ctx), ctx, false, true); // true: if it is gone, never switch to another file by itself
  if (typeof src !== 'string') throw new ToolError('That file moved. Ask me to find it again, then we go on.');
  const dir = await destDir(a.dest);
  const st = await stat(src);
  return { src, dir, st, name: a.newName ? a.newName + (/\.[a-z][a-z0-9]{0,5}$/i.test(a.newName) ? '' : extname(src)) : basename(src) };
}

async function doChange(kind: 'copy' | 'move', a: CopyArgs, ctx: Ctx) {
  const { src, dir, st, name } = await change(a, ctx);
  const to = await freeName(dir, name);
  try {
    if (kind === 'copy') await copyFile(src, to, constants.COPYFILE_EXCL);
    else {
      try {
        await rename(src, to);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
        // Across drives: copy, verify size, then remove the source. A failure leaves the source untouched.
        await copyFile(src, to, constants.COPYFILE_EXCL);
        if ((await stat(to)).size !== st.size) throw new Error('size-mismatch');
        await unlink(src);
      }
    }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    // Never leave a partial copy while the source still exists. EEXIST means someone else's file took the name: leave it alone.
    if (code !== 'EEXIST' && (await lstat(src).catch(() => null))) await unlink(to).catch(() => undefined);
    throw new ToolError(code === 'EBUSY' || code === 'EPERM' ? 'That file is open somewhere. Please close it, then ask me again.' : `The ${kind} didn't work, so nothing changed. Please ask me once more.`);
  }
  const done = await stat(to);
  const undo = await writeUndo([...(await readUndo()), { kind, from: src, to, size: done.size, mtime: done.mtimeMs, at: Date.now() }]);
  return { card: { title: kind === 'copy' ? 'Copied' : 'Moved', body: `${src}\n→ ${to}${undo ? '\nUndo works for 10 minutes.' : ''}` }, say: `${kind === 'copy' ? 'Copied' : 'Moved'}. ${undo ? 'Say "undo that" within ten minutes to go back.' : "Your disk won't let me save, so I can't undo this one."}` };
}

export const fileTools: Record<string, Tool<any>> = {
  'file.search': {
    run: async (q: Query, ctx) => runSearch(q, ctx),
  },
  'file.read': {
    async run(a: { ref: string; question: string }, ctx) {
      const r = await resolveFile(ref(a.ref, ctx), ctx);
      if (typeof r !== 'string') return { items: r.retry, say: r.say };
      if (getProvider() === 'gemini') {
        // Cloud brain: file text leaves only with the toggle on. That toggle is the consent: a second box here hung behind other windows.
        if (!rt.settings().sendFileContents) throw new ToolError("I may not read files yet. Allow 'Send file contents' in AI keys and setup.", 'refuse');
      }
      const x = await extractText(r);
      if ('problem' in x) {
        const say = x.problem === 'scanned' ? "That one is only a picture of text. Open it, then ask about my screen." : x.problem === 'unreadable' ? 'That file is open somewhere. Please close it, then ask me again.' : "I can't read that kind of file. You can open it yourself.";
        return { say, failed: true };
      }
      if (getProvider() === 'gemini' && isStatement(x.text) && !(await rt.ask({ action: 'Read this bank statement. The AI sees the entries, card and account numbers stay hidden', source: basename(r), dest: 'The online AI', size: '-' }, ctx.signal))) return { say: 'Okay, it stays closed.' };
      // A table is counted by a command, never by an AI that reads it: that gave a shop two wrong totals in a row.
      if (/\.(csv|tsv)$/i.test(r)) return (await import('./hands.js')).handsTools['agent.do'].run({ goal: `${ctx.userText}\nThe file: ${r}` }, ctx);
      const parts = chunks(x.text);
      let data = x.text;
      if (parts.length > 1) {
        const idx = new MiniSearch({ fields: ['t'], storeFields: ['t'] });
        idx.addAll(parts.map((t, id) => ({ id, t })));
        const top = idx.search(a.question, { fuzzy: 0.2, prefix: true }).slice(0, 3);
        data = (top.length ? top.map((h) => String(h.t)) : parts.slice(0, 3)).join('\n...\n');
      }
      const ans = await answer(a.question, data, ctx.signal);
      // File contents are never spoken (they would go to text-to-speech): the answer stays on the card.
      return { card: { title: basename(r), body: ans, show: true }, say: 'I read it. The answer is on the card.' };
    },
  },
  'file.open': {
    async run(a: { ref: string; browser?: boolean }, ctx) {
      const r = await resolveFile(ref(a.ref, ctx), ctx, true);
      if (typeof r !== 'string') return { items: r.retry, say: r.say };
      if (isExecutable(r) && !rt.full()) throw new ToolError("That's a program, so please start it yourself. I can show you its folder.", 'refuse');
      if (a.browser && (await openInBrowser(r))) return { sayKind: 'done' };
      const err = await shell.openPath(r);
      if (err) throw new ToolError("Windows couldn't open it. Maybe this PC has no app for that file.");
      return { sayKind: 'done' };
    },
  },
  'file.reveal': {
    async run(a: { ref: string }, ctx) {
      const r = await resolveFile(ref(a.ref, ctx), ctx, true);
      if (typeof r !== 'string') return { items: r.retry, say: r.say };
      shell.showItemInFolder(r);
      return { say: `It's in ${basename(join(r, '..'))}.` };
    },
  },
  'file.copy': {
    async prepare(a: CopyArgs, ctx) {
      const { src, dir, st, name } = await change(a, ctx);
      return { action: 'Copy file', source: src, dest: join(dir, name), size: fmtSize(st.size), fingerprint: () => fp(src, dir) };
    },
    run: (a: CopyArgs, ctx) => doChange('copy', a, ctx),
  },
  'file.move': {
    async prepare(a: CopyArgs, ctx) {
      const { src, dir, st, name } = await change(a, ctx);
      return { action: a.newName ? 'Move and rename file' : 'Move file', source: src, dest: join(dir, name), size: fmtSize(st.size), fingerprint: () => fp(src, dir) };
    },
    run: (a: CopyArgs, ctx) => doChange('move', a, ctx),
  },
  'file.delete': {
    async prepare(a: { ref: string }, ctx) {
      const r = await resolveFile(ref(a.ref, ctx), ctx, true, true);
      if (typeof r !== 'string') throw new ToolError(r.say ?? 'That file moved. Ask me to find it again, then we go on.');
      return { action: 'Move to the Recycle Bin', source: r, dest: 'Recycle Bin', size: fmtSize((await stat(r)).size), fingerprint: () => fp(r, '') };
    },
    async run(a: { ref: string }, ctx) {
      const r = await resolveFile(ref(a.ref, ctx), ctx, true, true);
      if (typeof r !== 'string') throw new ToolError('That file moved. Ask me to find it again, then we go on.');
      await shell.trashItem(r).catch(() => {
        throw new ToolError('That file is open somewhere. Please close it, then ask me again.');
      });
      return { say: `${basename(r)} is in the Recycle Bin.` };
    },
  },
  'file.undo': {
    async run(_a, ctx) {
      const log = await readUndo();
      // "Undo the sort" means the last sort, on any day. Without that word only something from the last ten minutes counts.
      const named = /\b(?:un)?sort|\bclean ?up|\btidy/i.test(ctx.userText);
      const u = log.findLast((x) => (named ? x.run : Date.now() - x.at < UNDO_MS));
      if (!u) throw new ToolError(named ? 'There is no sorted folder I can put back.' : 'There is nothing to undo. I can only undo the last ten minutes.', 'refuse');
      if (u.run) {
        const { say, keep } = await undoRun(log.filter((x) => x.run === u.run));
        await writeUndo(log.flatMap((x) => (x.run === u.run ? keep.filter((k) => k.from === x.from) : [x])));
        return { say };
      }
      log.splice(log.indexOf(u), 1);
      const now = await stat(u.to).catch(() => null);
      if (!now || now.size !== u.size || now.mtimeMs !== u.mtime) {
        await writeUndo(log);
        throw new ToolError('You changed that file since, so I left it alone.', 'refuse');
      }
      if (u.kind === 'copy') await unlink(u.to); // removes only the copy Couch made
      else {
        if (await lstat(u.from).catch(() => null)) throw new ToolError('Another file has its old place now, so I left it.', 'refuse');
        await rename(u.to, u.from).catch(async (e: NodeJS.ErrnoException) => {
          if (e.code !== 'EXDEV') throw e;
          // Moved across drives: copy back, verify size, then remove, same as the move itself.
          await copyFile(u.to, u.from, constants.COPYFILE_EXCL);
          if ((await stat(u.from)).size !== u.size) throw (await unlink(u.from).catch(() => undefined), new Error('size-mismatch'));
          await unlink(u.to);
        });
      }
      await writeUndo(log);
      return { say: 'Undone. Everything is back as it was.' };
    },
  },
};

/** Card buttons: Open, Show in folder, Copy path. Same guards as the tools. */
export async function cardAction(it: Item, action: 'open' | 'reveal' | 'copyPath') {
  const g = await guardPath(String(it.data.path), roots(), { exactNamed: true });
  if (!g.ok) return false;
  if (action === 'open') return !isExecutable(g.real) && (await shell.openPath(g.real)) === '';
  if (action === 'reveal') shell.showItemInFolder(g.real);
  else clipboard.writeText(g.real);
  return true;
}
