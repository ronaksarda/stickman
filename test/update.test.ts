// The update: only a really newer version, and only the exact file of the release.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { fetchUpdate, isNewer, newer } from '../electron/update';

afterEach(() => vi.unstubAllGlobals());

it('knows which version is newer', () => {
  for (const [a, b] of [['v0.10.0', '0.9.3'], ['1.0.0', '0.99.99'], ['0.3.1', '0.3.0']]) expect([isNewer(a, b), isNewer(b, a)], a).toEqual([true, false]);
  for (const a of ['0.3.0', 'v0.4.0-beta', 'latest', '', 'undefined']) expect(isNewer(a, '0.3.0'), a).toBe(false);
});

it('no release and no internet are no update', async () => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
  expect(await newer('0.3.0')).toBeNull();
  vi.stubGlobal('fetch', async () => Response.json({ tag_name: 'v0.4.0' }));
  expect(await newer('0.3.0')).toBe('0.4.0');
});

it('a file that is not the one of the release never lands on the disk', async () => {
  const exe = Buffer.from('installer');
  const sum = createHash('sha256').update(exe).digest('hex');
  const serve = (list: string) => vi.stubGlobal('fetch', async (u: string) => new Response(u.endsWith('.exe') ? exe : list));
  serve(`${sum}  Stick-Setup.exe\n`);
  expect(readFileSync(await fetchUpdate('0.4.0'))).toEqual(exe);
  for (const bad of [`${sum.replace(/^./, sum[0] === 'a' ? 'b' : 'a')}  Stick-Setup.exe`, '', 'not found']) {
    serve(bad);
    await expect(fetchUpdate('0.4.0'), bad).rejects.toThrow('checksum');
  }
});
