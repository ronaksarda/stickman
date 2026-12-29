// The phone for real: the real app on the hidden desktop, a real (headless) phone browser that reads the square code, and the real AI.
// Nothing touches the real PC: clicks and keys from the phone are only written down, and the web server listens on this PC only.
//
//   powershell -ExecutionPolicy Bypass -File scripts/hidden-desktop.ps1 -Cmd "node scripts/live-phone.cjs <box> <steps.cjs>" -Log none.txt -Secs 100
//
// steps.cjs exports async (phone) => {}. phone.ask('text', 20) types it on the phone, waits until he is done (at most 20 s) and gives back his new lines.
// phone.page is the Playwright page, phone.shot('name') saves a picture in the box, phone.log({...}) writes to box/log.jsonl.
// Environment: SCREEN = a picture that stands in for the screen, PORT = the first of two free ports, FULL=1 = Full control on, DIST = a frozen build,
// DEVICE = a Playwright device name such as "iPhone 15" (looks only, the browser stays Edge).
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const repo = join(__dirname, '..');

if (process.versions.electron) {
  const { app, Notification, ipcMain, shell, desktopCapturer, nativeImage, screen } = require('electron');
  const box = process.env.PHONE_BOX;
  const log = (o) => fs.appendFileSync(join(box, 'log.jsonl'), JSON.stringify({ ms: Date.now() - Number(process.env.T0), ...o }) + '\n');
  process.on('uncaughtException', (e) => (log({ crash: String(e.stack).slice(0, 600) }), process.exit(1)));
  Notification.prototype.show = () => log({ notification: 1 }); // it would show on the real desktop, with a sound
  shell.openExternal = async (url) => log({ opened: url });
  shell.openPath = async (path) => (log({ opened: path }), '');
  for (const [name, dir] of [['desktop', 'Desktop'], ['documents', 'Documents'], ['downloads', 'Downloads'], ['pictures', 'Pictures']]) app.setPath(name, join(process.env.USERPROFILE, dir));
  // 0.0.0.0 would make Windows ask about the network on the real screen.
  const net = require('node:net');
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (p, host, ...a) {
    return p === 8787 || p === 8788 ? listen.call(this, p - 8787 + Number(process.env.PORT), '127.0.0.1', ...a) : listen.call(this, p, host, ...a);
  };
  const cp = require('node:child_process');
  const real = cp.spawn;
  cp.spawn = (file, ...a) => {
    if (/explorer|notepad/i.test(String(file))) throw new Error('real app blocked');
    const p = real(file, ...a);
    const write = p.stdin?.write.bind(p.stdin);
    if (write && /powershell/i.test(String(file)))
      p.stdin.write = (s, ...b) => {
        const code = Buffer.from(String(s).trim(), 'base64').toString('utf8');
        if (/^\[CouchWin32\]::(Click|TypeText|Keys|InitDpi)\(/.test(code)) log({ hand: code }), (s = `${Buffer.from("'True'").toString('base64')}\n`);
        return write(s, ...b);
      };
    return p;
  };
  if (process.env.SCREEN)
    desktopCapturer.getSources = async (o) => [{ display_id: String(screen.getPrimaryDisplay().id), thumbnail: nativeImage.createFromPath(process.env.SCREEN).resize({ width: o.thumbnailSize.width, height: o.thumbnailSize.height }) }];
  app.on('web-contents-created', (_e, wc) => {
    const send = wc.send.bind(wc);
    wc.send = (ch, ev) => {
      if (wc.getURL().includes('index.html') && ['audio'].includes(ev?.t)) log({ pcSpeaks: ev.id });
      if (wc.getURL().includes('results.html') && ['say', 'confirm', 'card'].includes(ev?.t)) log({ pc: ev.t, text: ev.text ?? ev.action ?? ev.title });
      send(ch, ev);
    };
    wc.on('did-finish-load', () => {
      if (wc.getURL().includes('results.html')) setTimeout(() => ipcMain.emit('cmd', { sender: wc }, { c: 'text', text: 'connect my phone' }), 2500);
      if (wc.getURL().startsWith('data:text/html') && wc.getURL().includes('Connect%20my%20phone')) setTimeout(async () => fs.writeFileSync(join(box, 'code.png'), (await wc.capturePage()).toPNG()), 700);
    });
    // What the owner of the PC does meanwhile: phone.pc('text') types it there.
    if (!app.pcTimer) app.pcTimer = setInterval(() => {
      const f = join(box, 'pc.txt');
      if (!fs.existsSync(f)) return;
      const text = fs.readFileSync(f, 'utf8');
      fs.unlinkSync(f);
      const page = require('electron').webContents.getAllWebContents().find((w) => w.getURL().includes('results.html'));
      ipcMain.emit('cmd', { sender: page }, { c: 'text', text });
    }, 300);
  });
} else void (async () => {
  const { spawn, execFileSync } = require('node:child_process');
  const { chromium, devices } = require('playwright-core');
  const box = resolve(process.argv[2]);
  const home = join(box, 'home');
  const data = join(box, 'data');
  const port = Number(process.env.PORT ?? 9787);
  for (const d of ['Desktop', 'Documents', 'Downloads', 'Pictures', 'AppData/Local', 'AppData/Roaming']) fs.mkdirSync(join(home, d), { recursive: true });
  fs.mkdirSync(data, { recursive: true });
  for (const f of ['log.jsonl', 'code.png', 'out.txt']) fs.rmSync(join(box, f), { force: true });
  const T0 = Date.now();
  const log = (o) => fs.appendFileSync(join(box, 'log.jsonl'), JSON.stringify({ ms: Date.now() - T0, ...o }) + '\n');
  const pack = join(box, 'app');
  const link = join(pack, 'node_modules');
  if (fs.existsSync(link)) fs.rmdirSync(link);
  fs.cpSync(process.env.DIST ?? join(repo, 'dist'), join(pack, 'dist'), { recursive: true });
  fs.mkdirSync(join(pack, 'electron'), { recursive: true });
  for (const f of ['package.json', 'electron/watch.html', 'electron/phone.html']) fs.cpSync(join(process.env.DIST ? join(process.env.DIST, '..') : repo, f), join(pack, f));
  fs.symlinkSync(join(repo, 'node_modules'), link, 'junction');
  // The voice of Windows is not muted by --mute-audio.
  const assets = join(pack, 'dist/renderer/assets');
  for (const f of fs.readdirSync(assets).filter((x) => x.endsWith('.js'))) {
    const text = fs.readFileSync(join(assets, f), 'utf8');
    if (text.includes('speechSynthesis') && !text.startsWith('speechSynthesis.speak=')) fs.writeFileSync(join(assets, f), `speechSynthesis.speak=(u)=>{setTimeout(()=>u.onend&&u.onend(new Event('end')),300)};${text}`);
  }
  fs.writeFileSync(join(data, 'settings.json'), JSON.stringify({ voice: false, muted: false, onboarded: true, curious: false, devicesPanel: false, watch: false, wakeWord: false, fullControl: process.env.FULL === '1', sendFileNames: true, sendFileContents: true, brain: 'gemini', roots: ['Desktop', 'Documents', 'Downloads', 'Pictures'].map((d) => join(home, d)) }));
  const keys = Object.fromEntries(fs.readFileSync(join(process.env.APPDATA, 'couch', '.env'), 'utf8').split(/\r?\n/).map((l) => /^((?:GEMINI|GROQ|OPENROUTER|SERPAPI)_\w+)=(.+)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, '')]));
  const pass = Object.fromEntries(['SystemRoot', 'SystemDrive', 'PATH', 'PATHEXT', 'ComSpec', 'TEMP', 'TMP', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'PSModulePath', 'SCREEN'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  const out = fs.openSync(join(box, 'out.txt'), 'a');
  const stick = spawn(join(repo, 'node_modules/electron/dist/electron.exe'), ['-r', __filename, pack, `--user-data-dir=${data}`, '--mute-audio'], { env: { ...pass, ...keys, USERPROFILE: home, HOME: home, APPDATA: join(home, 'AppData/Roaming'), PHONE_BOX: box, PORT: String(port), T0: String(T0), PIP_USER: '1', PYTHONUSERBASE: join(box, 'python') }, stdio: ['ignore', out, out] });
  const nap = (ms) => new Promise((r) => setTimeout(r, ms));
  let browser;
  try {
    const code = join(box, 'code.png');
    for (let i = 0; i < 100 && !fs.existsSync(code); i++) await nap(300);
    await nap(200);
    const url = execFileSync('python', ['-c', 'import cv2,sys;print(cv2.QRCodeDetector().detectAndDecode(cv2.imread(sys.argv[1]))[0])', code], { encoding: 'utf8' }).trim();
    log({ codeSays: url.replace(/k=.*/, 'k=...') });
    if (!url) throw new Error('the code cannot be read');
    browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--mute-audio'] });
    const context = await browser.newContext({ ...devices[process.env.DEVICE ?? 'Pixel 7'], ignoreHTTPSErrors: true });
    const page = await context.newPage();
    page.on('pageerror', (e) => log({ phoneError: e.message }));
    await page.goto(url.replace(/^https:\/\/[^/]+/, `https://127.0.0.1:${port + 1}`));
    await page.waitForFunction(() => document.getElementById('state').textContent === 'Ready', null, { timeout: 8000 }).catch(() => log({ stuck: 'never ready' }));
    const lines = () => page.$$eval('#log li', (x) => x.map((li) => `${li.className}: ${li.innerText}`));
    const phone = {
      page, context, log, nap, lines, box, home, port,
      url: `https://127.0.0.1:${port + 1}`,
      shot: (name) => page.screenshot({ path: join(box, `${name}.png`) }),
      pc: (text) => fs.writeFileSync(join(box, 'pc.txt'), text),
      async ask(text, secs = 25) {
        const before = (await lines()).length;
        const from = Date.now();
        await page.fill('#t', text);
        await page.click('#go');
        let still = 0;
        while (Date.now() - from < secs * 1000 && still < 5) {
          await nap(400);
          const now = (await lines()).slice(before + 1);
          const waits = now.some((l) => /^him/.test(l)) && !(await page.$('body.busy'));
          still = waits ? still + 1 : 0;
        }
        const answer = (await lines()).slice(before + 1);
        log({ ask: text, took: Date.now() - from, answer });
        return answer;
      },
    };
    await require(resolve(process.argv[3]))(phone);
    log({ end: 1 });
  } catch (e) {
    log({ failed: String(e.stack).slice(0, 800) });
  } finally {
    await browser?.close();
    stick.kill();
    await nap(500);
    if (fs.existsSync(link)) fs.rmdirSync(link); // only the link, never what it points to
    process.exit(0);
  }
})();
