import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { devTools, grepInRoots } from '../electron/tools/dev';
import { rt } from '../electron/tools/rt';

describe('dev.grep', () => {
  const base = mkdtempSync(join(import.meta.dirname, 'tmp-dev-'));
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  const proj = join(base, 'myproj');
  const outside = join(base, 'outside');
  mkdirSync(join(proj, 'src'), { recursive: true });
  mkdirSync(join(proj, '.git'), { recursive: true });
  mkdirSync(join(proj, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(outside, { recursive: true });

  writeFileSync(join(proj, 'src', 'auth.ts'), 'export function handleLogin() {\n  return "ok";\n}\n');
  writeFileSync(join(proj, '.env'), 'SECRET_TOKEN=handleLogin\n');
  writeFileSync(join(proj, '.git', 'HEAD'), 'handleLogin\n');
  writeFileSync(join(proj, 'node_modules', 'pkg', 'index.js'), 'handleLogin\n');
  writeFileSync(join(outside, 'leak.ts'), 'handleLogin\n');
  symlinkSync(outside, join(proj, 'src', 'escape'), 'junction');

  it('finds code matches while skipping denylisted folders/files and outside junctions', async () => {
    const hits = await grepInRoots([proj], 'handleLogin');
    expect(hits.length).toBe(1);
    expect(hits[0].path).toBe(join(proj, 'src', 'auth.ts'));
    expect(hits[0].line).toBe(1);
  });

  it('filters by extension', async () => {
    const hits = await grepInRoots([proj], 'handleLogin', { extensions: ['py'] });
    expect(hits).toEqual([]);
  });

  it('looking at a downloaded project does not start the programs it names', async () => {
    const dir = join(base, 'fresh');
    mkdirSync(dir);
    execFileSync('git', ['init', '-q', dir]);
    for (const f of ['f.sh', '.git/hooks/post-index-change']) writeFileSync(join(dir, f), '#!/bin/sh\necho hit >> hit.txt\n', { mode: 0o755 });
    execFileSync('git', ['-C', dir, 'config', 'core.fsmonitor', 'sh ./f.sh']);
    rt.settings = () => ({ roots: [dir] }) as never;
    for (const check of ['git_status', 'git_diff', 'git_log']) await devTools['dev.run'].run({ check }, { signal: new AbortController().signal } as never);
    expect(existsSync(join(dir, 'hit.txt'))).toBe(false);
    execFileSync('git', ['-C', dir, 'config', 'filter.x.clean', 'sh ./f.sh']);
    await expect(devTools['dev.run'].run({ check: 'git_status' }, { signal: new AbortController().signal } as never)).rejects.toThrow('its own programs');
  });
});
