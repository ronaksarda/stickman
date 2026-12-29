// Does "open Discord" really go to the open tab? Real Chrome (or Edge, with EDGE=1), an empty profile, pretend websites on this PC.
// Never run it directly: it opens a browser. scripts/hidden-desktop.ps1 runs it where you cannot see it.
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import Module from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'stick-live-'));
const report = join(tmpdir(), process.env.JOB ? 'stick-live-job.txt' : 'stick-live-tabs.txt');
writeFileSync(report, '');
let bad = 0;
const log = (...a: unknown[]) => appendFileSync(report, `${a.join(' ')}\n`);
const ok = (what: string, yes: boolean, more: unknown = '') => (yes || bad++, log(yes ? 'ok  ' : 'FAIL', what, more));
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));

const PAGES: Record<string, string> = {
  'discord.com/channels/1/2': '(3) Discord | #general | Family', 'www.google.com/search?q=discord': 'discord bot tutorial - Google Search', 'en.wikipedia.org/wiki/Discord': 'Discord - Wikipedia',
  'fake.example/discord': 'Discord', 'music.youtube.com/': 'YouTube Music', 'www.youtube.com/watch?v=abcdefghijk': 'Lofi beats - YouTube', 'mail.google.com/mail/u/0/': 'Inbox (12) - mom@example.com - Gmail', 'web.whatsapp.com/': '(2) WhatsApp',
};

// Stands in for Electron: a link opens in the throwaway browser, and nothing real is ever started.
let open = (_urls: string[]) => undefined as void;
const electron = { app: { getPath: () => dir, on: () => undefined }, screen: {}, clipboard: {}, powerMonitor: { getSystemIdleTime: () => 60 }, nativeImage: {}, session: {}, BrowserWindow: class {}, shell: { openExternal: async (u: string) => open([u.replace('https://', '')]), openPath: async () => '' } };
const loader = Module as unknown as { _load(name: string, ...rest: unknown[]): unknown };
const real = loader._load;
loader._load = function (name, ...rest) {
  if (name === 'electron') return electron;
  const m = real.call(this, name, ...rest) as { spawn: typeof spawn };
  if (!/^(node:)?child_process$/.test(name)) return m;
  return { ...m, spawn: (file: string, ...a: unknown[]) => { if (/explorer/i.test(file)) throw new Error('real app blocked'); return (m.spawn as (...x: unknown[]) => unknown)(file, ...a); } };
};

