// Is there a newer version? Asked at GitHub once a day, only by the installed app. Nothing about the user goes along.
// He never installs it by himself: the menu gets one more line, and a click on it does the rest. No Electron imports.
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = 'ronaksarda/stickman';

/** "0.10.0" is newer than "0.9.3". Anything that is no plain version is not. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number));
  if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

/** The number of the newest release, or null: this one is the newest. */
export async function newer(mine: string): Promise<string | null> {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'stick' }, signal: AbortSignal.timeout(15_000) });
  const tag = res.ok ? String(((await res.json()) as { tag_name?: unknown }).tag_name) : '';
  return isNewer(tag, mine) ? tag.replace(/^v/, '') : null;
}

/** The installer, on the disk. Only when it is exactly the file that the release lists: a broken or swapped download never runs. */
export async function fetchUpdate(version: string): Promise<string> {
  const get = async (name: string) => {
    const res = await fetch(`https://github.com/${REPO}/releases/download/v${version}/${name}`, { signal: AbortSignal.timeout(10 * 60_000) });
    if (!res.ok) throw new Error(`http ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  };
  const [exe, list] = await Promise.all([get('Stick-Setup.exe'), get('SHA256.txt')]);
  if (createHash('sha256').update(exe).digest('hex') !== /^[0-9a-f]{64}/i.exec(list.toString('utf8').trim())?.[0].toLowerCase()) throw new Error('checksum');
  const file = join(await mkdtemp(join(tmpdir(), 'stick-update-')), 'Stick-Setup.exe');
  await writeFile(file, exe);
  return file;
}
