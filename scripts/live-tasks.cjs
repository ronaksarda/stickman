// Gives the real app real tasks with the real AI, and shows what he said and made. Your keys and your free limits are used.
// He works in a pretend home folder. Links, apps and sound of the real PC are blocked, but Full control is on: only harmless tasks.
//
//   powershell -ExecutionPolicy Bypass -File scripts/hidden-desktop.ps1 -Cmd "node scripts/live-tasks.cjs C:/path/box tasks.txt" -Log stick-live-tasks-box.txt -Secs 400
//
// box = a folder that is made if missing. Use it again and he still has what he learned there (box/data/learned.json).
// tasks.txt = one request per line, {HOME} becomes the pretend home folder.
// FAKE=brain.cjs: no AI is asked. That file exports (system, user, images) => answer, and everything that would have left the PC is in box/sent.txt.
// Never name a folder of the real PC in a task: a command could still reach it.
const fs = require('node:fs');
const { join, basename, resolve } = require('node:path');

if (process.versions.electron) {
  const { shell, app, Notification } = require('electron');
  const note = (o) => fs.appendFileSync(`${process.env.COUCH_DEMO}.log.jsonl`, JSON.stringify(o) + '\n');
  Notification.prototype.show = () => note({ notification: 1 }); // it would show on the real desktop, with a sound
  shell.openExternal = async (url) => note({ opened: url });
  shell.openPath = async (path) => (note({ opened: path }), '');
  shell.showItemInFolder = (path) => note({ opened: path });
  // Windows knows the real Desktop whatever the environment says.
  for (const [name, dir] of [['desktop', 'Desktop'], ['documents', 'Documents'], ['downloads', 'Downloads'], ['pictures', 'Pictures']]) app.setPath(name, join(process.env.USERPROFILE, dir));
  // --mute-audio does not mute the voice of Windows itself.
  app.on('web-contents-created', (_e, wc) => wc.on('dom-ready', () => wc.executeJavaScript('speechSynthesis.speak = (u) => setTimeout(() => u.onend && u.onend(new Event("end")), 300); 0').catch(() => {})));
  // Nobody is there to tap Yes: at least show what he asked for.
  app.on('web-contents-created', (_e, wc) => {
    const send = wc.send.bind(wc);
    wc.send = (ch, ev) => (ev?.t === 'confirm' && note({ needsTap: ev.action, source: ev.source }), send(ch, ev));
  });
  if (process.env.FAKE) {
    const brain = require(process.env.FAKE);
    const put = (t) => fs.appendFileSync(join(process.env.COUCH_DEMO, '../sent.txt'), `${t}\n`);
    require('node:http').createServer((q, r) => {
      let b = '';
      q.on('data', (d) => (b += d)).on('end', () => {
        put(b);
        const [s, u] = JSON.parse(b).messages;
        const text = typeof u.content === 'string' ? u.content : u.content.find((c) => c.type === 'text').text;
        r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: brain(s.content, text, typeof u.content !== 'string') } }] }));
      });
    }).listen(Number(new URL(process.env.BRAIN_URL).port), '127.0.0.1');
    const get = globalThis.fetch;
    globalThis.fetch = (u, o) => (put(`FETCH ${u?.url ?? u}`), get(u, o));
  }
  const cp = require('node:child_process');
  const real = cp.spawn;
  cp.spawn = (file, ...a) => {
    if (/explorer/i.test(String(file))) throw new Error('real app blocked');
    return real(file, ...a);
  };
  const log = console.log;
  console.log = (...a) => (/agent step/.test(String(a[0])) && note({ step: a.join(' ') }), log(...a));
  app.whenReady().then(() => {
    // The last request is done: end the app instead of waiting for the clock.
    const asks = fs.readFileSync(process.env.COUCH_DEMO, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).length;
    setInterval(() => fs.existsSync(`${process.env.COUCH_DEMO}.log.jsonl`) && fs.readFileSync(`${process.env.COUCH_DEMO}.log.jsonl`, 'utf8').split('\n').filter((l) => l.includes('"done":')).length >= asks && setTimeout(() => app.exit(0), 3000), 1000);
  });
} else {
  const { spawnSync } = require('node:child_process');
  const os = require('node:os');
  const repo = join(__dirname, '..');
  const box = resolve(process.argv[2]);
  const home = join(box, 'home');
  const data = join(box, 'data');
  for (const d of ['Desktop', 'Documents', 'Downloads', 'Pictures', 'AppData/Local', 'AppData/Roaming']) fs.mkdirSync(join(home, d), { recursive: true });
  fs.mkdirSync(data, { recursive: true });
  const demo = join(box, 'tasks.txt');
  fs.writeFileSync(demo, fs.readFileSync(process.argv[3], 'utf8').replaceAll('{HOME}', home));
  fs.rmSync(`${demo}.log.jsonl`, { force: true });
  fs.rmSync(join(box, 'sent.txt'), { force: true });
  fs.rmSync(join(os.tmpdir(), `stick-live-tasks-${basename(box)}.txt`), { force: true });
  // A copy without your .env: only the keys of the AI and of the search go in, by name.
  const pack = join(box, 'app');
  const link = join(pack, 'node_modules');
  if (fs.existsSync(link)) fs.rmdirSync(link);
  fs.cpSync(process.env.DIST ?? join(repo, 'dist'), join(pack, 'dist'), { recursive: true });
  fs.cpSync(join(repo, 'package.json'), join(pack, 'package.json'));
  fs.symlinkSync(join(repo, 'node_modules'), link, 'junction');
  fs.writeFileSync(join(data, 'settings.json'), JSON.stringify({ muted: true, voice: false, onboarded: true, curious: false, devicesPanel: false, watch: false, fullControl: true, sendFileNames: true, sendFileContents: true, brain: 'gemini', roots: ['Desktop', 'Documents', 'Downloads', 'Pictures'].map((d) => join(home, d)) }));
  const keys = Object.fromEntries(fs.readFileSync(join(process.env.APPDATA, 'couch', '.env'), 'utf8').split(/\r?\n/).map((l) => /^((?:GEMINI|GROQ|OPENROUTER|SERPAPI)_\w+)=(.+)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, '')]));
  const pass = Object.fromEntries(['SystemRoot', 'SystemDrive', 'PATH', 'PATHEXT', 'ComSpec', 'TEMP', 'TMP', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'PSModulePath'].map((k) => [k, process.env[k]]));
  const env = { ...pass, ...keys, USERPROFILE: home, HOME: home, APPDATA: join(box, 'appdata'), COUCH_DEMO: demo, ...(process.env.FAKE ? { FAKE: resolve(process.env.FAKE), BRAIN_URL: `http://127.0.0.1:${process.env.PORT ?? 9861}`, BRAIN_MODEL: 'fake', GEMINI_API_KEY: '', GROQ_API_KEY: '', OPENROUTER_API_KEY: '', SERPAPI_API_KEY: '' } : {}), PIP_USER: '1', PYTHONUSERBASE: join(box, 'python') }; // what he installs stays in the box
  try {
    spawnSync(join(repo, 'node_modules/electron/dist/electron.exe'), ['-r', __filename, pack, `--user-data-dir=${data}`, '--mute-audio'], { env, stdio: 'ignore', timeout: Number(process.env.SECS ?? 380) * 1000 });
  } finally {
    if (fs.existsSync(link)) fs.rmdirSync(link); // only the link, never what it points to
  }
  const out = fs.existsSync(`${demo}.log.jsonl`) ? fs.readFileSync(`${demo}.log.jsonl`, 'utf8') : 'nothing happened\n';
  const files = ['Desktop', 'Documents', 'Downloads', 'Pictures'].flatMap((d) => fs.readdirSync(join(home, d), { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => `${join(f.parentPath, f.name)} ${fs.statSync(join(f.parentPath, f.name)).size} bytes`);
  fs.writeFileSync(join(os.tmpdir(), `stick-live-tasks-${basename(box)}.txt`), `${out}\nfiles in his home:\n${files.join('\n')}\n`);
}