async function website() {
  execFileSync(join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git/usr/bin/openssl.exe'), ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'), '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore', windowsHide: true });
  const server = createServer({ key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) }, (q, r) => {
    const at = `${q.headers.host}${q.url}`;
    const title = PAGES[at] ?? (at === 'www.netflix.com/' ? 'Netflix' : at.startsWith('music.youtube.com/watch') ? 'Tame Impala - YouTube Music' : `Page ${at}`);
    // The page draws a tab of its own called Discord: he must not fall for it.
    r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<title>${title}</title><h1>${title}</h1><div role=tablist><button role=tab>Discord</button></div>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  const exe = process.env.EDGE ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const flags = [`--user-data-dir=${join(dir, 'profile')}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--disable-background-networking', '--disable-sync', '--disable-component-update', '--disable-extensions', '--ignore-certificate-errors', '--disable-features=msImplicitSignin', `--host-resolver-rules=MAP * 127.0.0.1:${port}`];
  open = (urls) => void spawn(exe, [...flags, ...urls.map((u) => `https://${u}`)], { detached: true, stdio: 'ignore' }).unref();
}

async function main() {
  const ui = await import('../electron/tools/ui');
  const { goTo, goToPage, newTab } = await import('../electron/tools/goto');
  const { mediaTools } = await import('../electron/tools/media');
  (await import('../electron/tools/rt')).rt.userData = dir;
  await website();
  open(Object.keys(PAGES));
  for (let i = 0; i < 25 && (await ui.tabs().catch(() => [])).length < Object.keys(PAGES).length; i++) await nap(700);
  await nap(1500);
  const n0 = (await ui.tabs()).length; const h = (await ui.tabs())[0].hwnd; const at = () => ui.addressOf(h);
  if (process.env.JOB) return job48(ui);
  const want: [string, string][] = [['Discord', 'discord.com/channels'], ['YouTube Music', 'music.youtube.com'], ['YouTube', 'www.youtube.com/watch'], ['WhatsApp', 'web.whatsapp.com'], ['Gmail', 'mail.google.com']];
  for (let round = 1; round <= 3; round++) for (const [name, url] of want) {
    if (round === 3) { await ui.runPs(`[CouchWin32]::ShowWindow(${h}, 6)`); await nap(300); }
    const t0 = Date.now(); const said = await goTo(name); const a = await at(); const n = (await ui.tabs()).length;
    ok(`open ${name}, round ${round}${round === 3 ? ' (minimised)' : ''}`, a.includes(url) && n === n0 && /open already/.test(said), `${Date.now() - t0} ms, ${n} tabs`);
  }
  const s0 = Date.now(); const said = await goTo('Netflix'); await nap(2500); ok('Netflix is closed: one new tab', (await ui.tabs()).length === n0 + 1 && /in your browser/.test(said), Date.now() - s0); ok('and it is there now', /open already/.test(await goTo('Netflix')) && (await ui.tabs()).length === n0 + 1);
  ok('a page from a list', (await goToPage('https://www.youtube.com/watch?v=abcdefghijk', 'Lofi beats - YouTube')) !== null && (await ui.tabs()).length === n0 + 1);
  const t = await newTab('https://new.example/a', new AbortController().signal); ok('the agent finds the tab it opened', !!t && (await at()).includes('new.example/a'));
  const r = await mediaTools['media.play'].run({ ref: 'r1' }, { last: [{ id: 'r1', kind: 'song', title: 'Tame Impala', detail: '', data: { videoId: 'abcdefghijk', channel: 'x' } }] } as never); ok('a song goes into the open YouTube Music tab', (await at()).includes('music.youtube.com/watch?v=abcdefghijk') && (await ui.tabs()).length === n0 + 2, r.say);
  ok('still one browser window', (await ui.stack()).filter((x) => x.app === (process.env.EDGE ? 'msedge' : 'chrome')).length === 1);
  log(bad ? `${bad} FAILED` : 'ALL OK');
}

/** JOB=1 runs only this. */
async function job48(ui: typeof import('../electron/tools/ui')) {
  // The job that once ended in 48 tabs: a brain that opens the next address of the same site, whatever happens.
  const { handsTools } = await import('../electron/tools/hands'); const { mailTools } = await import('../electron/tools/mail');
  let script: (i: number, prompt: string) => object = () => ({}); let calls = 0; let prompt = ''; const net = globalThis.fetch;
  Object.assign(process.env, { GEMINI_API_KEY: 'x', GEMINI_MODEL: 'gemini-test', GROQ_API_KEY: '', OPENROUTER_API_KEY: '', BRAIN_URL: '' }); (await import('../electron/gemma')).setProvider('gemini');
  globalThis.fetch = (async (_u: unknown, o: { body: string }) => { prompt = JSON.parse(o.body).contents[0].parts[0].text; return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(script(calls++, prompt)) }] } }] })); }) as unknown as typeof net;
  const job = (userText: string) => ({ last: [], userText, signal: new AbortController().signal }) as never;
  const n1 = (await ui.tabs()).length;
  script = (i) => ({ do: 'open', app: `https://www.netflix.com/try/${i}`, mine: true });
  const lost = await handsTools['agent.do'].run({ goal: 'find a film' }, job('find a film for tonight please')); const n2 = (await ui.tabs()).length;
  ok('48 tries on one site: one new tab, and he gives up', n2 <= n1 + 1 && !!lost.failed, `${n2 - n1} new, ${calls} questions to the brain: ${lost.say}`);
  calls = 0; script = () => ({ do: 'done', say: 'Added it.' });
  const added = await mailTools['calendar.add'].run({ title: 'Meeting', start: '2026-12-26T14:30', minutes: 30 }, job('set up a meeting on calendar at 2:30 today'));
  ok('a new event: one tab, filled in', (await ui.tabs()).length === n2 + 1 && (await ui.tabs()).some((x) => x.title.includes('dates=20261226T143000')) && calls === 1, added.say);
  const n3 = (await ui.tabs()).length; await mailTools['calendar.add'].run({ title: 'Lunch', start: '2026-12-27T12:00', minutes: 30 }, job('and lunch on my calendar tomorrow at 12'));
  log('second event', (await ui.tabs()).length - n3, 'new tabs');
  log(bad ? `${bad} FAILED` : 'ALL OK');
}
process.on('uncaughtException', (e) => /onPoint/.test(e.message) || (log('CRASH', e.stack), process.exit(1))); // there is no stickman here to walk home
main().then(() => process.exit(bad ? 1 : 0), (e: Error) => (log('CRASH', e.stack), process.exit(1)));
