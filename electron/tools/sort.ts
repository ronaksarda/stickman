// Sorts a messy folder: "sort my downloads". Pictures go to Pictures/2026-12, PDFs to Documents/2026-12, installers to Installers...
// The rules come from the owner's own project Downloads Janitor (github.com/ronaksarda/document-janitor), moved to TypeScript.
//
// What it never does: delete, overwrite, touch a folder inside, or open a file that is only in the cloud. Unknown files stay where they are.
// You see the plan first and tap Yes. "Undo the sort" puts every file back.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, readdir, realpath, rename } from 'node:fs/promises';
import { basename, dirname, extname, join, sep } from 'node:path';
import { guardPath, isDenied, isInside } from '../policy';
import { attrOf, isHiddenAttr, isPlaceholder, UNKNOWN, winAttrsOf } from './extract';
import { freeName, keepRun, trimRun, type Undo } from './files';
import { findFolder, KNOWN, tidy } from './folders';
import { fmtSize, rt, ToolError, type Tool } from './rt';

const KINDS: [folder: string, byMonth: boolean, exts: string][] = [
  ['Installers', false, 'exe msi msix msixbundle appx dmg apk'],
  ['Documents', true, 'pdf doc docx odt rtf xls xlsx ods csv ppt pptx odp txt epub'],
  ['Pictures', true, 'jpg jpeg png gif webp svg bmp tif tiff heic avif'],
  ['Videos', true, 'mp4 mov avi mkv webm m4v'],
  ['Audio', true, 'mp3 wav flac m4a aac ogg opus'],
  ['Archives', false, 'zip rar 7z tar gz bz2'],
];
const FRESH_MS = 10 * 60_000; // younger than ten minutes: it may still be downloading, or you are working on it

const extOf = (name: string) => extname(name).slice(1).toLowerCase();
const kindOf = (name: string) => KINDS.find(([, , exts]) => exts.split(' ').includes(extOf(name)));

/** The month a file belongs to: from its name when there is a date in it, else from when it was last changed. */
export function monthOf(name: string, mtime: number): string {
  const m = /(?:^|\D)(20\d\d)[-_]?(0[1-9]|1[0-2])(?:[-_]?(?:0[1-9]|[12]\d|3[01]))(?:\D|$)/.exec(name) ?? /(?:^|\D)(20\d\d)[-_](0[1-9]|1[0-2])(?:\D|$)/.exec(name);
  const d = new Date(mtime);
  return m ? `${m[1]}-${m[2]}` : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Where a file goes, or null: he does not know this kind, so it stays. */
export function placeFor(name: string, mtime: number): string | null {
  const month = monthOf(name, mtime);
  const kind = kindOf(name);
  if (!kind) return null;
  if (/^screen ?(shot|recording)/i.test(name)) return join('Screenshots', month);
  if (/^whatsapp (image|video|audio|ptt|document)\b|^(img|vid|aud|ptt|doc|stk)-\d{8}-wa\d+/i.test(name)) return join('WhatsApp', month);
  return kind[1] ? join(kind[0], month) : kind[0];
}

type Move = { from: string; name: string; to: string; size: number; mtime: number };
type Plan = { dir: string; moves: Move[]; left: number };

const sha = (path: string) =>
  new Promise<string>((res) => {
    const h = createHash('sha256');
    createReadStream(path).on('data', (d) => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', () => res(`unreadable ${path}`));
  });

/** Looks only, changes nothing. */
export async function planSort(dir: string, now = Date.now(), signal?: AbortSignal): Promise<Plan> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => {
    throw new ToolError("Windows doesn't let me into that folder. Please pick another one.");
  });
  const names = entries.filter((e) => e.isFile() && !/^[.~]/.test(e.name) && !isDenied(join(dir, e.name))).map((e) => e.name);
  const attrs = await winAttrsOf(names.map((n) => join(dir, n))); // hidden, or only in the cloud
  if (attrs.has(UNKNOWN)) throw new ToolError('Windows is busy right now. Please ask me again in a minute.');
  const files: (Move & { cloud: boolean })[] = [];
  let left = 0;
  for (const name of names) {
    const from = join(dir, name);
    const a = attrOf(attrs, from);
    const st = await lstat(from).catch(() => null);
    if (!st || isHiddenAttr(a)) continue;
    const to = now - st.mtimeMs < FRESH_MS ? null : placeFor(name, st.mtimeMs);
    if (to) files.push({ from, name, to, size: st.size, mtime: st.mtimeMs, cloud: isPlaceholder(a) });
    else left++;
  }
  // The same file twice: the oldest one is sorted normally, the copies go to Duplicates. Only files of the same size are compared,
  // and a file that is only in the cloud is never opened, because that would download it.
  files.sort((a, b) => a.mtime - b.mtime || a.name.length - b.name.length || a.name.localeCompare(b.name));
  const bySize = new Map<number, typeof files>();
  for (const f of files) if (f.size && !f.cloud) (bySize.get(f.size) ?? bySize.set(f.size, []).get(f.size)!).push(f); // not a new list each time: 20,000 files held him up
  for (const same of bySize.values()) {
    if (same.length < 2) continue;
    const seen = new Set<string>();
    for (const f of same) {
      if (signal?.aborted) throw new ToolError('Stopped. Nothing was moved.', 'cancel');
      const h = await sha(f.from);
      if (seen.has(h)) f.to = 'Duplicates';
      seen.add(h);
    }
  }
  return { dir, moves: files.map(({ cloud: _, ...m }) => m), left };
}

