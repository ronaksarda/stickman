// Sorting works on real files in a throwaway folder.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

const base = mkdtempSync(join(import.meta.dirname, 'tmp-sort-')); // not under %TEMP%: that is in AppData, which he never touches
vi.mock('electron', () => ({ app: { getPath: (n: string) => join(base, n) }, shell: {}, clipboard: {}, dialog: {} }));
const { counts, doSort, monthOf, placeFor, planSort, sortTools } = await import('../electron/tools/sort');
const { fileTools } = await import('../electron/tools/files');
const { quickSteps } = await import('../electron/policy');
const { rt } = await import('../electron/tools/rt');
afterAll(() => rmSync(base, { recursive: true, force: true }));

const dir = join(base, 'downloads');
const OLD = Date.parse('2026-03-05T12:00:00') / 1000;
const put = (name: string, text = name, at = OLD) => (writeFileSync(join(dir, name), text), utimesSync(join(dir, name), at, at));
const ctx = (userText = '') => ({ requestId: 'x', userText, signal: new AbortController().signal, prev: null, last: [] });
const all = () => (readdirSync(dir, { recursive: true, withFileTypes: true }) as import('node:fs').Dirent[]).filter((e) => e.isFile()).map((e) => relative(dir, join(e.parentPath, e.name)).replace(/\\/g, '/')).sort();

beforeEach(() => {
  for (const d of ['downloads', 'data', 'outside']) rmSync(join(base, d), { recursive: true, force: true }), mkdirSync(join(base, d));
  for (const d of ['desktop', 'documents']) mkdirSync(join(base, d), { recursive: true });
  rt.userData = join(base, 'data');
  rt.settings = () => ({ roots: [dir] }) as never;
});

it('knows where things go', () => {
  const p = (n: string) => placeFor(n, OLD * 1000)?.replace(/\\/g, '/') ?? null;
  expect(p('invoice.PDF')).toBe('Documents/2026-03');
  expect(p('Screenshot 2026-11-02 101010.png')).toBe('Screenshots/2026-11');
  expect(p('IMG-20260704-WA0012.jpg')).toBe('WhatsApp/2026-07');
  expect(p('WhatsApp Image 2026-05-01 at 10.00.00.jpeg')).toBe('WhatsApp/2026-05');
  expect(p('IMG_20260704_101500.jpg')).toBe('Pictures/2026-07'); // a camera picture is not from WhatsApp
  expect(p('setup.exe')).toBe('Installers');
  expect(p('project.zip')).toBe('Archives');
  for (const n of ['thing.xyz', 'noending', 'game.lnk', 'movie.mp4.crdownload', 'key.pem']) expect(p(n), n).toBeNull();
  expect(monthOf('order 20261399.pdf', OLD * 1000)).toBe('2026-03'); // month 13 is a number, not a date
});

it('sorts, keeps the oldest of two equal files, and undo brings back every byte', async () => {
  put('a.pdf'), put('b.jpg'), put('tool.exe'), put('odd.xyz'), put('.hidden.pdf'), put('passwords-secret.txt');
  put('photo.png', 'same', OLD), put('photo (1).png', 'same', OLD + 60), put('other.png', 'sam3', OLD);
  put('fresh.pdf', 'x', Date.now() / 1000); // just arrived
  mkdirSync(join(dir, 'My trip')), writeFileSync(join(dir, 'My trip', 'x.pdf'), 'x');
  const before = all();
  const info = await sortTools['folder.sort'].prepare!({ name: 'downloads' }, ctx());
  expect(info).toMatchObject({ action: 'Sort 6 files into folders', source: dir });
  expect(all()).toEqual(before); // looking changes nothing
  const out = await sortTools['folder.sort'].run({ name: 'downloads' }, ctx());
  expect(out.say).toContain('Sorted 6 files');
  expect(all()).toEqual(['.hidden.pdf', 'Documents/2026-03/a.pdf', 'Duplicates/photo (1).png', 'Installers/tool.exe', 'My trip/x.pdf', 'Pictures/2026-03/b.jpg', 'Pictures/2026-03/other.png', 'Pictures/2026-03/photo.png', 'fresh.pdf', 'odd.xyz', 'passwords-secret.txt']);
  expect((await fileTools['file.undo'].run({}, ctx('undo the sort'))).say).toBe('Put 6 files back.');
  expect(all()).toEqual(before);
  expect(readFileSync(join(dir, 'a.pdf'), 'utf8')).toBe('a.pdf');
  expect(statSync(join(dir, 'a.pdf')).mtimeMs).toBe(OLD * 1000);
  expect(readdirSync(dir).sort()).toEqual(['.hidden.pdf', 'My trip', 'a.pdf', 'b.jpg', 'fresh.pdf', 'odd.xyz', 'other.png', 'passwords-secret.txt', 'photo (1).png', 'photo.png', 'tool.exe']); // no empty folders left
}, 30_000);

