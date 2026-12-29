// Small things on this PC: open an app, brightness, volume, lock, clipboard.
// Finding out what is open already happens in goto.ts. This file only knows what is installed, and the well-known websites.
//
// Small local tools: screen dim overlay, app launch, note, clipboard.
import { app, BrowserWindow, clipboard, screen, shell } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { access, appendFile, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { guardPath } from '../policy';
import { ref, rt, ToolError, type Tool } from './rt';

// ---------- screen.dim: click-through black overlay (a tool, restored on exit) ----------

let overlay: BrowserWindow | null = null;

export function dim(level: number) {
  const l = Math.min(85, Math.max(0, Math.round(level)));
  if (l === 0) {
    overlay?.destroy();
    overlay = null;
    return 0;
  }
  if (!overlay || overlay.isDestroyed()) {
    const b = screen.getPrimaryDisplay().bounds;
    overlay = new BrowserWindow({
      ...b,
      frame: false,
      transparent: false,
      backgroundColor: '#000000',
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      hasShadow: false,
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    overlay.setIgnoreMouseEvents(true);
    overlay.setAlwaysOnTop(true, 'floating');
    overlay.showInactive();
  }
  overlay.setOpacity(l / 100);
  rt.raise();
  return l;
}
app.on('before-quit', () => dim(0));

// ---------- screen.brightness: real backlight via WMI (laptops); monitors without it get the dim overlay ----------

const ps = (cmd: string, timeout = 6000) =>
  new Promise<string>((res, rej) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { timeout, windowsHide: true }, (e, out) => (e ? rej(e) : res(String(out).trim()))));
/** 173 mute, 174 down, 175 up, 178 stop, 179 play or pause. */
export const pressKeys = (...keys: number[]) => ps(`$w = New-Object -ComObject WScript.Shell; ${keys.join(',')} | ForEach-Object { $w.SendKeys([char]$_) }`);
const WMI = '-Namespace root/WMI -ClassName';

async function brightness(level: number | 'up' | 'down'): Promise<{ level: number; real: boolean }> {
  const step = (cur: number) => (typeof level === 'number' ? level : cur + (level === 'up' ? 20 : -20));
  try {
    const cur = Number((await ps(`(Get-CimInstance ${WMI} WmiMonitorBrightness).CurrentBrightness`)).split(/\s+/)[0]);
    if (!Number.isFinite(cur)) throw new Error('no-wmi');
    const want = Math.round(Math.min(100, Math.max(5, step(cur)))); // never fully black
    await ps(`Get-CimInstance ${WMI} WmiMonitorBrightnessMethods | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{Timeout=0;Brightness=${want}}`);
    dim(0);
    return { level: want, real: true };
  } catch {
    // External monitor: no backlight control from Windows. Fake it with the overlay (brightness 100 = no overlay).
    const cur = overlay && !overlay.isDestroyed() ? 100 - Math.round(overlay.getOpacity() * 100) : 100;
    const want = Math.round(Math.min(100, Math.max(15, step(cur))));
    dim(100 - want);
    return { level: want, real: false };
  }
}

// ---------- installed apps: Start Menu shortcuts, cached ----------

// Store apps (WhatsApp, Teams, Spotify...) have no shortcut file; Windows lists them with an app id. That list takes 5 to 25
// seconds, so the last one is kept on disk and used at once, while a new one is made in the background.
let apps: App[] | null = null;
let scanning: Promise<App[]> | null = null;
const appsFile = () => join(app.getPath('userData'), 'apps.json');

async function scan(): Promise<App[]> {
  const menus = [join(process.env.ProgramData ?? 'C:\\ProgramData', 'Microsoft\\Windows\\Start Menu\\Programs'), join(app.getPath('appData'), 'Microsoft\\Windows\\Start Menu\\Programs')];
  const desktops = [app.getPath('desktop'), join(process.env.PUBLIC ?? 'C:\\Users\\Public', 'Desktop')];
  const out: App[] = [];
  const have = new Set<string>();
  for (const d of [...menus, ...desktops]) {
    const files = await readdir(d, { recursive: menus.includes(d) }).catch(() => [] as string[]);
    for (const f of files) {
      const name = basename(f).replace(/\.(lnk|url)$/i, '');
      if (!/\.(lnk|url)$/i.test(f) || /uninstall|readme|help|documentation/i.test(f) || (desktops.includes(d) && have.has(n(name)))) continue;
      out.push({ name, path: join(d, f) });
      have.add(n(name));
    }
  }
  const store = await ps(
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; foreach ($i in (New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder').Items()) { if ($i.Path -like '*!*') { $i.Name + \"`t\" + $i.Path } }",
    90_000,
  );
  for (const l of store.split(/\r?\n/)) {
    const [name, id] = l.split('\t');
    if (name && id && !have.has(n(name))) out.push({ name, path: STORE + id.trim() });
  }
  apps = out;
  await writeFile(appsFile(), JSON.stringify(out)).catch(() => undefined);
  return out;
}

/** Every installed app. fresh = wait for a new scan: before saying that something is not installed. */
export async function listApps(fresh = false): Promise<App[]> {
  // A scan that failed is not remembered: half a list would send "open WhatsApp" to the website.
  scanning ??= scan().finally(() => setTimeout(() => (scanning = null), 5 * 60_000).unref());
  scanning.catch(() => (scanning = null));
  if (!apps && !fresh) {
    const saved = z.array(z.object({ name: z.string(), path: z.string() })).min(1).safeParse(await readFile(appsFile(), 'utf8').then(JSON.parse).catch(() => null));
    if (saved.success) apps ??= saved.data;
  }
  return !fresh && apps ? apps : scanning.catch(() => apps ?? []);
}

const STORE = 'shell:AppsFolder\\';

/** tabs = what the browser writes on its tab. "..." stands for anything. */
export type Site = { url: string; tabs: string[] };
const YT_MUSIC: Site = { url: 'https://music.youtube.com/', tabs: ['YouTube Music', '... - YouTube Music', '... | YouTube Music', 'YouTube Music - ...'] };

// Things people call an app that are really a website. Record<string, Site> = a list of pairs, name and website.
const CALENDAR: Site = { url: 'https://calendar.google.com/', tabs: ['Google Calendar', 'Google Calendar - ...', '... - Google Calendar'] };

export const SITES: Record<string, Site> = {
  youtube: { url: 'https://www.youtube.com/', tabs: ['YouTube', '... - YouTube'] },
  'youtube music': YT_MUSIC,
  'yt music': YT_MUSIC,
  spotify: { url: 'https://open.spotify.com/', tabs: ['Spotify', 'Spotify - ...', '... | Spotify'] },
  gmail: { url: 'https://mail.google.com/', tabs: ['Gmail', '... - Gmail'] },
  netflix: { url: 'https://www.netflix.com/', tabs: ['Netflix', '... - Netflix'] },
  chatgpt: { url: 'https://chatgpt.com/', tabs: ['ChatGPT', 'ChatGPT - ...', '... - ChatGPT'] },
  whatsapp: { url: 'https://web.whatsapp.com/', tabs: ['WhatsApp', 'WhatsApp Web'] },
  instagram: { url: 'https://www.instagram.com/', tabs: ['Instagram', '... • Instagram photos and videos'] },
  google: { url: 'https://www.google.com/', tabs: ['Google'] },
  slack: { url: 'https://app.slack.com/client', tabs: ['Slack', '... - Slack', '... | Slack'] },
  discord: { url: 'https://discord.com/app', tabs: ['Discord', 'Discord | ...'] },
  telegram: { url: 'https://web.telegram.org/', tabs: ['Telegram', 'Telegram Web'] },
  messenger: { url: 'https://www.messenger.com/', tabs: ['Messenger', 'Messenger | ...', '... | Messenger'] },
  linkedin: { url: 'https://www.linkedin.com/', tabs: ['LinkedIn', '... | LinkedIn'] },
  github: { url: 'https://github.com/', tabs: ['GitHub', '... · GitHub'] },
  'google calendar': CALENDAR,
  calendar: CALENDAR,
  'google docs': { url: 'https://docs.google.com/', tabs: ['Google Docs', '... - Google Docs'] },
};

// Make two names comparable: small letters, no signs. "YouTube-Music!" becomes "youtube music".
export const n = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

type App = { name: string; path: string };

/** Find an app by the name people say, or a known web app. Several matches are returned, not guessed. */
export async function findApp(name: string): Promise<{ app: App } | { many: App[] } | { site: string } | { none: true }> {
  const q = n(name);
  if (!q) return { none: true };
  const match = (list: App[]) => {
    const exact = list.filter((x) => n(x.name) === q);
    return exact.length ? exact : list.filter((x) => n(x.name).startsWith(q) || n(x.name).split(' ').includes(q) || (q.length >= 4 && n(x.name).includes(q)));
  };
  let hits = match(await listApps());
  if (!hits.length) hits = match(await listApps(true)); // maybe new since the last scan. The website is only for what is not installed
  const uniq = [...new Map(hits.map((h) => [n(h.name), h])).values()];
  if (uniq.length > 1) return { many: uniq };
  // Web apps people call "apps": no Start Menu entry, so open the site. Fixed list, never a URL from the model.
  return uniq.length ? { app: uniq[0] } : SITES[q] ? { site: SITES[q].url } : { none: true };
}

/** "Open Spotify": an installed app he already knows by exactly that name. No brain needed. */
export const knowsApp = (name: string) => apps?.some((a) => n(a.name) === n(name)) ?? false;

/** The address of a full https link, or of a well-known site that has no app installed here. */
export function siteUrl(name: string): string | null {
  if (/^https:/i.test(name)) return URL.canParse(name) ? new URL(name).href : null;
  return apps?.some((a) => n(a.name).split(' ').includes(n(name)) || n(a.name) === n(name)) ? null : (SITES[n(name)]?.url ?? null);
}

export const localTools: Record<string, Tool<any>> = {
  'screen.dim': {
    async run(a: { level: number }) {
      const l = dim(a.level);
      return { say: l === 0 ? 'The screen is bright again.' : `Dimmed to ${l} percent. Better?` };
    },
  },
  'screen.brightness': {
    async run(a: { level: number | 'up' | 'down' }) {
      const b = await brightness(a.level);
      return { say: b.real ? `Brightness ${b.level} percent.` : `I can't change this monitor, so I dimmed the picture. ${b.level} percent.` };
    },
  },
  'system.volume': {
    async run(a: { action: 'up' | 'down' | 'mute' }) {
      // Windows media keys: 175 up, 174 down, 173 mute. One press moves 2 percent, so up/down press five times.
      const key = { up: 175, down: 174, mute: 173 }[a.action];
      await ps(`$w = New-Object -ComObject WScript.Shell; 1..${a.action === 'mute' ? 1 : 5} | ForEach-Object { $w.SendKeys([char]${key}) }`);
      return { say: a.action === 'mute' ? 'Mute toggled.' : `Volume ${a.action}.` };
    },
  },
  'system.lock': {
    async run() {
      spawn('rundll32.exe', ['user32.dll,LockWorkStation'], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => undefined).unref();
      return { say: 'Locked. See you soon.' };
    },
  },
  'system.sleep': {
    async prepare() {
      return { action: 'Put the PC to sleep', source: '-', dest: '-', size: '-', fingerprint: async () => 'sleep' };
    },
    async run() {
      // Wait a few seconds: the reply must reach the watch before the Wi-Fi goes down.
      setTimeout(() => void ps("Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)").catch(() => undefined), 3000);
      return { say: 'Good night. The PC goes to sleep now.' };
    },
  },
  'note.add': {
    async run(a: { text: string }) {
      const dir = join(app.getPath('documents'), 'Stick');
      await mkdir(dir, { recursive: true });
      const stamp = new Date().toLocaleString('sv-SE').slice(0, 16);
      // .txt, not .md: Notepad asks "Open file from an untrusted source?" for every markdown file it is handed.
      const file = join(dir, 'notes.txt');
      // One-time move of the notes from the folder with his old name; never over an existing notes.txt.
      if (await access(file).then(() => false, () => true)) await rename(join(dir, '..', 'Couch', 'notes.txt'), file).catch(() => undefined);
      await appendFile(file, `- ${stamp} ${a.text.replace(/\r?\n/g, ' ')}\n`);
      // Open it in Windows Notepad so the note is right there on screen. (Sticky Notes has no way for apps to add notes.)
      spawn('notepad.exe', [file], { detached: true, stdio: 'ignore', windowsHide: false }).on('error', () => undefined).unref();
      return { say: 'I wrote it down. It is in Notepad.' };
    },
  },
  'clipboard.copy': {
    async run(a: { text?: string; ref?: string }, ctx) {
      if (a.text) {
        clipboard.writeText(a.text);
        return { say: 'Copied.' };
      }
      const it = ref(a.ref, ctx);
      if (it.kind !== 'file') {
        clipboard.writeText(String(it.data.url ?? it.title));
        return { say: 'Copied the link.' };
      }
      const g = await guardPath(String(it.data.path), rt.settings().roots, { exactNamed: true });
      if (!g.ok) throw new ToolError('That one may be private, so I leave it. You can open it yourself.', 'refuse');
      clipboard.writeText(g.real);
      return { say: 'Path copied.' };
    },
  },
};

/** Only paths and ids from our own Start Menu scan are ever launched. */
export async function launch(path: string) {
  if (!(await listApps()).some((x) => x.path === path)) throw new ToolError("I don't know that app. What is its exact name?", 'refuse');
  if (path.startsWith(STORE)) return void spawn('explorer.exe', [path], { detached: true, stdio: 'ignore' }).on('error', () => undefined).unref();
  const err = await shell.openPath(path);
  if (err) throw new ToolError("Windows couldn't start it. Please ask me once more.");
}