/** "12 Pictures, 3 Documents" */
export function counts(moves: { to: string }[]): string {
  const n = new Map<string, number>();
  for (const m of moves) n.set(m.to.split(sep)[0], (n.get(m.to.split(sep)[0]) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(', ');
}

const PROJECT = /^(\.git|package\.json|pyproject\.toml|requirements\.txt|cargo\.toml|cmakelists\.txt|node_modules)$|\.(sln|csproj)$/i;
const LOOSE = /^index\.html?$|\.dll$/i; // in Downloads these are just files, in any other folder they mean a web page or a program

/** Moving the files of a program or a project breaks it, also when the folder is only a part of one. */
async function isProject(dir: string, roots: string[], known: boolean): Promise<boolean> {
  for (let d = dir; ; d = dirname(d)) {
    if (/^stick projects$/i.test(basename(d))) return true;
    const names = await readdir(d).catch(() => []);
    if (names.some((n) => PROJECT.test(n) || (!known && d === dir && LOOSE.test(n)))) return true;
    if (roots.some((r) => isInside(r, d)) || dirname(d) === d) return false; // an allowed folder: high enough
  }
}

async function plan(name: string, signal: AbortSignal): Promise<Plan> {
  const found = await findFolder(name);
  if (!found) throw new ToolError(`I can't find a folder called ${name}. Is the name a bit different?`);
  const g = await guardPath(found, rt.settings().roots);
  if (!g.ok) throw new ToolError(g.reason === 'outside' ? 'I may not look there yet. Right-click me, More settings, Allowed folders, to add it.' : 'I may not use that folder. Please pick another one.', 'refuse');
  const known = tidy(name) in KNOWN;
  // "The tax folder" must not become "Syntax": a folder is only sorted when its name was said in full.
  if (!known && basename(found).toLowerCase() !== tidy(name)) throw new ToolError(`I only found ${basename(found)}. If you mean that one, say "sort the ${basename(found)} folder".`, 'clarify');
  const roots = await Promise.all(rt.settings().roots.map((r) => realpath(r).catch(() => r)));
  if (await isProject(g.real, roots, known)) throw new ToolError('That folder belongs to a program or a project. Sorting it would break it.', 'refuse');
  const p = await planSort(g.real, Date.now(), signal);
  if (!p.moves.length) throw new ToolError(p.left ? `Nothing to sort in ${basename(g.real)}. ${p.left === 1 ? 'One file is' : `${p.left} files are`} less than ten minutes old or of a kind I don't know, so I leave ${p.left === 1 ? 'it' : 'them'}.` : `${basename(g.real)} is tidy already.`, 'clarify');
  return p;
}

/** Moves what the plan says. The way back is written down before the first file moves, so even a crash can be undone. */
export async function doSort(p: Plan, signal?: AbortSignal): Promise<{ done: Move[]; stuck: number }> {
  const run = randomUUID();
  const log: Undo[] = [];
  const taken = new Set<string>();
  const made = new Set<string>();
  const todo: { m: Move; to: string }[] = [];
  for (const m of p.moves) {
    const dir = join(p.dir, m.to);
    if (!made.has(dir)) {
      await mkdir(dir, { recursive: true }).catch(() => undefined);
      const real = await realpath(dir).catch(() => '');
      if (!isInside(real, p.dir)) continue; // a file has that name, or it is a link to somewhere else
      made.add(dir);
    }
    const to = await freeName(dir, m.name, taken);
    taken.add(to.toLowerCase());
    todo.push({ m, to });
    log.push({ kind: 'move', from: m.from, to, size: m.size, mtime: m.mtime, at: Date.now(), run, dir: p.dir });
  }
  await keepRun(log);
  const done: Move[] = [];
  for (const { m, to } of todo) {
    if (signal?.aborted) break;
    const now = await lstat(m.from).catch(() => null);
    if (!now || now.size !== m.size || now.mtimeMs !== m.mtime || (await lstat(to).catch(() => null))) continue; // changed since the plan
    if (await rename(m.from, to).then(() => true, () => false)) done.push(m); // open in another program: it stays
  }
  await trimRun(run, new Set(done.map((m) => m.from)));
  return { done, stuck: p.moves.length - done.length };
}

export const sortTools: Record<string, Tool<any>> = {
  'folder.sort': {
    async prepare(a: { name: string }, ctx) {
      const p = await plan(a.name, ctx.signal);
      const print = (x: Plan) => createHash('sha1').update(JSON.stringify([x.dir, x.moves.map((m) => [m.from, m.to, m.size, m.mtime])])).digest('hex');
      return {
        action: `Sort ${p.moves.length} ${p.moves.length === 1 ? 'file' : 'files'} into folders`,
        source: p.dir,
        dest: `${counts(p.moves)}${p.left ? `. ${p.left} stay` : ''}`,
        size: fmtSize(p.moves.reduce((n, m) => n + m.size, 0)),
        fingerprint: async () => print(p),
      };
    },
    async run(a: { name: string }, ctx) {
      const p = await plan(a.name, ctx.signal);
      const { done, stuck } = await doSort(p, ctx.signal);
      if (!done.length) throw new ToolError('I could not move them. Please close open files, then ask again.');
      const list = done.slice(0, 200).map((m) => `${m.name} → ${m.to}`);
      return {
        card: { title: 'Sorted', body: `${p.dir}\n${counts(done)}\n\n${list.join('\n')}${done.length > 200 ? `\nand ${done.length - 200} more` : ''}\n\nSay "undo the sort" to put them back.` },
        say: `Sorted ${done.length} ${done.length === 1 ? 'file' : 'files'}: ${counts(done)}.${stuck ? ` ${stuck} would not move.` : ''} To go back, say undo the sort.`,
      };
    },
  },
};
