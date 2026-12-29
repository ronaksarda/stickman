// Which files did he make or change? So "fix the file" means the one he just made, and the old version of a file is never lost.
import { app } from 'electron';
import { copyFile, mkdir, readdir, stat, unlink } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { rt } from './rt';

const homes = () => (['desktop', 'documents', 'downloads', 'pictures'] as const).map((n) => app.getPath(n));

/** Files in the user's folders (and one folder deeper) that changed since then, newest first. */
export async function changedSince(t0: number, dirs = homes()): Promise<string[]> {
  const out: { path: string; at: number }[] = [];
  const look = async (dir: string, deeper: boolean) => {
    for (const e of (await readdir(dir, { withFileTypes: true }).catch(() => [])).slice(0, 500)) {
      const path = join(dir, e.name);
      if (e.isDirectory() && deeper) await look(path, false);
      else if (e.isFile()) {
        const s = await stat(path).catch(() => null);
        if (s && Math.max(s.mtimeMs, s.birthtimeMs) >= t0) out.push({ path, at: s.mtimeMs });
      }
    }
  };
  for (const d of dirs) await look(d, true);
  return out.sort((a, b) => b.at - a.at).slice(0, 8).map((f) => f.path);
}

const WRITES = /\b(Set-Content|Add-Content|Out-File|Export-Csv|Edit-File|Move-Item|Rename-Item|Copy-Item|WriteAll\w+|SaveAs|\.Save\(|Clear-Content|open\(.+['"][wa])|>/i;
export const copies = () => join(rt.userData, 'file-backups');

/** Before a command that writes: a copy of every file of theirs that it names. */
export async function keepCopies(command: string, dirs = homes(), to = copies()): Promise<string[]> {
  if (!WRITES.test(command)) return [];
  const names = [...command.matchAll(/[A-Za-z]:[\\/][^'"|;<>*?\r\n]+?\.\w{2,5}\b|[\p{L}\p{N}_][\p{L}\p{N} _().-]*\.\w{2,5}\b/gu)].map((m) => m[0].trim());
  const kept: string[] = [];
  for (const n of new Set(names)) {
    for (const path of /^[A-Za-z]:/.test(n) ? [n] : dirs.map((d) => join(d, basename(n)))) {
      const s = await stat(path).catch(() => null);
      if (!s?.isFile() || s.size > 50_000_000 || kept.length > 20) continue;
      await mkdir(to, { recursive: true });
      const day = new Date().toLocaleString('sv-SE').replace(/[: ]/g, '-');
      const copy = join(to, `${basename(path, extname(path))} (${day})${extname(path)}`);
      await copyFile(path, copy).then(() => kept.push(copy), () => undefined);
    }
  }
  if (kept.length) for (const f of await readdir(to)) if (Date.now() - (await stat(join(to, f)).catch(() => null))?.ctimeMs! > 30 * 86_400_000) await unlink(join(to, f)).catch(() => undefined);
  return kept;
}