it('never overwrites: a second file with the same name gets a number, going and coming back', async () => {
  mkdirSync(join(dir, 'Documents', '2026-03'), { recursive: true });
  writeFileSync(join(dir, 'Documents', '2026-03', 'a.pdf'), 'was here first');
  put('a.pdf', 'new');
  await doSort(await planSort(dir));
  expect(readFileSync(join(dir, 'Documents/2026-03/a.pdf'), 'utf8')).toBe('was here first');
  expect(readFileSync(join(dir, 'Documents/2026-03/a (1).pdf'), 'utf8')).toBe('new');
  put('a.pdf', 'third'); // something else took the old place
  expect((await fileTools['file.undo'].run({}, ctx())).say).toContain('1 could not go back');
  expect(readFileSync(join(dir, 'a.pdf'), 'utf8')).toBe('third');
  expect(existsSync(join(dir, 'Documents/2026-03/a (1).pdf'))).toBe(true);
  rmSync(join(dir, 'a.pdf')); // the place is free again: the second try works
  expect((await fileTools['file.undo'].run({}, ctx('undo the sort'))).say).toBe('Put 1 file back.');
  expect(readFileSync(join(dir, 'a.pdf'), 'utf8')).toBe('new');
}, 30_000);

it('leaves projects, programs, links to elsewhere and folders outside alone', async () => {
  put('a.pdf');
  const sort = (name: string) => sortTools['folder.sort'].prepare!({ name }, ctx());
  for (const f of ['shop/docs', 'Stick projects/snake', 'page', 'syntax']) mkdirSync(join(dir, f), { recursive: true });
  put('shop/package.json', '{}'), put('shop/docs/a.png'), put('Stick projects/snake/a.png'), put('page/index.html'), put('page/a.png'), put('syntax/a.png');
  for (const f of ['docs', 'snake', 'page']) await expect(sort(f), f).rejects.toMatchObject({ line: expect.stringContaining('project') });
  await expect(sort('tax')).rejects.toMatchObject({ line: expect.stringContaining('I only found syntax') }); // near is not enough
  expect(await sort('syntax')).toMatchObject({ action: 'Sort 1 file into folders' });
  symlinkSync(join(base, 'outside'), join(dir, 'Documents'), 'junction');
  await doSort(await planSort(dir));
  expect(readdirSync(join(base, 'outside'), { recursive: true }).filter((f) => String(f).endsWith('.pdf'))).toEqual([]);
  expect(existsSync(join(dir, 'a.pdf'))).toBe(true);
  rt.settings = () => ({ roots: [join(base, 'documents')] }) as never;
  await expect(sortTools['folder.sort'].prepare!({ name: 'downloads' }, ctx())).rejects.toMatchObject({ line: expect.stringContaining('Allowed folders') });
}, 30_000);

it('a file that changed after the plan stays, and without a way back nothing moves', async () => {
  put('a.pdf'), put('b.pdf');
  const p = await planSort(dir);
  put('a.pdf', 'edited meanwhile');
  expect(await doSort(p)).toMatchObject({ stuck: 1 });
  expect(existsSync(join(dir, 'a.pdf'))).toBe(true);
  put('c.pdf');
  rt.userData = join(base, 'not-there');
  await expect(doSort(await planSort(dir))).rejects.toMatchObject({ line: expect.stringContaining('moved nothing') });
  expect(existsSync(join(dir, 'c.pdf'))).toBe(true);
}, 30_000);

it('a second sort does not cost the first one its way back, and an old sort needs its name', async () => {
  put('a.pdf');
  await doSort(await planSort(dir));
  put('b.jpg');
  await doSort(await planSort(dir));
  await doSort({ dir, moves: [{ from: join(dir, 'gone.pdf'), name: 'gone.pdf', to: 'Documents', size: 1, mtime: 1 }], left: 0 }); // moves nothing
  const undo = (t: string) => fileTools['file.undo'].run({}, ctx(t)).then((o) => o.say, (e: { line: string }) => e.line);
  const log = join(base, 'data', 'undo.json');
  writeFileSync(log, readFileSync(log, 'utf8').replace(/"at":\d+/g, '"at":1000')); // long ago
  expect(await undo('undo that')).toContain('nothing to undo');
  expect(await undo('undo the clean up')).toBe('Put 1 file back.');
  expect(all()).toEqual(['Documents/2026-03/a.pdf', 'b.jpg']);
  expect(await undo('undo the sort')).toBe('Put 1 file back.');
  expect(all()).toEqual(['a.pdf', 'b.jpg']);
  expect(await undo('undo the sort')).toContain('no sorted folder');
}, 30_000);

it('understands how people ask for it, and nothing that only sounds like it', () => {
  const sort = (name: string) => [{ tool: 'folder.sort', args: { name } }];
  for (const t of ['sort my downloads', 'Can you sort out my downloads folder?', 'organise the files in my downloads', 'clean up my download folder', 'sort my files', 'sort files out', 'sort my files out']) expect(quickSteps(t), t).toEqual(sort('downloads'));
  expect(quickSteps('tidy up the desktop')).toEqual(sort('desktop'));
  expect(quickSteps('organize the tax folder')).toEqual(sort('tax'));
  expect(quickSteps('undo the sort')).toEqual([{ tool: 'file.undo', args: {} }]);
  for (const t of ['sort my emails', 'clean up my code', 'sort out my life', 'sort this list', 'clean up the code in the app folder', 'sort files by date in the tax folder', 'organize my notes into a folder', 'clean the kitchen']) expect(quickSteps(t), t).toBeNull();
  expect(counts([{ to: 'Pictures' }, { to: 'Pictures' }, { to: 'Archives' }])).toBe('2 Pictures, 1 Archives');
});
