import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { dropKept, readKept, writeKept } from '../electron/kept';

const dir = mkdtempSync(join(tmpdir(), 'kept-'));

it('a damaged file is read from its copy, a deleted one stays deleted', () => {
  const f = join(dir, 'facts.json');
  expect(readKept(f)).toBe(null);
  expect(writeKept(f, '["I like tea"]')).toBe(true);
  for (const bad of ['', '["I li', '\0\0\0', 'null']) {
    writeFileSync(f, bad);
    expect(readKept(f), bad).toEqual(['I like tea']);
  }
  dropKept(f);
  expect([existsSync(f), existsSync(`${f}.bak`), readKept(f)]).toEqual([false, false, null]);
});

it('a disk that refuses is told, and what was there stays', () => {
  const f = join(dir, 'a.json');
  writeKept(f, '[1]');
  mkdirSync(`${f}.tmp`);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  expect(writeKept(f, '[2]')).toBe(false);
  expect(readFileSync(f, 'utf8')).toBe('[1]');
});
