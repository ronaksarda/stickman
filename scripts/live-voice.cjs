// Tests the real app with a pretend microphone: the whole way from sound to answer, with the real voice model in the real page.
// Windows reads the sentences into files, Chromium plays the files into the microphone. Nothing is played aloud, no key is used and
// nothing is sent: the speech service is a stand-in in here. Run it on the invisible desktop, after "npm run build":
//
// Add numbers after live-voice.cjs to run only those cases (and to the name of the log: "1 2" writes stick-live-voice12.txt).
//
//   powershell -ExecutionPolicy Bypass -File scripts/hidden-desktop.ps1 -Cmd "node scripts/live-voice.cjs" -Log stick-live-voice.txt -Secs 240
//
// The first half runs in Electron, in front of the app. The second half starts it, once for each case.
const { join } = require('node:path');
const fs = require('node:fs');

if (process.versions.electron) {
  const { app, ipcMain } = require('electron');
  const how = JSON.parse(process.env.STICK_CASE);
  const t0 = Date.now();
  const log = (o) => fs.appendFileSync(how.log, JSON.stringify({ t: Date.now() - t0, ...o, ms0: Date.now() - t0 }) + '\n');
  // ----- the stand-in for the speech service -----
  globalThis.WebSocket = class {
    bytes = 0;
    constructor(url) {
      log({ line: new URL(url).searchParams.get('model_id') });
      setTimeout(() => (how.broken ? this.onclose?.() : this.onmessage?.({ data: '{"message_type":"session_started"}' })), 300);
    }
    send(s) {
      const m = JSON.parse(s);
      const before = this.bytes;
      this.bytes += Buffer.from(m.audio_base_64, 'base64').length;
      const say = (type, text) => setTimeout(() => this.onmessage?.({ data: JSON.stringify({ message_type: type, text }) }), 50);
      if (!before && this.bytes) say('partial_transcript', 'set a timer');
      if (m.commit) log({ sent: this.bytes / 32_000 }), say('committed_transcript', how.text);
    }
    close() {}
  };
  globalThis.fetch = async (url, o) => {
    if (!String(url).includes('elevenlabs.io/v1/speech-to-text')) throw new Error('no internet in this test');
    log({ whole: (o.body.get('file').size - 44) / 32_000 });
    return Response.json({ text: how.whole ?? how.text });
  };
  // His other helpers start the same way. The first line they get tells which one it is: those go on to the real PowerShell.
  const LISTENER = `process.stdin.once('data', (d) => {
    if (Buffer.from(String(d).split('\\n')[0], 'base64').includes('class Wake')) return console.log('ready'), setTimeout(() => console.log('heard 0.90 ' + Buffer.alloc(64000).toString('base64')), 7000);
    const p = require('child_process').spawn('powershell.exe', process.argv.slice(1), { windowsHide: true });
    p.stdin.write(d), process.stdin.pipe(p.stdin), p.stdout.pipe(process.stdout), p.stderr.pipe(process.stderr), p.on('exit', (c) => process.exit(c ?? 1));
  })`;
  // ----- "hey stick": the listener of Windows is replaced by a program that says it heard it -----
  if (how.wake) {
    const cp = require('node:child_process');
    const real = cp.spawn;
    cp.spawn = (cmd, args, opts) =>
      cmd === 'powershell.exe' && String(args?.at(-1)).startsWith('Invoke-Expression') ? real('node', ['-e', LISTENER, '--', ...args], opts) : real(cmd, args, opts);
  }
  app.on('web-contents-created', (_e, wc) => {
    const send = wc.send.bind(wc);
    let cmdChannel = '';
    let lastId = 0;
    wc.send = (ch, ev) => {
      if (ev?.t === 'listen' && ev.on) (cmdChannel = ch), (lastId = ev.id);
      if (['words', 'say', 'listen', 'you'].includes(ev?.t)) log({ to: wc.getURL().split('/').pop(), ...ev });
      send(ch, ev);
    };
    wc.on('console-message', (e) => e.level === 'error' && !e.message.includes('frame-ancestors') && log({ error: e.message }));
    wc.once('did-finish-load', () => {
        if (!wc.getURL().endsWith('index.html')) return;
        setTimeout(() => app.exit(0), how.ms ?? 17_000);
        if (how.wake) return;
        const click = () => ipcMain.emit('cmd', { sender: wc }, { c: 'mic' });
        setTimeout(() => (log({ click: 1 }), click()), 5000);
        if (how.clickAgain) setTimeout(click, 5000 + how.clickAgain);
        if (how.hold) setTimeout(() => send(cmdChannel, { t: 'listen', on: true, id: lastId, hold: true }), 5400), setTimeout(() => (log({ up: 1 }), send(cmdChannel, { t: 'listen', on: false })), 5000 + how.hold);
        if (how.third) setTimeout(click, 5000 + how.third);
    });
  });
} else {
  const { execFileSync, spawnSync } = require('node:child_process');
  const os = require('node:os');
  const repo = join(__dirname, '..');
  const tmp = fs.mkdtempSync(join(os.homedir(), '.stick-voice-'));
  const out = join(os.tmpdir(), `stick-live-voice${process.argv.slice(2).join('')}.txt`);
  fs.writeFileSync(out, '');
  const tell = (s) => (console.log(s), fs.appendFileSync(out, s + '\n'));
  // A copy without your keys: the app would read the .env that lies next to it.
  const pack = join(tmp, 'app');
  fs.cpSync(join(repo, 'dist'), join(pack, 'dist'), { recursive: true });
  fs.cpSync(join(repo, 'package.json'), join(pack, 'package.json'));
  const link = join(pack, 'node_modules');
  fs.symlinkSync(join(repo, 'node_modules'), link, 'junction');
  // One recording: 1 s of nothing, words, a pause of 1.2 s, words again, a long quiet end.
  const wav = (name, ssml) => {
    const f = join(tmp, name);
    const full = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>${ssml}</speak>`;
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${f}',(New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(48000,'Sixteen','Mono'))); $s.SpeakSsml("${full}"); $s.Dispose()`]);
    return f;
  };
  const speech = wav('speech.wav', "<break time='1000ms'/>Set a timer<break time='1200ms'/>for ten minutes<break time='9000ms'/>");
  const slow = wav('slow.wav', "<break time='1000ms'/>Set a timer<break time='2600ms'/>for ten minutes<break time='9000ms'/>");
  const story = wav('story.wav', "<break time='1000ms'/>" + 'I was thinking about the trip we want to make with the whole family next summer<break time=\'1900ms\'/>'.repeat(6) + "<break time='9000ms'/>");
  const quiet = wav('quiet.wav', "<break time='9000ms'/><break time='9000ms'/>");
  const text = 'Set a timer for 10 minutes.';
  const cases = [
    { name: 'a sentence with a pause in it', mic: speech, text, check: (l) => [['words show while he speaks', l.some((x) => x.t2 === 'set a timer')], ['"Listening" comes with the first sound, and before the words', at(l, 'Listening...') < at(l, 'set a timer')], ['the whole sentence arrived, in one piece', l.filter((x) => x.sent).length === 1 && l.find((x) => x.sent).sent > 3.2 && l.find((x) => x.sent).sent < 8], ['understood', l.some((x) => x.you === text)], ['nothing sent twice', !l.some((x) => x.whole)]] },
    { name: 'the line breaks', mic: speech, text, broken: true, check: (l) => [['the whole recording is sent instead', l.some((x) => x.whole > 3.2)], ['understood', l.some((x) => x.you === text)]] },
    { name: 'nobody says anything', mic: quiet, text, check: (l) => [['no sound left the PC', !l.some((x) => x.line || x.whole)], ['he stops by himself', l.some((x) => x.off)]] },
    { name: 'a second click ends it', mic: speech, text: 'Set a timer', clickAgain: 2100, check: (l) => [['stopped early, with the words so far', l.find((x) => x.sent)?.sent < 2.6], ['understood', l.some((x) => x.you === 'Set a timer')]] },
    { name: 'two quick clicks, then a third', mic: speech, text, clickAgain: 30, third: 1500, ms: 19_000, check: (l) => [['he is not stuck: the third click listens again', l.some((x) => x.you === text)]] },
    { name: '"hey stick, set a timer" and nothing after it', mic: quiet, wake: true, text: '', whole: 'Hey stick, set a timer for 10 minutes', ms: 20_000, check: (l) => [['done without a click', l.some((x) => x.you === 'set a timer for 10 minutes')]] },
    { name: '"hey stick, open" and the rest after a pause', mic: speech, wake: true, text, whole: 'Hey stick, listen', ms: 24_000, check: (l) => [['both halves together', l.some((x) => x.you === `listen ${text}`)], ['one microphone, not two', l.filter((x) => x.sent).length === 1 && l.find((x) => x.sent).sent < 7]] },
    { name: 'the TV says something like his name', mic: speech, wake: true, text, whole: 'So the stick is new', ms: 20_000, check: (l) => [['nothing shows, nothing is sent on', !l.some((x) => x.line || x.you || x.t2 === 'Listening...')]] },
    { name: 'the key held down, with a long pause to think', mic: slow, text, hold: 6800, check: (l) => [['the pause did not end it, both halves arrived', l.find((x) => x.sent)?.sent > 4.5], ['the answer starts when the key goes up, not 1.4 s later', l.find((x) => x.sent)?.ms0 - l.find((x) => x.up)?.ms0 < 700], ['understood', l.some((x) => x.you === text)]] },
    { name: 'a long story with pauses, longer than half a minute', mic: story, text, ms: 58_000, check: (l) => [['all of it arrived, in one piece', l.filter((x) => x.sent).length === 1 && l.find((x) => x.sent).sent > 33], ['understood', l.some((x) => x.you === text)]] },
  ];
  const at = (l, w) => l.find((x) => x.t2 === w)?.t ?? Infinity;
  let bad = 0;
  const only = process.argv.slice(2).map(Number);
  try {
    cases.forEach((c, i) => {
      if (only.length && !only.includes(i + 1)) return;
      const data = join(tmp, `data${i}`);
      fs.mkdirSync(join(data, 'files'), { recursive: true });
      fs.writeFileSync(join(data, 'settings.json'), JSON.stringify({ muted: true, voice: true, onboarded: true, wakeWord: !!c.wake, devicesPanel: false, roots: [join(data, 'files')], brain: 'ollama' }));
      const { check, ...rest } = c;
      const log = join(data, 'log.jsonl');
      fs.writeFileSync(log, '');
      const env = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP, TMP: process.env.TMP, USERPROFILE: process.env.USERPROFILE, APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA, ProgramData: process.env.ProgramData, ELEVENLABS_API_KEY: 'test-key', ...(process.env.VITE_DEV_SERVER_URL && { VITE_DEV_SERVER_URL: process.env.VITE_DEV_SERVER_URL }), STICK_CASE: JSON.stringify({ ...rest, log }) };
      const r = spawnSync(join(repo, 'node_modules/electron/dist/electron.exe'), ['-r', __filename, pack, `--user-data-dir=${data}`, '--mute-audio', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${c.mic}%noloop`], { env, encoding: 'utf8', timeout: 75_000 });
      const l = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((s) => JSON.parse(s)).map((x) => ({ ...x, t2: x.text, you: x.you ?? undefined }));
      // the "t" of an event and the "t" of the clock share a name: the event wins in the file, so tell them apart here
      const nice = l.map((x) => (x.to ? { ...x, you: x.to.startsWith('results') && x.t === 'you' ? x.text : undefined, off: x.t === 'listen' && x.on === false, t: x.ms0 } : x));
      tell(`${i + 1}. ${c.name}`);
      for (const [what, ok] of check(nice)) tell(`   ${ok ? 'ok  ' : 'FAIL'} ${what}`), (bad += ok ? 0 : 1);
      const errors = l.filter((x) => x.error);
      if (errors.length) tell(`   page errors: ${errors.map((x) => x.error).join(' | ').slice(0, 500)}`), bad++;
      if (process.env.VERBOSE || bad) tell(l.map((x) => '     ' + JSON.stringify(x).slice(0, 200)).join('\n') + '\n' + `${r.status} ${r.signal} ${r.error ?? ''}\n${r.stdout}${r.stderr}`.slice(0, 1500));
    });
  } finally {
    fs.rmdirSync(link); // only the link, never what it points to
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  tell(bad ? `${bad} FAILED` : 'All good.');
  process.exit(bad ? 1 : 0);
}
