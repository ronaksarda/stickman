// The whole way with everything real: a recording goes into the microphone, the real speech service, the real AI, his real voice.
// Only the picture of the screen can be a file, and nothing is audible. Uses your keys and your free limits.
//
//   node scripts/live-talk.cjs <case folder>      on the hidden desktop, see scripts/hidden-desktop.ps1
//
// case.json in that folder: { "say": ["what's this", "and then?"], "screen": "C:/path/picture.png", "gap": 14, "full": true, "start": "C:/path/app.exe", "startArgs": [] }
//   say = sentences, spoken by a Windows voice into files. lang "hi" is not installed everywhere: give "wav": ["C:/x.wav"] instead.
//   ELEVEN=1 in the environment uses the ElevenLabs credits too. Without it Gemini hears, for free.
//   gap = seconds he gets for each answer. The pretend home is <case folder>/home, the result is <case folder>/log.jsonl.
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const how = () => JSON.parse(fs.readFileSync(join(process.env.TALK_BOX, 'case.json'), 'utf8'));

if (process.versions.electron) {
  const { app, ipcMain, shell, desktopCapturer, nativeImage, BrowserWindow } = require('electron');
  const c = how();
  const t0 = Date.now();
  const log = (o) => fs.appendFileSync(join(process.env.TALK_BOX, 'log.jsonl'), JSON.stringify({ ms: Date.now() - t0, ...o }) + '\n');
  shell.openExternal = async (url) => log({ opened: url });
  shell.openPath = async (path) => (log({ opened: path }), '');
  for (const [name, dir] of [['desktop', 'Desktop'], ['documents', 'Documents'], ['downloads', 'Downloads'], ['pictures', 'Pictures']]) app.setPath(name, join(process.env.USERPROFILE, dir));
  const cp = require('node:child_process');
  const real = cp.spawn;
  cp.spawn = (file, ...a) => {
    if (/explorer/i.test(String(file))) throw new Error('real app blocked');
    return real(file, ...a);
  };
  if (c.start) app.whenReady().then(() => real(c.start, c.startArgs ?? [], { stdio: 'ignore' }));
  if (c.screen) {
    const { screen } = require('electron');
    desktopCapturer.getSources = async (o) => {
      log({ looked: 1 });
      const img = nativeImage.createFromPath(c.screen).resize({ width: o.thumbnailSize.width, height: o.thumbnailSize.height });
      return [{ display_id: String(screen.getPrimaryDisplay().id), thumbnail: img }];
    };
  }
  const net = globalThis.fetch;
  globalThis.fetch = async (url, o) => {
    const host = new URL(String(url)).host;
    const from = Date.now();
    const r = await net(url, o);
    log({ asked: host + (String(url).includes('text-to-speech') ? ' voice' : ''), took: Date.now() - from, status: r.status, picture: /inlineData|image_url/.test(String(o?.body ?? '')) || undefined });
    return r;
  };
  const speak = (f) => fs.readFileSync(f).toString('base64');
  app.on('browser-window-created', (_e, w) => w.once('show', () => w.getBounds().width < 260 && w.webContents.getURL().startsWith('data:text/html') && log({ ring: w.getBounds() })));
  app.on('web-contents-created', (_e, wc) => {
    const send = wc.send.bind(wc);
    let id = 0;
    let cmd = '';
    wc.send = (ch, ev) => {
      if (ev?.t === 'listen' && ev.on) (id = ev.id), (cmd = ch);
      if (wc.getURL().includes('index.html') && ['words', 'say', 'audio', 'confirm', 'point'].includes(ev?.t)) log({ t: ev.t, text: ev.text, id: ev.id, bytes: ev.bytes?.length, at: ev.at });
      if (wc.getURL().includes('results.html') && ['confirm', 'card'].includes(ev?.t)) log({ t: ev.t, action: ev.action, source: ev.source, title: ev.title, body: ev.body });
      send(ch, ev);
    };
    wc.once('did-finish-load', async () => {
      if (!wc.getURL().endsWith('index.html')) return;
      // The microphone of the page is a line that we play files into, exactly when we want.
      await wc.executeJavaScript(`(() => {
        const c = new AudioContext(); window.__mic = c.createMediaStreamDestination();
        navigator.mediaDevices.getUserMedia = async () => window.__mic.stream.clone();
        window.__say = async (b64) => { const b = await c.decodeAudioData(Uint8Array.from(atob(b64), (x) => x.charCodeAt(0)).buffer); const s = c.createBufferSource(); s.buffer = b; s.connect(window.__mic); s.start(); await new Promise((r) => (s.onended = r)); };
        return 0; })()`, true);
      const nap = (ms) => new Promise((r) => setTimeout(r, ms));
      await nap(6000);
      for (const [i, wav] of c.wav.entries()) {
        log({ keyDown: c.say?.[i] ?? wav });
        ipcMain.emit('cmd', { sender: wc }, { c: 'mic' });
        await nap(500);
        send(cmd, { t: 'listen', on: true, id, hold: true }); // the key is held down
        await nap(400);
        await wc.executeJavaScript(`window.__say('${speak(wav)}')`, true);
        await nap(250);
        log({ keyUp: 1 });
        send(cmd, { t: 'listen', on: false });
        await nap((c.gap ?? 14) * 1000);
      }
      app.exit(0);
    });
    wc.on('console-message', (e) => e.level === 'error' && !e.message.includes('frame-ancestors') && log({ pageError: e.message }));
  });
} else {
  const { spawnSync, execFileSync } = require('node:child_process');
  const box = resolve(process.argv[2]);
  process.env.TALK_BOX = box;
  const repo = join(__dirname, '..');
  const c = how();
  const home = join(box, 'home');
  const data = join(box, 'data');
  for (const d of ['Desktop', 'Documents', 'Downloads', 'Pictures', 'AppData/Local', 'AppData/Roaming']) fs.mkdirSync(join(home, d), { recursive: true });
  fs.mkdirSync(data, { recursive: true });
  fs.rmSync(join(box, 'log.jsonl'), { force: true });
  if (!c.wav) {
    c.wav = c.say.map((_, i) => join(box, `say${i}.wav`));
    const script = c.say.map((s, i) => `$s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${c.wav[i]}'); $s.Speak('${s.replace(/'/g, "''")}'); $s.Dispose()`).join('; ');
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Speech; ${script}`], { stdio: 'ignore' });
    fs.writeFileSync(join(box, 'case.json'), JSON.stringify(c, null, 1));
  }
  const pack = join(box, 'app');
  const link = join(pack, 'node_modules');
  if (fs.existsSync(link)) fs.rmdirSync(link);
  fs.cpSync(process.env.DIST ?? join(repo, 'dist'), join(pack, 'dist'), { recursive: true });
  fs.cpSync(join(repo, 'package.json'), join(pack, 'package.json'));
  fs.symlinkSync(join(repo, 'node_modules'), link, 'junction');
  // --mute-audio does not mute the voice of Windows: silence it before the first line of the page runs.
  const assets = join(pack, 'dist/renderer/assets');
  for (const f of fs.readdirSync(assets)) {
    const text = f.endsWith('.js') ? fs.readFileSync(join(assets, f), 'utf8') : '';
    if (text.includes('speechSynthesis')) fs.writeFileSync(join(assets, f), `speechSynthesis.speak=(u)=>{setTimeout(()=>u.onend&&u.onend(new Event('end')),300)};${text}`);
  }
  fs.writeFileSync(join(data, 'settings.json'), JSON.stringify({ voice: true, muted: false, onboarded: true, curious: false, devicesPanel: false, watch: false, wakeWord: false, fullControl: c.full ?? true, sendFileNames: true, sendFileContents: true, brain: 'gemini', roots: ['Desktop', 'Documents', 'Downloads', 'Pictures'].map((d) => join(home, d)) }));
  const keys = Object.fromEntries(fs.readFileSync(join(process.env.APPDATA, 'couch', '.env'), 'utf8').split(/\r?\n/).map((l) => /^((?:GEMINI|GROQ|OPENROUTER|SERPAPI|ELEVENLABS)_\w+)=(.+)$/.exec(l)).filter((m) => m && (process.env.ELEVEN === '1' || !m[1].startsWith('ELEVENLABS'))).map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, '')]));
  const pass = Object.fromEntries(['SystemRoot', 'SystemDrive', 'PATH', 'PATHEXT', 'ComSpec', 'TEMP', 'TMP', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'PSModulePath'].map((k) => [k, process.env[k]]));
  try {
    spawnSync(join(repo, 'node_modules/electron/dist/electron.exe'), ['-r', __filename, pack, `--user-data-dir=${data}`, '--mute-audio', '--autoplay-policy=no-user-gesture-required'], { env: { ...pass, ...keys, USERPROFILE: home, HOME: home, APPDATA: join(home, 'AppData/Roaming'), TALK_BOX: box, PIP_USER: '1', PYTHONUSERBASE: join(box, 'python') }, stdio: 'ignore', timeout: (20 + c.wav.length * ((c.gap ?? 14) + 10)) * 1000 });
  } finally {
    if (fs.existsSync(link)) fs.rmdirSync(link); // only the link, never what it points to
  }
}
