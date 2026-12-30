// "Send file names" and "send file contents" off: what our own code looks up for a job says neither.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';

const home = mkdtempSync(join(process.cwd(), 'names-')); // not the temp folder: that is in AppData, where he never looks
vi.mock('electron', () => ({ app: { getPath: (n: string) => join(home, n), on: () => undefined }, shell: {}, screen: {}, BrowserWindow: class {}, powerMonitor: {} }));
const { dataFor, drawingFor, drew, folderFor, textFor } = await import('../electron/tools/hands');
const { setProvider } = await import('../electron/gemma');
const { rt } = await import('../electron/tools/rt');
afterAll(() => rmSync(home, { recursive: true, force: true }));

it('names and contents stay here when they are switched off', async () => {
  for (const d of ['desktop', 'documents', 'downloads', 'pictures']) mkdirSync(join(home, d));
  mkdirSync(join(home, 'pictures', 'goa'));
  writeFileSync(join(home, 'pictures', 'goa', 'beach.jpg'), 'x');
  writeFileSync(join(home, 'desktop', 'my divorce notes.txt'), 'rain in june');
  writeFileSync(join(home, 'desktop', 'sales mom.csv'), 'Client,Amount\nHolm,5\n');
  setProvider('gemini');
  const looks = async (sendFileNames: boolean, sendFileContents: boolean, roots = [home]) => {
    rt.settings = () => ({ sendFileNames, sendFileContents, roots }) as never;
    return (await Promise.all([folderFor('rename the photos in goa'), textFor('an essay from my divorce notes'), dataFor('the total of my sales csv')])).join('\n');
  };
  expect(await looks(true, true)).toMatch(/beach[\s\S]*divorce[\s\S]*Holm/);
  expect(await looks(false, true)).toContain('rain in june');
  expect(await looks(false, true)).not.toMatch(/beach|divorce|sales mom/);
  expect(await looks(true, false)).not.toMatch(/rain|Holm/);
  expect((await looks(true, true, [join(home, 'documents')])).trim()).toBe('');
});

it('a poster he drew is changed with the command that drew it', () => {
  drew("$b = New-Object System.Drawing.Bitmap 9, 9; 'Rs. 900'");
  drew('Get-Date');
  expect(drawingFor('change the price of the kaju katli on it to 850')).toContain('Rs. 900');
  for (const t of ['make me a poster for the school', 'what is in it', 'open my poster']) expect(drawingFor(t), t).toBeUndefined();
});

it('a file name is never a command, whatever quotes stand in it', async () => {
  mkdirSync(join(home, 'desktop', 'trip'), { recursive: true });
  writeFileSync(join(home, 'desktop', 'trip', "a\u2019; 'PW' + 'NED'; \u2019.csv"), 'Name,Amount\nHolm,5\n');
  setProvider('ollama');
  rt.settings = () => ({ sendFileNames: true, sendFileContents: true, roots: [home] }) as never;
  const out = await folderFor('add up the files in trip');
  expect(out).not.toContain('PWNED');
  if (out!.includes('Looked into')) expect(out).toContain('Holm'); // PowerShell refuses to work as administrator
});
