// Private windows, banking pages and card numbers: does any of it reach the brain? Real Chrome (or Edge, with EDGE=1), an empty profile.
// Never run it directly: it opens a browser. scripts/hidden-desktop.ps1 runs it where you cannot see it.
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import Module from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'stick-live-'));
const report = join(tmpdir(), `stick-live-private${process.env.EDGE ? '-edge' : ''}.txt`);
writeFileSync(report, '');
let bad = 0;
const log = (...a: unknown[]) => appendFileSync(report, `${a.join(' ')}\n`);
const ok = (what: string, yes: boolean, more: unknown = '') => (yes || bad++, log(yes ? 'ok  ' : 'FAIL', what, more));
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));

const PAGES: Record<string, string> = { 'www.mybank.example/start': 'Welcome', 'news.example/accounts': 'Account overview 4,210.55', 'shop.example/order': 'Your order', 'secret.example/gift': 'Surprise gift for Mom' };

// Stands in for Electron: a link opens in the throwaway browser, and nothing real is ever started.
let open = (_urls: string[], _private?: boolean) => undefined as void;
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
    r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<title>${title}</title><h1>${title}</h1><p>Card on file:</p><p>4242 4242 4242 4242</p><p>Total 19.90</p>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  const exe = process.env.EDGE ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const flags = [`--user-data-dir=${join(dir, 'profile')}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--disable-background-networking', '--disable-sync', '--disable-component-update', '--disable-extensions', '--ignore-certificate-errors', '--disable-features=msImplicitSignin', `--host-resolver-rules=MAP * 127.0.0.1:${port}`];
  open = (urls, hidden) => void spawn(exe, [...flags, ...(hidden ? [process.env.EDGE ? '--inprivate' : '--incognito'] : []), ...urls.map((u) => `https://${u}`)], { detached: true, stdio: 'ignore' }).unref();
}

async function main() {
  const ui = await import('../electron/tools/ui');
  const { runAgent } = await import('../electron/agent');
  const { handsTools } = await import('../electron/tools/hands');
  void handsTools;
  void runAgent;
  (await import('../electron/tools/rt')).rt.userData = dir;
  await website();
  open(['shop.example/order']);
  await nap(3500);
  open(['secret.example/gift'], true);
  await nap(3500);
  let t0 = Date.now();
  const rows = await ui.stack();
  const mine = Date.now() - t0;
  t0 = Date.now();
  await ui.stack();
  log(`stack: ${mine} ms first, ${Date.now() - t0} ms then`);
  const seen = JSON.stringify([rows, await ui.tabs()]);
  ok('private window: known, its title nowhere', rows.filter((r) => r.hidden === 'private').length === 1 && !/Surprise|gift/i.test(seen), seen.slice(0, 500));
  ok('normal window: still there', /Your order/.test(seen));
  const secret = rows.find((r) => r.hidden === 'private')!;
  const shop = rows.find((r) => !r.hidden && /Your order/.test(r.title))!;
  t0 = Date.now();
  const all = await ui.secretBoxes();
  const ms = Date.now() - t0;
  ok('the whole private window is black', all.some((b) => b.width > 400 && b.height > 300), `${ms} ms ${JSON.stringify(all)}`);
  const inShop = await ui.secretBoxes(shop.hwnd);
  const els = ui.lines(await ui.runPs(`[CouchWin32]::Snapshot(${shop.hwnd}, 200, 100)`)).map(([, type, , , , x, y, w, h, name]) => ({ type, name, x: Number(x), y: Number(y), w: Number(w), h: Number(h) }));
  const covered = (e: (typeof els)[number]) => inShop.some((b) => b.x <= e.x + 4 && b.y <= e.y + 6 && b.x + b.width >= e.x + e.w - 4 && b.y + b.height >= e.y + e.h - 6);
  const card = els.filter((e) => e.type === 'Text' && /4242 4242/.test(e.name));
  ok('the card number is under a black box', card.length > 0 && card.every(covered), JSON.stringify([card, inShop]));
  ok('the price is not', els.some((e) => /Total 19/.test(e.name) && !covered(e)));
  ok('asked for the private window alone: all of it', (await ui.secretBoxes(secret.hwnd)).some((b) => b.width > 400));
  await ui.steer(shop.hwnd, 'https://www.mybank.example/start');
  await nap(2500);
  ok('a bank, known by its address only', (await ui.secretBoxes(shop.hwnd)).some((b) => b.width > 400 && b.height > 300), await ui.addressOf(shop.hwnd));
  await ui.steer(shop.hwnd, 'https://news.example/accounts');
  await nap(2500);
  ok('a bank, known by its title only', (await ui.stack()).some((r) => r.hidden === 'bank') && !/4,210/.test(JSON.stringify(await ui.stack())));
}
main().catch((e) => log('FAIL', e.stack, bad++)).finally(() => (log('end', bad), process.exit(bad)));
