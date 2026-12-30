// The files that must survive: settings, reminders, what he knows and learned. Each has a second copy, name.json.bak.
// No Electron imports.
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

/** The file, or its copy when the file is damaged. Null: there is none, or both are beyond reading. */
export function readKept(file: string): unknown {
  for (const f of [file, `${file}.bak`]) {
    try {
      const v = JSON.parse(readFileSync(f, 'utf8')) as unknown;
      if (v && typeof v === 'object') return v;
    } catch (e) {
      if (f === file && (e as NodeJS.ErrnoException).code === 'ENOENT') return null; // deleted on purpose, or the first start
    }
  }
  return null;
}

/** False: the disk is full or refuses. Then it only counts until he quits. light: for what is written often and is no loss: no second copy. */
export function writeKept(file: string, text: string, light = false): boolean {
  try {
    for (const f of light ? [file] : [file, `${file}.bak`]) {
      writeFileSync(`${f}.tmp`, text, { flush: !light && f === file }); // on the disk before the swap: a power cut leaves the old one or the new one
      renameSync(`${f}.tmp`, f);
    }
    return true;
  } catch (e) {
    console.error('[couch] could not save a file:', (e as NodeJS.ErrnoException).code ?? 'unknown');
    return false;
  }
}

export const dropKept = (file: string) => ['', '.bak', '.tmp', '.bak.tmp'].forEach((end) => rmSync(file + end, { force: true, recursive: true }));
export const NOT_SAVED = " Your disk won't let me save, so only until I close.";
