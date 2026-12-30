// START HERE when you want to know how the whole app hangs together. But read the short files first.
//
// This is the "main process", the boss. There is exactly one. It may touch files, keys and other programs.
// The pages in src/ are only what you see. They may not touch anything, they send a short message to this file and ask.
//
// Do not read it top to bottom. Go to the very end, to app.whenReady(): that is where the app starts.
// Then follow one path: onCmd (a message arrives) -> onHotkey -> heard -> handleText -> say.
//
// The name "couch" is old. He used to be a man on a couch. couch = the window of the stickman, results = the chat window.

import { spawn } from 'node:child_process';
import { app, BrowserWindow, powerMonitor, powerSaveBlocker, dialog, globalShortcut, ipcMain, Menu, nativeImage, screen, session, shell, Tray, type IpcMainEvent, type MenuItemConstructorOptions, type Rectangle } from 'electron';
import { config as loadEnv } from 'dotenv';
import { once } from 'node:events';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import { z } from 'zod';
import { loadSettings, saveSettings, type Settings } from './settings';
import { ASKS_HELP, HELP, HELP_SAID, line, type LineKind } from './persona';
import { warm } from './talk';
import { hear, isNoise, setHints, silence, speak, sttReady, transcribe, voiceUsedUp, type Live } from './voice';
import * as drive from './drive';
import type { CardItem, CouchEvent, DeviceView, GuyState, Prop, Rect } from './preload';
import * as workflow from './workflow';
import { brainStatus, getProvider, ollamaTag, pullModel, setProvider, setRateLimitHook, TAG_SIZES } from './gemma';
import { initRegistry, listDevices, setSimVisible, type DeviceState } from './devices/registry';
import { NOT_SAVED } from './kept';
import { hide } from './private';
import { aboutUser, addFact, closeMemory, forgetMe, initMemory, knowsAnything, setAbout } from './memory';
import { hasNews } from './brief';
import * as curious from './curious';
import * as onboarding from './onboarding';
import { forgetLearned, initLearn, learnedSummary } from './learn';
import { afterWake, startWake, stopWake, type Heard } from './wake';
import { forgetPeople, initPeople, peopleFile } from './people';
import { flushTrace, initTrace } from './trace';
import type { Step } from './policy';
import { getChaos, initSim, simState } from './devices/sim';
import { adapterFor } from './devices/adapters';
import { onDeviceState } from './tools/devices';
import { cardAction, fileTools, resetIndex, setRoots, startIndex } from './tools/files';
import { warmUp } from './tools/hands';
import { keyDown, runPs } from './tools/ui';
import { keyCode, untilUp } from './hold';
import { fetchUpdate, newer } from './update';
import { dim, SITES } from './tools/local';
import { playerBounds } from './tools/media';
import { clearRing, ringOn } from './tools/ring';
import { cancelSchedule, listSchedules, startSchedules } from './tools/schedule';
import { cleanupSessions } from './tools/web';
import { rt, type Item } from './tools/rt';
import { forgetPhones, lanAddress, newQrKey, pushPhone, startWatch, tunnel, watchCert, type WatchReply } from './watch';
import { qrSvg } from './qr';
import { mouseFor, phoneShot, phoneTouch } from './tools/screen';

// Chromium gives audio "focus" to one player at a time: a video starting paused his voice. Both play now.
app.commandLine.appendSwitch('disable-features', 'AudioFocusEnforcement,MediaSessionService,HardwareMediaKeyHandling');

// Keys: a .env next to the app (dev), or in the user data folder (installed build). Never sent to the renderer.
// The user data file comes first: dotenv keeps the first value it sees, even an empty one copied from .env.example.
loadEnv({ path: [join(app.getPath('userData'), '.env'), join(app.getAppPath(), '.env')], quiet: true });
initTrace(); // Sentry must start before the app is ready; it is a no-op without SENTRY_DSN

const DEV_URL = process.env.VITE_DEV_SERVER_URL; // set only by `npm run dev`
const COUCH_W = 240;
const COUCH_H = 210;
const HOTKEYS = ['Control+Alt+Space', 'Control+Shift+Space', 'Alt+`', 'Control+Alt+C', 'F9'];
const STOP_KEY = 'Control+Alt+X';
const SLEEP_MS = 5 * 60_000;
// The public download page.
const SITE_URL = process.env.COUCH_SITE_URL || 'https://ronaksarda.github.io/stickman/';

// Everything below with "let" is the memory of the app while it runs. It is gone after a restart.
// What must survive a restart is written to a file, see settings.ts and memory.ts.
let settings: Settings;
let couch: BrowserWindow;
let results: BrowserWindow;
let devices: BrowserWindow;
let setup: BrowserWindow | null = null;
let privacy: BrowserWindow | null = null;
let indexing = false;
const tileRects = new Map<string, Rect>();
// Every card ever shown, by key, so an older card's buttons act on that card's own file. Bounded.
const cardItems = new Map<string, Item>();
let setNo = 0;
let undoTimer: NodeJS.Timeout | null = null;
let tray: Tray;
let quitting = false;
let osReducedMotion = false;

let guy: GuyState = 'idle';
let phase: drive.Phase = 'idle';
/**
 * One recording. first = the sentence that came in the same breath as "hey stick"; null when that was not for him.
 * trail = where the mouse was meanwhile, so "this" has a meaning; null = over his own windows.
 * Until it is known that he is meant, the sound waits in "held" and goes nowhere.
 */
type Turn = { id: number; on: boolean; micOn: boolean; held: Uint8Array[]; live: Live | null; first: Promise<string | null> | null; trail: ({ x: number; y: number } | null)[] };
let turn: Turn | null = null;
let turnNo = 0;
let usedAt = Date.now(); // when the user last asked for something
let question: { id: string; at: number } | null = null; // he asked something about the user, and is open for the answer
let curiosity = curious.fresh();
let sayId = 0;
const hearers = new Map<number, (whole: boolean) => void>(); // who waits for the end of a line
let spokenId = 0; // the last line he finished: smaller than sayId = he is still talking
let agentBusy = false; // the agent loop is on a task
let chatOpen = false; // the chat only shows when the user opens it, never on its own
let sleepTimer: NodeJS.Timeout | null = null;
let sulkTimer: NodeJS.Timeout | null = null;
let watchOut: WatchReply | null = null; // what he says during a watch request, sent back to the watch
let watchJob: Promise<unknown> | null = null;
let watchAsked: () => void = () => undefined;
let watchServers: Server[] = [];
let onPhone = false; // the task came from the phone: the phone talks, the PC stays quiet
let phoneWin: BrowserWindow | null = null;

// ---------- helpers ----------

const pageUrl = (page: 'index' | 'results' | 'devices' | 'onboarding' | 'privacy') =>
  DEV_URL ? new URL(`${page}.html`, DEV_URL).href : `file://${join(__dirname, '../renderer', `${page}.html`).replace(/\\/g, '/')}`;
const appOrigin = () => (DEV_URL ? new URL(DEV_URL).origin : 'file://');
const isAppUrl = (url: string) => (DEV_URL ? url.startsWith(new URL(DEV_URL).origin + '/') : url.startsWith('file://'));

// Send a message to one of the windows. The other direction, window to main, arrives in onCmd further down.
const FOR_PHONE = ['you', 'say', 'status', 'state', 'card', 'cards', 'confirm', 'closeConfirm', 'undo'];
function emit(target: BrowserWindow | null, ev: CouchEvent) {
  if (target === results && settings.watch && FOR_PHONE.includes(ev.t)) pushPhone({ ...ev, ...("image" in ev ? { image: undefined } : {}) });
  if (target && !target.isDestroyed()) target.webContents.send('evt', ev);
}

// Tell the windows what he is doing right now, so the drawing fits: walking, listening, thinking...
function pushState() {
  const state = phase !== 'idle' ? phase : agentBusy && guy !== 'listening' && guy !== 'talking' ? 'working' : guy;
  emit(couch, { t: 'state', state });
  emit(results, { t: 'state', state: guy === 'thinking' && !agentBusy ? 'thinking' : state });
}

let gone = false; // hidden while something fills the screen
function comeBack() {
  if (gone) (gone = false), couch.showInactive();
}
function setGuy(s: GuyState) {
  if (s !== 'idle' && s !== 'asleep') comeBack();
  guy = s;
  pushState();
  if (sleepTimer) clearTimeout(sleepTimer);
  if (s === 'idle') sleepTimer = setTimeout(() => guy === 'idle' && phase === 'idle' && setGuy('asleep'), SLEEP_MS);
}

function sulk() {
  setGuy('sulking');
  if (sulkTimer) clearTimeout(sulkTimer);
  sulkTimer = setTimeout(() => guy === 'sulking' && setGuy('idle'), 6000);
}

/** Bubble first, voice after. Every voice line also shows as text. */
function say(text: string, cacheAudio = false) {
  const id = ++sayId;
  comeBack();
  emit(couch, { t: 'say', id, text });
  const card = text.length > 130 && !chatOpen && !results.isVisible(); // more than fits over his head
  if (card) peek();
  emit(results, { t: 'say', id, text, card });
  watchOut?.reply.push(text);
  demoLog({ say: text, id });
  if (guy === 'idle') setGuy('talking');
  if (!settings.voice || settings.muted || onPhone) return;
  void speak(hide(text), cacheAudio, (pcm) => settings.muted || emit(couch, { t: 'piece', id, pcm }), () => sayId - id <= 5).then((bytes) => { // his page keeps five waiting lines: no sound for an older one, it would hold up the rest
    if (voiceUsedUp()) status('My voice is used up for this month, so I write.');
    if (bytes === true) return emit(couch, { t: 'piece', id, pcm: null });
    if (settings.muted) return;
    emit(couch, { t: 'audio', id, bytes }); // the couch queues lines in order
    if (process.env.COUCH_DEMO && bytes) writeFileSync(`${process.env.COUCH_DEMO}.say-${id}.mp3`, bytes), demoLog({ audio: id });
  });
}
// Thrown again and again: he counts. After three in a row he only shows the line, so his free voice is left for real answers.
let throws = 0;
let flewAt = 0;
let flewId = -1;
function flew() {
  throws = Date.now() - flewAt < 60_000 ? throws + 1 : 1;
  flewAt = Date.now();
  const text = line('dropped', { throws, fast: drive.flight.speed > 2500, high: drive.flight.high, name: aboutUser().name });
  if (flewId === sayId && spokenId < sayId) hush(); // still on about the last flight
  if (throws > 3) return emit(couch, { t: 'status', text });
  say(text);
  flewId = sayId;
}
function saidUpTo(id: number, whole = true) {
  spokenId = Math.max(spokenId, id);
  for (const [k, done] of hearers) if (k <= spokenId) hearers.delete(k), done(whole);
}
/** Silence, now. all: also what he points at. */
function hush(all = false): boolean {
  const on = spokenId < sayId || ringOn();
  emit(couch, { t: 'stopAudio' });
  silence();
  saidUpTo(sayId, false);
  if (guy === 'talking') setGuy('idle');
  if (all) clearRing(), drive.turnBack();
  return on;
}
// line(k) picks one of his ready-made sentences, see persona.ts.
const sayKind = (k: LineKind) => say(line(k), true); // fixed lines repeat: cache their audio. Dynamic replies are never cached.

function failed(e: unknown) {
  console.error('[couch] error:', e instanceof Error ? e.name : 'unknown'); // never messages: they can hold text or paths (edge 51)
  sayKind('error');
  sulk();
}

// ---------- windows ----------

// The same safety settings for every window: a page cannot reach files or programs, only the few messages in preload.ts.
const secure = {
  preload: join(__dirname, 'preload.js'),
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  webviewTag: false,
  spellcheck: false,
};

function createCouch() {
  const home = drive.cornerPoint(screen.getPrimaryDisplay().workArea, settings.homeCorner.corner, COUCH_W, COUCH_H);
  couch = new BrowserWindow({
    ...home,
    width: COUCH_W,
    height: COUCH_H,
    useContentSize: true,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    focusable: false, // a click on him never takes the keyboard away from the user, and he is not in Alt+Tab
    show: false,
    title: 'Stick',
    icon: trayIcon(),
    webPreferences: { ...secure, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false },
  });
  // 'floating' = above normal windows, below the Alt+Tab screen, the taskbar and fullscreen games.
  couch.setAlwaysOnTop(true, 'floating');
  couch.setIgnoreMouseEvents(true); // his window is a box, he is not: the page says when the mouse is on him
  // Windows can nudge the size when crossing monitors with different scaling; force it back.
  couch.on('resize', () => {
    const [w, h] = couch.getSize();
    if (w !== COUCH_W || h !== COUCH_H) couch.setBounds({ ...couch.getBounds(), width: COUCH_W, height: COUCH_H });
  });
  const showCouch = () => couch.showInactive();
  couch.once('ready-to-show', showCouch);
  couch.webContents.once('did-finish-load', showCouch);
  couch.on('close', (e) => !quitting && e.preventDefault());
  // His page crashed (graphics driver, too little memory): he would be gone, and whoever waits for the end of his line would wait for ever.
  couch.webContents.on('render-process-gone', () => {
    if (quitting) return;
    if (turn) dropTurn(), setGuy('idle');
    hush();
    couch.setIgnoreMouseEvents(true);
    setTimeout(() => !couch.isDestroyed() && couch.reload(), 500);
  });
  void couch.loadURL(pageUrl('index'));
}

const TALK = { width: 360, height: 560 };
const mouseIn = new Set<BrowserWindow>();

/** The chat: comic balloons on a see-through window next to him. Hidden until asked for; only the balloons take the mouse. */
function createTalk() {
  results = new BrowserWindow({
    ...TALK,
    show: false,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'Stick: dialogue',
    icon: trayIcon(),
    webPreferences: { ...secure, backgroundThrottling: false },
  });
  results.setAlwaysOnTop(true, 'floating');
  results.setIgnoreMouseEvents(true);
  results.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    showTalk(false);
  });
  // A crashed window would leave him silent until a restart.
  results.webContents.on('render-process-gone', () => !quitting && setTimeout(() => results.reload(), 500));
  void results.loadURL(pageUrl('results'));
}

/** Beside his home corner. Off to the side of the video player when that is open. */
function dockTalk() {
  if (!results || results.isDestroyed()) return;
  const h = drive.homeBounds();
  const area = screen.getDisplayMatching(h).workArea;
  const { width } = TALK;
  const height = Math.min(TALK.height, area.height); // 768 lines at 150 percent leave less than that
  const mid = h.x + h.width / 2;
  const left = mid - 26 - width >= area.x; // he stands on the right of it when there is room
  let x = left ? mid - 26 - width : mid + 26;
  const want = h.y + 178 - height; // 178: just under his chin, plus the type box
  const y = Math.min(Math.max(want, area.y), area.y + area.height - height);
  const p = playerBounds();
  const clash = p && x < p.x + p.width && p.x < x + width && y < p.y + p.height && p.y < y + height;
  if (clash) x = Math.max(area.x, p.x - width - 12);
  results.setBounds({ x: Math.round(x), y: Math.round(y), width, height });
  emit(couch, { t: 'dock', side: left ? 'left' : 'right' });
  emit(results, { t: 'dock', side: left ? 'left' : 'right' });
}

function showTalk(on: boolean, focus = false) {
  chatOpen = on;
  for (const w of [couch, results]) emit(w, { t: 'talk', open: on });
  buildTray();
  if (!on) return results.hide();
  comeBack();
  dockTalk();
  if (focus) {
    results.show();
    results.focus();
    emit(results, { t: 'openInput' });
  } else if (!results.isVisible()) results.showInactive();
}

/** A question, a choice or a long answer: only that one card shows, then it goes away again. */
function peek() {
  if (chatOpen || results.isVisible()) return;
  dockTalk();
  emit(couch, { t: 'peek', on: true });
  results.showInactive();
}

function showCard(title: string, body: string, stay = false) {
  peek();
  emit(results, { t: 'card', title, body, stay });
}

// ---------- devices panel ----------

function createDevices() {
  devices = new BrowserWindow({
    width: 380,
    height: 440,
    show: false,
    frame: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    title: 'Stick: devices',
    icon: trayIcon(),
    backgroundColor: '#fffaf0',
    webPreferences: secure,
  });
  devices.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    devices.hide();
    saveAndApply({ devicesPanel: false });
  });
  devices.once('ready-to-show', () => settings.devicesPanel && devices.showInactive());
  void devices.loadURL(pageUrl('devices'));
}

const view = (id: string, state: DeviceState, online = true): DeviceView | null => {
  const d = listDevices().find((x) => x.id === id);
  return d ? { id, name: d.name, room: d.room, kind: d.kind, adapter: d.adapter, state, online } : null;
};

function pushDevice(id: string, state: DeviceState, online = true) {
  emit(devices, { t: 'device', id, state, online });
}

/** Full list for the panel. Real devices are read with a short timeout; silence shows as offline, never as a guess. */
async function pushDeviceList() {
  const list = await Promise.all(
    listDevices().map(async (d) => {
      if (d.adapter === 'sim') return view(d.id, getChaos(d.id).offline ? {} : simState(d.id), !getChaos(d.id).offline);
      try {
        const s = await Promise.race([adapterFor(d).getState(), new Promise<never>((_, r) => setTimeout(() => r(new Error('timeout')), 3500))]);
        return view(d.id, s);
      } catch {
        return view(d.id, {}, false);
      }
    }),
  );
  emit(devices, { t: 'devices', list: list.filter((x): x is DeviceView => x !== null) });
}

// ---------- setup and privacy windows ----------

/** Lost him? A tray click puts him on top of the other windows. */
/** Without a line he only shows himself: "Here I am" out loud at every click on his icon was a pest. */
function summon(hello?: string) {
  couch.showInactive();
  couch.moveTop();
  if (hello) say(hello);
  else status('Here.');
}

function setupWindow(): BrowserWindow {
  if (setup && !setup.isDestroyed()) return setup;
  const { width, height } = screen.getPrimaryDisplay().workArea;
  setup = new BrowserWindow({ width: Math.min(640, width), height: Math.min(720, height), center: true, show: false, title: 'Stick setup', icon: trayIcon(), autoHideMenuBar: true, webPreferences: secure });
  void setup.loadURL(pageUrl('onboarding'));
  return setup;
}

function showPrivacy() {
  if (!privacy || privacy.isDestroyed()) {
    const { width, height } = screen.getPrimaryDisplay().workArea;
    privacy = new BrowserWindow({ width: Math.min(720, width), height: Math.min(640, height), title: 'What leaves this machine', icon: trayIcon(), autoHideMenuBar: true, webPreferences: secure });
    void privacy.loadURL(pageUrl('privacy'));
  }
  privacy.show();
  privacy.focus();
}

/** Index and watch only after the folder consent. Called once onboarding saves, or at boot when already set up. */
function startFiles() {
  if (indexing) return setRoots(settings.roots);
  indexing = true;
  startIndex();
}

let update = ''; // a newer version that is there
/** Fetches it, checks it, and lets it install itself. He is back a moment later. */
async function doUpdate() {
  status('Fetching the new version');
  const file = await fetchUpdate(update).catch((e: Error) => (console.error('[couch] update:', e.message), null));
  if (!file) return say("The update didn't arrive in one piece, so I left it. Please try again later.");
  spawn(file, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).on('error', () => say('Windows would not start the update.')).on('spawn', () => app.quit()).unref();
}

async function doForgetMe() {
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    buttons: ['Forget me', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Forget me',
    message: 'Delete your taste profile, habits and play history, everything he learned, your answers, the install id, and the file index?',
    detail: 'Your files are not touched. Stick rebuilds the index next time. The last sorted folders can not be put back after this, and recordings of your voice for the yardstick are deleted too.',
  });
  if (response !== 0) return;
  const warn = await forgetMe();
  forgetLearned();
  curiosity = curious.fresh();
  question = null;
  forgetPeople();
  workflow.forgetTurns();
  await resetIndex();
  indexing = false;
  saveAndApply({ shortcuts: [] });
  if (watchToken()) disconnectAll();
  startFiles();
  say(warn ?? 'Done. I forgot everything about you. We start fresh.');
}

async function addFolder() {
  const r = await dialog.showOpenDialog({ properties: ['openDirectory'] });
  const p = r.filePaths[0];
  if (r.canceled || !p) return;
  if (p.startsWith('\\\\')) return say("I can't use network drives. Please pick a folder on this PC.");
  if (!settings.roots.includes(p)) saveAndApply({ roots: [...settings.roots, p] });
  startFiles();
}

/** Opens an empty report in the browser. Only the two version numbers are filled in: nothing he did or heard. */
function reportProblem() {
  const body = `What I asked him:\n\nWhat he did:\n\nWhat I expected:\n\nStick ${app.getVersion()}, Windows ${process.getSystemVersion()}\n\n(Everyone can read this. Leave out names, messages and keys.)`;
  void shell.openExternal(`https://github.com/ronaksarda/stickman/issues/new?body=${encodeURIComponent(body)}`);
}

function about() {
  void dialog
    .showMessageBox({
      type: 'info',
      title: 'About Stick',
      message: `Stick ${app.getVersion()}`,
      detail: `A small stickman who works your PC for you. He thinks with the AI you chose in setup.\nMIT license.${SITE_URL ? `\n${SITE_URL}` : ''}`,
      buttons: SITE_URL ? ['Open website', 'Close'] : ['Close'],
    })
    .then(({ response }) => SITE_URL && response === 0 && void shell.openExternal(SITE_URL));
}

/** Tray actions reuse the workflow with a fixed plan: same policy check, same confirm sheet. */
const runSteps = (label: string, steps: Step[]) => void workflow.request(label, false, steps);

// ---------- requests ----------

const QUIT_LINES = ['Okay, see you later.', 'Going now. Take care.', 'Bye. Start me again any time.'];

function quitWithGoodbye() {
  say(QUIT_LINES[Math.floor(Math.random() * QUIT_LINES.length)]);
  setTimeout(() => app.quit(), 2200); // let the goodbye bubble show first
}

const pickLine = (xs: string[]) => xs[Math.floor(Math.random() * xs.length)];

// "close yourself", "quit", "go away": everything shuts down, nothing left running.
const isQuit = (text: string) =>
  /^(please )?((close|quit|exit|shut ?down|turn off|go away|leave|kill)( (yourself|the app|couch|stick|now|everything|it all))*|stop (yourself|the app|couch|stick))( please)?[.!]*$/i.test(text);

/**
 * Run one watch request and collect what he says meanwhile. The couch window behaves exactly as for typed text.
 * A question in the middle of a task goes back to the watch at once; its answer then waits for the rest of that task.
 */
async function forWatch(work: () => unknown): Promise<WatchReply> {
  const out: WatchReply = { reply: [] };
  watchOut = out;
  const asked = new Promise<void>((r) => (watchAsked = r));
  const r = work();
  // A task from the watch may still be running (he asked something in the middle): then it is over when both are.
  const job: Promise<unknown> = watchJob ? Promise.allSettled([watchJob, r === 'mid' ? null : r]) : Promise.resolve(r);
  watchJob = job;
  // Until the task itself is over, it stays a watch request: no Full control.
  const over = () => {
    if (watchJob !== job) return;
    watchJob = watchOut = null;
    if (onPhone) (onPhone = false), pushSettings();
  };
  void job.then(over, over);
  await Promise.race([r === 'mid' ? job : r, asked]);
  return out;
}

// "Mute yourself", "stop talking" is his voice. Plain "mute" stays the PC's sound.
const HUSH = /^(?:hey |ok |please |stick |couch )*(?:(?:mute|silence) (?:yourself|your voice)|(?:stop|quit) talking|be quiet|shut up|(unmute (?:yourself|your voice)|(?:you can )?(?:talk|speak) again))(?: please)?[.!]*$/i;

// Every request ends up here, spoken or typed. A few things are answered on the spot, the rest goes to workflow.ts.
async function handleText(raw: string, stalled = false, trail: Turn['trail'] = []) {
  const text = raw.trim();
  mouseFor(text, trail);
  emit(couch, { t: 'chips', list: [] });
  if (text) emit(results, { t: 'you', text });
  if (isNoise(text)) {
    sayKind('huh');
    setGuy('idle');
    return;
  }
  usedAt = Date.now();
  if ((guy === 'listening' || guy === 'thinking') && !workflow.busy()) setGuy('idle'); // what is answered on the spot below needs no thinking; the rest says so itself
  if (onboarding.answer(text)) return void setGuy('idle'); // one of his five questions is open
  if (!isQuit(text) && !HUSH.test(text) && gotAnswer(text)) return void setGuy('idle');
  // "Remember to call Mom at 6" is a reminder, not a fact: that goes to the brain.
  // Memory, answered here: saving a fact, re-asking the questions, or admitting he knows nothing yet.
  const rem = /^(?:hey |couch |stick |please )*(?:remember|don'?t forget|note to self|keep in mind)(?: that)?[:,]? (?!to\b)(.{3,200})$/i.exec(text);
  if (rem) {
    if (hide(rem[1]) !== rem[1]) return void say("I don't keep card numbers or passwords, to keep you safe. A password manager can.");
    const kept = addFact(rem[1].replace(/[.!]+$/, ''));
    return void say(pickLine(["Got it. I'll remember that.", "Okay, I'll keep that in mind.", 'Good to know. Saved.']) + (kept ? '' : NOT_SAVED));
  }
  if (/^(?:(?:hey|couch|stick|please|can you) )*(?:ask me|redo|update|change|set up|setup) (?:about )?(?:my |the |your )?(?:preferences|taste|questions|likes)\b.{0,12}$/i.test(text)) {
    say('Sure, five short questions. Say skip any time.');
    return void setTimeout(() => onboarding.askAgain(), 2500);
  }
  if (/\b(what do you know about me|what do i like|my (\w+ )?(preferences|taste|favou?rites?)|do you (know|remember) (me|what i like))[?.! ]*$/i.test(text) && !knowsAnything()) {
    return void say("Not much yet. Tell me: 'remember I love sci-fi', or 'ask me my preferences'.");
  }
  if (/^(?:(?:hey|stick|please|can you|i want to|let me)[ ,]+)*(?:connect|pair|link|add|set ?up|use) (?:you )?(?:to |with |from )?my (?:phone|iphone|android|mobile)\b.{0,20}$/i.test(text)) return void connectPhone().then(() => setGuy('idle'), failed);
  if (/\b(?:your|the) (?:hot ?key|shortcut)\b.{0,12}$|\bhow (?:do|can) i (?:call|wake|talk to) you\b/i.test(text) && text.length < 60) return void say(`Press ${settings.hotkey.replace('Control', 'Ctrl').replaceAll('+', ' + ')} to talk to me, and ${STOP_KEY.replace('Control', 'Ctrl').replaceAll('+', ' + ')} to stop me.`);
  if (isQuit(text)) return quitWithGoodbye();
  const quiet = HUSH.exec(text.trim());
  if (quiet) return void (setMuted(!quiet[1]), setGuy('idle'));
  if (ASKS_HELP.test(text)) {
    emit(results, { t: 'card', title: 'What I can do', body: HELP });
    return void say(pickLine(HELP_SAID));
  }
  try {
    await workflow.request(text, stalled);
  } catch (e) {
    failed(e);
  }
}

function setMuted(on: boolean) {
  saveAndApply({ muted: on });
  if (on) hush();
  emit(couch, { t: 'status', text: on ? 'Muted. Still working.' : 'My voice is back.' });
  buildTray();
}

// ---------- getting to know you: the rules are in curious.ts ----------

const curiousFile = () => join(app.getPath('userData'), 'curious.json');
function saveCuriosity() {
  try {
    writeFileSync(curiousFile(), JSON.stringify(curiosity));
  } catch {
    // disk full or locked: he may ask the same thing again, that is all
  }
}

/** Once a minute: is this a good moment for a small question? Shown in his balloon, never spoken. */
function maybeAsk() {
  if (!settings.curious || !settings.onboarded || question || turn || workflow.waitsForUser() || onboarding.asking() || phase !== 'idle' || (guy !== 'idle' && guy !== 'asleep')) return;
  const q = curious.shouldAsk(curiosity, Date.now(), usedAt, powerMonitor.getSystemIdleTime() * 1000, aboutUser(), hasNews(listSchedules()));
  if (!q) return;
  question = { id: q.id, at: Date.now() };
  curiosity = { ...curiosity, asked: { ...curiosity.asked, [q.id]: Date.now() }, last: Date.now(), ignored: curiosity.ignored + 1 }; // an answer sets it back to 0
  saveCuriosity();
  emit(couch, { t: 'words', text: q.ask, ms: 25_000 });
  emit(results, { t: 'say', id: ++sayId, text: q.ask });
  setTimeout(() => question?.id === q.id && (question = null), curious.OPEN_MS).unref();
}

/** Things about the user that he keeps: the answer to his question, "my name is...", and whether he may ask at all. */
function gotAnswer(text: string): boolean {
  const ask = /^(?:(?:hey|ok|okay|please|stick|couch)[ ,]+)*(?:(stop|quit|don'?t|do not|never) (?:asking|ask)(?: me)?(?: (?:any )?(?:more )?questions?| things| stuff| again| anymore)+|you can ask me (?:questions|things)(?: again)?)[ .!]*$/i.exec(text);
  if (ask) {
    saveAndApply({ curious: !ask[1] });
    question = null;
    say(ask[1] ? 'Okay. No more questions from me.' : "Thanks. One a day at most, and only when it's quiet.");
    return true;
  }
  // A question stands on the PC: words from the watch, or while he waits for a Yes or a choice, are not the answer to it.
  const open = watchOut || workflow.waitsForUser() ? null : question;
  if (open) question = null;
  const named = /^(?:(?:hey|ok|okay|stick|couch)[ ,]+)*(?:my name is|my name's|(?:you can |just |please )*call me)\s/i.test(text) ? curious.nameIn(text) : null;
  if (named) {
    const kept = setAbout('name', named);
    if (open) (curiosity.ignored = 0), saveCuriosity();
    say(`${named}. Got it, I'll remember.${kept ? '' : NOT_SAVED}`);
    return true;
  }
  if (!open || Date.now() - open.at > curious.OPEN_MS) return false;
  const r = curious.readReply(open.id, text);
  if (r.kind === 'request') return false; // he has something to do: that comes first
  if (r.kind === 'private') {
    say("That sounds private, so I won't keep it.");
    return true;
  }
  if (r.kind === 'skip') {
    say('No problem.');
    return true;
  }
  curiosity.ignored = 0;
  saveCuriosity();
  if (open.id === curious.OFFER.id) return void workflow.request('brief me').catch(failed), true;
  setAbout(open.id, r.text);
  say(open.id === 'name' ? `Nice to meet you, ${r.text}.` : pickLine(["Got it. I'll remember.", 'Good to know. Thanks.', 'Thanks for telling me.']));
  return true;
}

// ---------- listening ----------
//
// The page records and decides when you are done (src/ear.ts). The sound arrives here in pieces and goes on to voice.ts, which sends
// back what it understood so far. So your words stand in the balloon while you are still talking.

/** first: "hey stick, open..." was heard, and this answers whether it was for him and what was said. Nothing shows until then. */
function startTurn(first: Turn['first'] = null) {
  dropTurn();
  const t: Turn = (turn = { id: ++turnNo, on: !first, micOn: false, held: [], live: null, first, trail: [] });
  emit(couch, { t: 'listen', on: true, id: t.id });
  if (!first) return setGuy('listening');
  void first.then((wish) => {
    if (turn !== t) return;
    if (wish === null) return dropTurn(); // the TV, or somebody else: nothing happened
    t.on = true;
    hush();
    // The request was already in the first breath: a short moment is enough to see if more comes.
    if (wish) emit(couch, { t: 'listen', on: true, id: t.id, wait: 1500 });
    setGuy('listening');
    showListening(t);
    for (const pcm of t.held.splice(0)) pushSound(t, pcm);
  });
}

const showListening = (t: Turn) => t.on && t.micOn && emit(couch, { t: 'words', text: 'Listening...' });

function pushSound(t: Turn, pcm: Uint8Array) {
  if (!t.on) return void t.held.push(pcm);
  t.live ??= hear((text) => turn === t && emit(couch, { t: 'words', text }));
  t.live.push(pcm);
}

/** Forget the recording: the user typed instead, or it was not for him. */
function dropTurn() {
  const t = turn;
  turn = null;
  if (!t) return;
  t.live?.drop();
  emit(couch, { t: 'listen', on: false });
}

const listensNow = () => turn?.on ?? false;

/** The recording is over. Turn it into words, then go on as if they had been typed. */
async function heard(t: Turn, some: boolean) {
  const wish = t.first ? await t.first : ''; // the check may still be running
  if (turn !== t) return;
  turn = null;
  emit(couch, { t: 'listen', on: false });
  if (wish === null) return;
  if (!some && !t.micOn && !t.first) return say('That was a bit short. Hold until you see Listening, then talk.'), setGuy('idle');
  for (const pcm of t.held.splice(0)) (t.on = true), pushSound(t, pcm);
  if (settings.voice && !settings.muted && getProvider() === 'gemini') void warm(); // the answer comes in a moment
  setGuy('thinking'); // he scratches his head while listening back; no "on it" line before the answer
  let text = '';
  try {
    if (some) text = (await t.live?.end()) ?? '';
  } catch (e) {
    console.error('[couch] stt failed:', e instanceof Error ? e.name : 'unknown');
    if (listensNow()) return; // to the next one already
    if (!wish) {
      say("I can't hear you right now. Please type it for me.");
      showTalk(true);
      return setGuy('idle');
    }
  }
  if (listensNow()) return; // called again in the meantime: the new one counts
  await handleText([wish, text].filter(Boolean).join(' '), true, t.trail);
}

/** Typed in the dialogue. */
function typed(text: string) {
  if (turn) dropTurn(), setGuy('idle');
  void handleText(text);
}

let toldDown = 0;
/** "Hey stick" was heard on this PC. Alone it is like a click on him. With more behind it he listens on while that is being read. */
function called({ audio, alone }: Heard) {
  if (!settings.voice || settings.pauseListening || turn) return;
  // While he talks, his own voice or the TV can sound like his name. That used to cut him off: now the words are checked first.
  if (!audio || (alone && spokenId === sayId)) return onHotkey();
  if (!sttReady()) return;
  startTurn(
    transcribe(audio, 'audio/wav').then(
      (text) => {
        const wish = afterWake(text);
        return wish && isNoise(wish) ? '' : wish;
      },
      (e) => {
        console.error('[couch] stt failed:', e instanceof Error ? e.name : 'unknown');
        // Once in ten minutes: the TV can sound like his name too.
        if (Date.now() - toldDown > 600_000) (toldDown = Date.now()), say("I can't hear you right now. Please type it for me.");
        return null;
      },
    ),
  );
}

let wakeTries = 0;
function setWake() {
  if (!settings.wakeWord || !settings.voice || settings.pauseListening) return stopWake();
  startWake(
    (h) => ((wakeTries = 0), called(h)),
    (why) => {
      stopWake();
      if (why === 'no-english') {
        say('Windows has no English speech pack here, so I cannot hear my name. Click me instead.');
        return saveAndApply({ wakeWord: false });
      }
      if (wakeTries === 2) say("I can't hear my name. Is a microphone plugged in? You can click me too.");
      // The microphone was unplugged, or the helper died: try again, less and less often.
      setTimeout(setWake, Math.min(300_000, 5000 * 2 ** wakeTries++)).unref();
    },
  );
}

// The hotkey, a click on him and the bare wake word all end here. First press starts listening, second press stops.
function onHotkey() {
  hush(); // edge 4: talking gets cut off, we listen
  if (!settings.voice || settings.pauseListening) {
    if (chatOpen && results.isFocused()) return showTalk(false); // pressed again: away with it
    showTalk(true, true);
    return;
  }
  if (turn?.on) return emit(couch, { t: 'listen', on: false }); // the second press: done. The page sends the rest, then "heard"
  if (!sttReady()) {
    say('I need a free Gemini key to hear you. Until then, please type.');
    return showTalk(true, true);
  }
  startTurn();
}

let clicked = 0;
let pressed = false;
/** The hotkey itself. A tap is like a click on him. Held down: he listens until you let go, then answers at once. */
async function onKey() {
  if (pressed) return; // Windows repeats a key that is held down
  const before = turn;
  onHotkey();
  const code = keyCode(settings.hotkey);
  if (!code) return;
  const t = turn !== before ? turn : null; // null: this press ended a turn, or nothing started
  pressed = true;
  const long = await untilUp(() => keyDown(code), () => t && turn === t && emit(couch, { t: 'listen', on: true, id: t.id, hold: true }));
  pressed = false;
  if (long && t && turn === t) emit(couch, { t: 'listen', on: false });
}

function registerHotkey(): boolean {
  globalShortcut.unregisterAll();
  const take = (k: string) => {
    try {
      return globalShortcut.register(k, () => void onKey());
    } catch {
      return false;
    }
  };
  const wanted = settings.hotkey;
  const free = [wanted, ...HOTKEYS.filter((k) => k !== wanted)].find(take);
  if (free && free !== wanted) saveAndApply({ hotkey: free });
  try {
    globalShortcut.register(STOP_KEY, () => void workflow.stop());
  } catch {
    // taken by another app: saying or typing "stop" still works
  }
  if (free !== wanted) say(free ? `Another program uses ${wanted}, so hold ${free} to talk to me.` : `Other programs use all my keys. Click me to talk.`);
  tray?.setToolTip(free ? `Stick (${settings.hotkey}, stop: ${STOP_KEY})` : 'Stick: hotkey taken, change it here');
  return !!free;
}

// ---------- IPC ----------

// The guest list. A message from a page has to look exactly like one of these, otherwise it is thrown away.
// z is Zod: it checks the shape of data while the program runs. TypeScript alone cannot do that, its types are gone by then.
const Cmd = z.discriminatedUnion('c', [
  z.object({ c: z.literal('ready'), osReducedMotion: z.boolean() }),
  z.object({ c: z.literal('hit'), over: z.boolean() }),
  z.object({
    c: z.literal('drag'),
    phase: z.enum(['start', 'move', 'end']),
    x: z.number().finite(),
    y: z.number().finite(),
  }),
  z.object({ c: z.literal('text'), text: z.string().max(4000) }),
  z.object({ c: z.literal('hearing'), id: z.number().int() }),
  z.object({ c: z.literal('sound'), id: z.number().int(), pcm: z.instanceof(Uint8Array).refine((b) => b.byteLength > 0 && b.byteLength % 2 === 0 && b.byteLength <= 1_200_000) }), // 30 seconds and a bit
  z.object({ c: z.literal('heard'), id: z.number().int(), some: z.boolean() }),
  z.object({ c: z.literal('micError') }),
  z.object({ c: z.literal('mic') }),
  z.object({ c: z.literal('cardGone') }),
  z.object({ c: z.literal('closeChat') }),
  z.object({ c: z.literal('toggleTalk') }),
  z.object({ c: z.literal('talkReady') }),
  z.object({ c: z.literal('stop') }),
  z.object({ c: z.literal('hideDevices') }),
  z.object({ c: z.literal('spoken'), id: z.number().int() }),
  z.object({ c: z.literal('confirm'), id: z.string().uuid(), yes: z.boolean() }),
  z.object({ c: z.literal('pick'), index: z.number().int().min(-1).max(9) }),
  z.object({ c: z.literal('cardAction'), key: z.string().regex(/^\d{1,6}:r[1-9]$/), action: z.enum(['open', 'reveal', 'copyPath']) }),
  z.object({ c: z.literal('undo') }),
  z.object({ c: z.literal('menu') }),
  z.object({ c: z.literal('quit') }),
  z.object({ c: z.literal('devicesReady') }),
  z.object({ c: z.literal('obCheck') }),
  z.object({ c: z.literal('obInstall') }),
  z.object({ c: z.literal('obDownload') }),
  z.object({ c: z.literal('obPermissions') }),
  z.object({ c: z.literal('obAddFolder') }),
  z.object({
    c: z.literal('obSave'),
    roots: z.array(z.string().max(500)).max(20),
    voice: z.boolean(),
    simHome: z.boolean(),
    lanDiscovery: z.boolean(),
    sendFileNames: z.boolean(),
    sendFileContents: z.boolean(),
    fullControl: z.boolean(),
  }),
  z.object({ c: z.literal('obAnswer'), text: z.string().max(300) }),
  z.object({ c: z.literal('obKeys'), keys: z.partialRecord(z.enum(onboarding.KEY_NAMES), z.string().regex(/^[\w\-.]{0,200}$/)) }),
  z.object({
    c: z.literal('tiles'),
    rects: z.record(z.string().max(40), z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().finite().min(0), height: z.number().finite().min(0) })),
  }),
]);

// A message from a page. First: which window sent it? Each window may only send its own kind of messages.
function onCmd(e: IpcMainEvent, raw: unknown) {
  const fromCouch = e.sender === couch.webContents;
  const fromResults = e.sender === results.webContents;
  const fromDevices = e.sender === devices.webContents;
  const fromSetup = !!setup && !setup.isDestroyed() && e.sender === setup.webContents;
  if (!fromCouch && !fromResults && !fromDevices && !fromSetup) return;
  const parsed = Cmd.safeParse(raw);
  if (!parsed.success) return console.warn('[couch] dropped invalid IPC payload');
  const cmd = parsed.data;
  if (fromSetup) {
    if (cmd.c === 'obCheck') return void onboarding.checkBrain();
    if (cmd.c === 'obInstall') return void onboarding.installOllama();
    if (cmd.c === 'obDownload') return void onboarding.download();
    if (cmd.c === 'obPermissions') return onboarding.permissions();
    if (cmd.c === 'obAddFolder') return void onboarding.addFolder();
    if (cmd.c === 'obSave') return onboarding.savePermissions(cmd);
    if (cmd.c === 'obAnswer') {
      setup?.minimize(); // it would hide what he shows, and be all he sees on the screen
      return void handleText(cmd.text);
    }
    if (cmd.c === 'tiles') return void (cmd.rects.first && onboarding.showFirst(cmd.rects.first));
    if (cmd.c === 'obKeys') return void onboarding.saveKeys(cmd.keys);
    return;
  }
  if (fromDevices) {
    if (cmd.c === 'devicesReady') return void pushDeviceList();
    if (cmd.c === 'hideDevices') {
      devices.hide();
      return saveAndApply({ devicesPanel: false });
    }
    if (cmd.c === 'tiles') {
      tileRects.clear();
      for (const [id, r] of Object.entries(cmd.rects)) tileRects.set(id, r);
    }
    return;
  }
  if (fromResults) {
    if (cmd.c === 'talkReady') return emit(results, { t: 'talk', open: chatOpen });
    if (cmd.c === 'cardGone') return void (!chatOpen && (results.hide(), emit(couch, { t: 'peek', on: false })));
    if (cmd.c === 'closeChat') return showTalk(false);
    if (cmd.c === 'hit') return results.setIgnoreMouseEvents(!cmd.over);
    if (cmd.c === 'text') return typed(cmd.text);
    if (cmd.c === 'stop') return void workflow.stop();
    if (cmd.c === 'confirm') return workflow.answerConfirm(cmd.id, cmd.yes);
    if (cmd.c === 'pick') return pushPhone({ t: 'picked' }), workflow.answerPick(cmd.index);
    if (cmd.c === 'cardAction') {
      const it = cardItems.get(cmd.key);
      if (it?.kind === 'file') void cardAction(it, cmd.action).then((ok) => !ok && say("I can't find that file anymore. Ask me to search for it again."));
      return;
    }
    if (cmd.c === 'undo') {
      const ctx = { requestId: 'undo', userText: '', signal: new AbortController().signal, prev: null, last: [] };
      void fileTools['file.undo']
        .run({}, ctx)
        .then((o) => say(o.say ?? 'Undone.'))
        .catch((err: Error & { line?: string }) => say(err.line ?? "I couldn't undo that. Please ask me once more."))
        .finally(() => emit(results, { t: 'undo', on: false }));
    }
    return;
  }

  // From the couch window: the menu, Stop and Quit.
  if (cmd.c === 'menu') return buildTray(), void trayMenu?.popup({ window: couch }); // built now: what is scheduled changes
  if (cmd.c === 'quit') return app.quit();
  if (cmd.c === 'stop') return void workflow.stop();

  switch (cmd.c) {
    case 'ready':
      osReducedMotion = cmd.osReducedMotion;
      pushSettings();
      return pushState();
    case 'hit':
      return couch.setIgnoreMouseEvents(!cmd.over);
    case 'drag':
      if (cmd.phase === 'start') {
        drive.dragStart({ x: cmd.x, y: cmd.y });
        emit(couch, { t: 'status', text: line('grabbed', { throws }) });
      }
      else if (cmd.phase === 'move') drive.dragMove({ x: cmd.x, y: cmd.y });
      else {
        const home = drive.dragEnd();
        const same = home?.corner === settings.homeCorner.corner && !home.at && !settings.homeCorner.at && home.displayId === settings.homeCorner.displayId;
        if (home) saveAndApply({ homeCorner: home });
        if (!home) flew();
        else if (!same) emit(couch, { t: 'status', text: line('moved') });
        dockTalk();
      }
      return;
    case 'text':
      return typed(cmd.text);
    case 'toggleTalk':
      return showTalk(!chatOpen, !chatOpen);
    case 'mic':
      if (Date.now() - clicked < 400) return; // a double click is one click
      clicked = Date.now();
      return onHotkey(); // same as the hotkey: press to talk, press again (or go quiet) to stop
    case 'hearing':
      if (turn?.id === cmd.id) (turn.micOn = true), showListening(turn);
      return;
    case 'sound':
      if (turn?.id === cmd.id) pushSound(turn, cmd.pcm);
      return;
    case 'heard':
      if (turn?.id === cmd.id) void heard(turn, cmd.some).catch(failed);
      return;
    case 'micError':
      if (turn?.first) return void heard(turn, false).catch(failed); // "hey stick, ..." was heard before: do that
      dropTurn();
      say("I can't find a microphone. Plug one in, or type to me.");
      showTalk(true);
      return setGuy('idle');
    case 'spoken':
      saidUpTo(cmd.id);
      if (cmd.id === sayId && guy === 'talking') setGuy('idle');
      return;
  }
}

// ---------- settings + tray ----------

function pushSettings() {
  emit(couch, { t: 'settings', reducedMotion: settings.reducedMotion || osReducedMotion, voice: settings.voice, muted: settings.muted || onPhone });
}

// Partial<Settings> means: any part of the settings, not all of them. { ...old, ...new } = copy the old, write the new over it.
function saveAndApply(patch: Partial<Settings>) {
  settings = { ...settings, ...patch };
  saveSettings(settings);
  if (turn && (!settings.voice || settings.pauseListening)) dropTurn(), setGuy('idle'); // from now on no sound leaves the PC
  pushSettings();
  buildTray();
  setHints({ speaks: settings.speaks });
  setWake();
}

// His icon near the clock, drawn as text. Each # is one dark pixel.
const MAN = [
  '................',
  '......####......',
  '.....#....#.....',
  '.....#....#.....',
  '.....#....#.....',
  '......####......',
  '.......##.......',
  '...##########...',
  '.......##.......',
  '.......##.......',
  '.......##.......',
  '......#..#......',
  '.....#....#.....',
  '....#......#....',
  '....#......#....',
  '................',
];

function trayIcon() {
  // 16x16 BGRA stickman drawn in code: no image assets. White edge, so he shows on light and dark taskbars.
  const buf = Buffer.alloc(16 * 16 * 4);
  const px = (x: number, y: number, [r, g, b]: number[]) => {
    const i = (y * 16 + x) * 4;
    buf[i] = b;
    buf[i + 1] = g;
    buf[i + 2] = r;
    buf[i + 3] = 255;
  };
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      const on = (cx: number, cy: number) => MAN[cy]?.[cx] === '#';
      if (on(x, y)) px(x, y, [29, 27, 25]);
      else if ([-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => on(x + dx, y + dy)))) px(x, y, [255, 250, 240]);
    }
  const img = nativeImage.createFromBitmap(buf, { width: 16, height: 16 });
  return nativeImage.createFromBuffer(img.toPNG());
}

async function checkBrain(announce: boolean) {
  const s = await brainStatus();
  if (s.ok) return void (announce && say(settings.brain === 'ollama' ? 'My local AI is ready.' : 'My AI is ready.'));
  const lines = {
    'not-installed': 'I need a free AI key to answer. Right-click me, then AI keys and setup.',
    'not-running': 'My local AI is off. Start Ollama, then right-click me, More settings, Brain, Check brain.',
    'model-missing': `My local AI is not downloaded yet (${s.size}). Right-click me, More settings, Brain, Download.`,
    'no-key': 'I need a free AI key to answer. Right-click me, then AI keys and setup.',
  };
  say(lines[s.problem]);
}

/** The pull only starts after an explicit yes on a dialog that shows the size. */
async function downloadBrain() {
  const tag = ollamaTag();
  const size = TAG_SIZES[tag] ?? 'several GB';
  const { response } = await dialog.showMessageBox({
    type: 'question',
    buttons: ['Download', 'Not now'],
    defaultId: 1,
    cancelId: 1,
    title: 'Stick brain',
    message: `Download ${tag} (${size}) through Ollama?`,
    detail: 'It runs on this computer. Big download, one time.',
  });
  if (response !== 0) return;
  let shown = -5;
  try {
    await pullModel((f) => {
      const pct = Math.floor(f * 100);
      if (pct >= shown + 5) emit(couch, { t: 'say', id: ++sayId, text: `Downloading my AI... ${(shown = pct)}%` });
    });
    say('My AI is here. Ask me anything.');
  } catch {
    say('The download stopped. Check your internet and free disk space, then try again.');
  }
}

function chaosMenu() {
  return listDevices()
    .filter((d) => d.adapter === 'sim')
    .map((d) => {
      const c = getChaos(d.id);
      const flip = (k: 'offline' | 'slow' | 'failNext') => () => {
        c[k] = !c[k];
        if (k === 'offline') pushDevice(d.id, c.offline ? {} : simState(d.id), !c.offline);
        buildTray();
      };
      return {
        label: d.name,
        submenu: [
          { label: 'Offline', type: 'checkbox' as const, checked: c.offline, click: flip('offline') },
          { label: 'Slow response', type: 'checkbox' as const, checked: c.slow, click: flip('slow') },
          { label: 'Fail next command', type: 'checkbox' as const, checked: c.failNext, click: flip('failNext') },
        ],
      };
    });
}

/** Turning it on is spelled out once. Turning it off is instant. */
async function setFullControl(on: boolean) {
  if (on) {
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['Turn on', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Full control',
      message: 'Let Stick act on this PC without asking first?',
      detail:
        'He will run commands, move files to the Recycle Bin, send messages, install and click on his own.\n\nHe reads web pages and messages while he works. A malicious one could try to trick him, and with this on there is no question in between.\n\nHe still asks before permanent deletes, commands that use the internet, signing in, unfamiliar websites, unlocking doors and spending money. He never uses administrator rights, and passwords are yours to type. Requests from the watch always ask.',
    });
    if (response !== 0) on = false;
  }
  saveAndApply({ fullControl: on });
}

function setBrain(brain: Settings['brain']) {
  saveAndApply({ brain });
  setProvider(brain);
  void checkBrain(true);
}

let trayMenu: Menu | null = null; // also shown on a right-click on the guy

// The menu you get with a right-click on the icon near the clock, or on him. Each entry: a label, and what happens on click.
function buildTray() {
  tray ??= new Tray(trayIcon());
  const found = workflow.lastItems().filter((i) => i.kind === 'found');
  const schedules = listSchedules();
  const devs = listDevices();
  const menu: MenuItemConstructorOptions[] = [
    { label: `Stop what he is doing (${STOP_KEY})`, click: () => void workflow.stop() },
    { label: 'Show chat', type: 'checkbox', checked: chatOpen, click: (i) => showTalk(i.checked, i.checked) },
    {
      label: 'Scheduled items',
      submenu: schedules.length
        ? schedules.map((x) => ({ label: `Cancel: ${x.label}`.slice(0, 80), click: () => (cancelSchedule(x.id), say('Cancelled.'), buildTray()) }))
        : [{ label: 'Nothing scheduled', enabled: false }],
    },
    { label: 'What I learned', click: () => showCard('What I learned', [Object.entries(aboutUser()).map(([k, v]) => `- ${k}: ${v}`).join('\n').replace(/^(?=.)/, 'About you\n'), learnedSummary()].filter(Boolean).join('\n\n')) },
    { label: 'Connect my phone...', click: () => void connectPhone() },
    { type: 'separator' },
    ...(update ? [{ label: `Update to ${update}`, click: () => void doUpdate() }] : []),
    { label: 'AI keys and setup...', click: () => onboarding.startOnboarding() },
    { label: 'Full control (act without asking)', type: 'checkbox', checked: settings.fullControl, click: (i) => void setFullControl(i.checked) },
    { label: 'Mute his voice', type: 'checkbox', checked: settings.muted, click: (i) => setMuted(i.checked) },
    {
      label: 'More settings',
      submenu: [
        { label: 'Use voice', type: 'checkbox', checked: settings.voice, click: (i) => saveAndApply({ voice: i.checked }) },
        {
          label: 'I speak',
          submenu: ([['auto', 'Hindi and English mixed, or let him find out'], ['en', 'English'], ['hi', 'Hindi']] as const).map(([id, label]) => ({ label, type: 'radio' as const, checked: settings.speaks === id, click: () => saveAndApply({ speaks: id }) })),
        },
        { label: 'Listen for "hey stick"', type: 'checkbox', checked: settings.wakeWord, enabled: settings.voice, click: (i) => saveAndApply({ wakeWord: i.checked }) },
        { label: 'Pause listening', type: 'checkbox', checked: settings.pauseListening, click: (i) => saveAndApply({ pauseListening: i.checked }) },
        { label: 'He may ask me things', type: 'checkbox', checked: settings.curious, click: (i) => saveAndApply({ curious: i.checked }) },
        {
          label: 'Change hotkey',
          submenu: HOTKEYS.map((k) => ({
            label: k,
            type: 'radio' as const,
            checked: settings.hotkey === k,
            click: () => {
              saveAndApply({ hotkey: k });
              registerHotkey();
            },
          })),
        },
        {
          label: 'Allowed folders',
          submenu: [
            ...settings.roots.map((r) => ({
              label: r,
              type: 'checkbox' as const,
              checked: true,
              click: () => {
                saveAndApply({ roots: settings.roots.filter((x) => x !== r) });
                startFiles();
              },
            })),
            { type: 'separator' },
            { label: 'Add folder...', click: () => void addFolder() },
          ],
        },
        { label: 'Speak file names', type: 'checkbox', checked: settings.speakFileNames, click: (i) => saveAndApply({ speakFileNames: i.checked }) },
        { label: 'Names I should get right...', click: () => spawn('notepad.exe', [peopleFile()], { detached: true, stdio: 'ignore' }).on('error', () => undefined).unref() },
        {
          label: settings.brain === 'ollama' ? 'Brain: Local Ollama' : 'Brain: Cloud Gemini API',
          submenu: [
            { label: 'Local (Ollama)', type: 'radio', checked: settings.brain === 'ollama', click: () => setBrain('ollama') },
            { label: 'Cloud (Gemini API)', type: 'radio', checked: settings.brain === 'gemini', click: () => setBrain('gemini') },
            { type: 'separator' },
            { label: 'Check brain', click: () => void checkBrain(true) },
            { label: `Download ${ollamaTag()} (${TAG_SIZES[ollamaTag()] ?? 'several GB'})`, enabled: settings.brain === 'ollama', click: () => void downloadBrain() },
          ],
        },
        {
          label: 'Devices',
          submenu: [
            {
              label: 'Devices panel',
              type: 'checkbox',
              checked: settings.devicesPanel,
              click: (i) => {
                saveAndApply({ devicesPanel: i.checked });
                if (i.checked) {
                  devices.showInactive();
                  void pushDeviceList();
                } else devices.hide();
              },
            },
            { label: 'Look for devices on my network', enabled: settings.lanDiscovery, click: () => runSteps('look for devices', [{ tool: 'device.discover', args: {} }]) },
            {
              label: 'Add a found device',
              enabled: found.length > 0,
              submenu: found.map((f) => ({ label: `${f.title} (${f.detail})`, click: () => runSteps('add device', [{ tool: 'device.add', args: { ref: f.id, name: f.title.slice(0, 40) } }]) })),
            },
            {
              label: 'Remove a device',
              enabled: devs.length > 0,
              submenu: devs.map((d) => ({ label: d.name, click: () => runSteps('remove device', [{ tool: 'device.remove', args: { device: d.name } }]) })),
            },
            {
              label: 'Sim home',
              type: 'checkbox',
              checked: settings.simHome,
              click: (i) => {
                saveAndApply({ simHome: i.checked });
                setSimVisible(i.checked);
                void pushDeviceList();
              },
            },
            ...(app.isPackaged ? [] : [{ label: 'Sim chaos', submenu: chaosMenu() }]), // for builders: lamps that fail on purpose
          ],
        },
        {
          label: 'Shortcuts',
          submenu: settings.shortcuts.length
            ? settings.shortcuts.map((st) => ({ label: `${st.tool} ${Object.values(st.args).join(' ')}`.slice(0, 60), click: () => runSteps(st.tool, [st as Step]) }))
            : [{ label: 'None yet', enabled: false }],
        },
        { label: 'Dim screen', click: () => dim(60) },
        { label: 'Undim screen', click: () => dim(0) },
        { label: 'Let him walk around', type: 'checkbox', checked: settings.roam, click: (i) => saveAndApply({ roam: i.checked }) },
        { label: 'Reduced motion', type: 'checkbox', checked: settings.reducedMotion, click: (i) => saveAndApply({ reducedMotion: i.checked }) },
        // Only the installed app: from the source code Windows would start a bare Electron.
        ...(app.isPackaged ? [{ label: 'Start with Windows', type: 'checkbox' as const, checked: app.getLoginItemSettings().openAtLogin, click: (i: Electron.MenuItem) => app.setLoginItemSettings({ openAtLogin: i.checked }) }] : []),
        { label: 'Where is he?', click: () => summon() },
        {
          label: 'Move him to bottom-right',
          click: () => {
            saveAndApply({ homeCorner: { corner: 'br' } });
            drive.parkHome();
            dockTalk();
            summon();
          },
        },
        { label: 'Connect a watch...', click: () => void connectWatch() },
        ...(watchToken() ? [{ label: 'Disconnect phone and watch', click: () => (disconnectAll(), say('Phone and watch are disconnected.')) }] : []),
      ],
    },
    { type: 'separator' },
    { label: 'What leaves this machine', click: showPrivacy },
    { label: 'Report a problem...', click: reportProblem },
    { label: 'Forget me', click: () => void doForgetMe() },
    { label: 'About', click: about },
    { label: 'Quit', click: () => app.quit() },
  ];
  trayMenu = Menu.buildFromTemplate(menu);
  tray.setContextMenu(trayMenu);
  // Rebuild so "Add a found device" and "Scheduled items" stay current.
  tray.removeAllListeners('right-click');
  tray.removeAllListeners('click');
  tray.on('click', () => summon());
  tray.on('right-click', () => buildTray());
}

// ---------- security ----------

function lockDown() {
  // Mic only for our own pages, audio only, and only while "Use voice" is on. Everything else: no.
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
    const audioOnly =
      permission === 'media' &&
      'mediaTypes' in details &&
      (details.mediaTypes ?? []).length > 0 &&
      (details.mediaTypes ?? []).every((t) => t === 'audio');
    cb(audioOnly && settings.voice && wc === couch.webContents && isAppUrl(details.requestingUrl));
  });
  session.defaultSession.setPermissionCheckHandler(
    (wc, permission, origin) => permission === 'media' && settings.voice && wc === couch?.webContents && origin === appOrigin(),
  );
  app.on('web-contents-created', (_e, wc) => {
    if (wc.session !== session.defaultSession) return; // his own browser has to follow links and redirects. Its rules are in tools/browser.ts
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('will-redirect', (e) => e.preventDefault());
    wc.on('will-attach-webview', (e) => e.preventDefault());
    // Only the "get a key" links in setup open, and only in the user's own browser.
    wc.setWindowOpenHandler(({ url }) => {
      if (KEY_PAGES.some((k) => url.startsWith(k))) void shell.openExternal(url);
      return { action: 'deny' };
    });
  });
}

const KEY_PAGES = ['https://aistudio.google.com/apikey', 'https://console.groq.com/keys', 'https://openrouter.ai/settings/keys', 'https://elevenlabs.io/app/settings/api-keys', 'https://serpapi.com/manage-api-key', 'https://www.browserbase.com/settings'];

// ---------- watch remote (docs/WATCH.md) ----------

const watchToken = () => {
  const t = process.env.COUCH_WATCH_TOKEN ?? '';
  return settings.watch && t.length >= 16 ? t : '';
};

let watchStart = 0; // two starts at once: only the last one counts
function stopWatchRemote() {
  watchStart++;
  for (const s of watchServers.splice(0)) s.closeAllConnections(), s.close();
}

async function startWatchRemote() {
  if ((process.env.COUCH_PHONE_TOKEN ?? '').length < 16) onboarding.putEnv({ COUCH_PHONE_TOKEN: randomBytes(24).toString('hex') });
  stopWatchRemote();
  const mine = watchStart;
  const run = (text: string) => forWatch(() => (isQuit(text) ? say("I can only be closed on the PC. Right-click me there, then Quit.") : handleText(text))); // it could not reopen him
  const html = readFileSync(join(app.getAppPath(), 'electron', 'watch.html'), 'utf8');
  const tls = await watchCert(app.getPath('userData'));
  if (mine !== watchStart || !watchToken()) return; // switched off or started again meanwhile
  watchServers = startWatch(
    {
      token: watchToken(),
      html,
      busy: workflow.busy,
      showPin: (pin) => {
        summon();
        say(`Watch code: ${pin.split('').join(' ')}. Type it on the watch.`);
      },
      run,
      // Same rule as the couch mic: voice off means no audio leaves the machine.
      hear: async (bytes, mime) => {
        if (!settings.voice || !sttReady()) return { reply: ['Voice is off on the PC. Use the keyboard.'] };
        let text: string;
        try {
          text = (await transcribe(bytes, mime)).trim().slice(0, 300);
        } catch (e) {
          console.error('[couch] watch stt failed:', e instanceof Error ? e.name : 'unknown');
          return { reply: ["Couldn't hear that. Try again."] };
        }
        return { heard: text, ...(await run(text)) };
      },
      confirm: (id, yes) => forWatch(() => workflow.answerConfirm(id, yes)),
      phone: {
        token: process.env.COUCH_PHONE_TOKEN!,
        html: readFileSync(join(app.getAppPath(), 'electron', 'phone.html'), 'utf8'),
        run: (text) => fromPhone(() => run(text)),
        answer: (id, yes) => fromPhone(() => forWatch(() => workflow.answerConfirm(id, yes))),
        pick: (index) => pushPhone({ t: 'picked' }) ?? fromPhone(() => forWatch(() => workflow.answerPick(index))),
        stop: () => void workflow.stop(),
        words: async (bytes, mime) => (settings.voice && sttReady() ? (await transcribe(bytes, mime)).trim() : ''),
        screen: phoneShot,
        touch: phoneTouch,
        paired: () => {
          phoneWin?.close();
          say('Your phone is connected.');
        },
      },
    },
    tls,
  );
}

function fromPhone(work: () => Promise<unknown>) {
  onPhone = true;
  pushSettings();
  void work().catch(failed);
}

/** Old phones and watches are out for good: the next one gets a new secret. */
function disconnectAll() {
  onboarding.putEnv({ COUCH_WATCH_TOKEN: randomBytes(24).toString('hex'), COUCH_PHONE_TOKEN: randomBytes(24).toString('hex') });
  saveAndApply({ watch: false });
  stopWatchRemote();
  forgetPhones();
  phoneWin?.close();
}

/** A window with a square code. The phone's camera opens the page, and it is connected: nothing to type. */
async function connectPhone() {
  if (!(await remoteOn())) return;
  const ip = lanAddress();
  if (!ip) return say('This PC is not on a Wi-Fi or home network. Connect it first, then try again.');
  if (!watchServers[1]?.listening) return say("The phone page didn't start. Please quit me, start me again, and retry.");
  const url = (host: string) => `https://${host}:8788/phone#k=${key}`;
  const key = newQrKey();
  const away = tunnel();
  phoneWin?.close();
  const w = (phoneWin = new BrowserWindow({ width: 420, height: Math.min(690, screen.getPrimaryDisplay().workArea.height - 40), useContentSize: true, resizable: false, maximizable: false, fullscreenable: false, autoHideMenuBar: true, title: 'Connect my phone', icon: trayIcon(), show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } }));
  w.once('ready-to-show', () => w.show());
  w.on('closed', () => phoneWin === w && (phoneWin = null));
  const page = `<!doctype html><meta charset="utf-8"><title>Connect my phone</title><style>body{margin:0;padding:22px 28px;font:15px/1.45 "Segoe UI",sans-serif;color:#1d1b19;background:#fff}h1{font-size:22px;margin:0 0 4px}svg{display:block;width:270px;margin:6px auto;}ol{margin:0;padding-left:20px}li{margin:5px 0}p{margin:10px 0 0;color:#5f6570;font-size:13px}</style>
<h1>Connect my phone</h1>${qrSvg(url(ip))}<ol><li>Phone on the same Wi-Fi as this PC. Your own Wi-Fi, never a public one.</li><li>Point the phone's camera at the code and open the link.</li><li>The phone warns once, because the page comes from your own PC and not from a company. Tap <b>Advanced</b> (iPhone: <b>Show Details</b>), then go on to the page.</li></ol>
<p>If Windows asks about the network, choose Allow. The PC must be on and awake. The code works for one phone, for 10 minutes.</p><p>${away ? `Away from home, through your Tailscale: https://${away}:8788/phone` : 'Away from home: put the free app Tailscale on both, then open this window again.'}</p>`;
  void w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
}

/** Opens the little web server for phone and watch. It makes the secret by itself, so nobody has to edit a file. */
async function remoteOn(): Promise<boolean> {
  if ((process.env.COUCH_WATCH_TOKEN ?? '').length < 16) onboarding.putEnv({ COUCH_WATCH_TOKEN: randomBytes(24).toString('hex') });
  saveAndApply({ watch: true });
  if (!watchServers[0]?.listening) {
    await startWatchRemote();
    if (!watchServers[0]) return false; // a second click is on it
    const ok = watchServers[0].listening || (await once(watchServers[0], 'listening').then(() => true, () => false));
    if (!ok) return stopWatchRemote(), say('Another program is in my way (port 8787). Close it, then try again.'), false;
  }
  return true;
}

async function connectWatch() {
  if (!(await remoteOn())) return;
  const ip = lanAddress();
  showCard('Connect a watch', ip
    ? `1. Put the watch on the same Wi-Fi as this PC.\n2. If Windows asks about the network, choose Allow.\n3. On the watch, open Samsung Internet and go to\n\nhttp://${ip}:8787\n\n4. Type the 4-digit code that I show here.\n5. Tap the text box, tap the keyboard's mic, and talk.`
    : 'This PC is not on a Wi-Fi or home network. Connect it first, then try again.');
}

// ---------- demo run (for recording): COUCH_DEMO=<file>, one request per line, "#wait N" pauses N seconds ----------

const demoT0 = Date.now();
const demoLog = (rec: object) => process.env.COUCH_DEMO && appendFileSync(`${process.env.COUCH_DEMO}.log.jsonl`, JSON.stringify({ t: Date.now() - demoT0, ...rec }) + '\n');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runDemo(file: string) {
  powerSaveBlocker.start('prevent-display-sleep'); // an idle laptop locks mid-recording otherwise
  for (const text of readFileSync(file, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
    if (text.startsWith('#wait ')) {
      await sleep(Number(text.slice(6)) * 1000);
      continue;
    }
    demoLog({ ask: text });
    await handleText(text);
    demoLog({ done: text });
    await sleep(5000); // let him finish talking
  }
}

// ---------- boot ----------

// One Stick at a time: a second launch just brings the first one forward.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.setAppUserModelId('tech.couch.app'); // taskbar says Stick, not Electron
app.on('second-instance', () => couch && summon());

function status(text: string) {
  for (const w of [couch, results]) emit(w, { t: 'status', text });
}

// ===== THE APP STARTS HERE =====
// Order matters: load the settings, then what he remembers, then the windows, then the tray and the hotkey.
app.whenReady().then(() => {
  settings = loadSettings();
  const userData = app.getPath('userData');
  void initMemory(userData).then((note) => note && say(note)); // edges 46-47: one line, then carry on
  initLearn(userData);
  initPeople(userData);
  try {
    curiosity = curious.readState(JSON.parse(readFileSync(curiousFile(), 'utf8')));
  } catch {
    // first time
  }
  setProvider(settings.brain); // only the user's choice; failures never switch it
  setRateLimitHook((s) => rt.progress(`Short pause, the free AI needs ${s} seconds. Then I go on.`));
  const registryNote = initRegistry(userData);
  setSimVisible(settings.simHome);
  initSim(userData, (id, s) => devices && pushDevice(id, s));
  onDeviceState((id, s) => pushDevice(id, s));
  // rt is a small box of helpers for the tools. They get what they need from it, so they do not have to know this file.
  Object.assign(rt, {
    userData,
    settings: () => settings,
    keep: (title: string, body: string) => showCard(title, body, true),
    say: (t: string) => {
      say(settings.speakFileNames ? t : workflow.hideFileNames(t, workflow.lastItems()));
      return new Promise<boolean>((r) => hearers.set(sayId, r));
    },
    hush: (all?: boolean) => {
      const on = hush(all);
      if (guy === 'thinking') setGuy('idle'); // he has his answer, now he talks
      return on;
    },
    progress: status,
    status, // shown, never spoken: only results are
    prop: (prop: Prop | null) => emit(couch, { t: 'prop', prop }),
    full: () => settings.fullControl && !watchOut,
    watch: () => !!watchOut,
    redock: dockTalk,
    working: (on: boolean) => {
      agentBusy = on;
      emit(results, { t: 'working', on });
      pushState();
    },
    hideFromShots: (on: boolean) => {
      for (const w of [couch, results]) w.setContentProtection(on);
    },
    ask: workflow.ask,
    raise: () => couch.moveTop(),
    runScheduled: workflow.runScheduled,
  });
  onboarding.initOnboarding({ win: setupWindow, settings: () => settings, save: saveAndApply, say: (t) => say(t), done: startFiles });
  lockDown();
  ipcMain.on('cmd', onCmd);
  createCouch();
  createTalk();
  createDevices();
  workflow.initWorkflow({
    say: (t) => say(t),
    progress: (t) => rt.progress(t),
    thinking: () => setGuy('thinking'),
    idle: () => void ((guy === 'thinking' || guy === 'delivering') && setGuy('idle')),
    sulk,
    cards: (items, picking, show) => {
      setNo++;
      for (const it of items) cardItems.set(`${setNo}:${it.id}`, it);
      while (cardItems.size > 200) cardItems.delete(cardItems.keys().next().value!);
      if (show) peek();
      const cards: CardItem[] = items.map(({ id, kind, title, detail, snippet, cloud, data }) => ({
        id,
        key: `${setNo}:${id}`,
        kind,
        title,
        detail,
        snippet,
        cloud,
        // Video thumbnails come straight from YouTube's image host, built from the id (never a URL from a result).
        thumb: (kind === 'video' || kind === 'song') && /^[\w-]{11}$/.test(String(data.videoId)) ? `https://i.ytimg.com/vi/${String(data.videoId)}/mqdefault.jpg` : undefined,
      }));
      emit(results, { t: 'cards', items: cards, picking });
    },
    card: (title, body, show) => {
      if (show) showCard(title, body);
      else emit(results, { t: 'card', title, body }); // kept in the chat, nothing pops up
      if (title === 'Copied' || title === 'Moved' || title === 'Sorted') {
        emit(results, { t: 'undo', on: true });
        if (undoTimer) clearTimeout(undoTimer);
        undoTimer = setTimeout(() => emit(results, { t: 'undo', on: false }), 10 * 60_000);
      }
    },
    confirm: (id, info) => {
      emit(couch, { t: 'chips', list: [] });
      if (watchOut) watchAsked(), (watchOut.confirm = { id, summary: info.source === '-' ? info.action : `${info.action}: ${info.source}` });
      peek(); // it does not take the keyboard: the user may be typing somewhere
      emit(results, { t: 'confirm', id, ...info });
    },
    closeConfirm: () => emit(results, { t: 'closeConfirm' }),
    chips: (tool) => {
      if (watchOut || onPhone || chatOpen) return; // nobody sees his balloon
      if (tool === 'folder.sort') emit(couch, { t: 'chips', list: ['Undo the sort'] });
    },
    rated: (ok) => {
      if (ok) emit(couch, { t: 'nod' });
    },
    offerShortcut: (step) => {
      if (settings.shortcuts.some((x) => x.tool === step.tool)) return;
      saveAndApply({ shortcuts: [...settings.shortcuts, step].slice(-5) });
      say('You do that often, so I made a shortcut. Right-click me, More settings, Shortcuts.');
    },
    showTarget: (t) => {
      if (t.kind === 'devicePanelTile' && !devices.isVisible()) {
        devices.showInactive();
        void pushDeviceList();
      }
    },
  });
  workflow.loadTurns();
  drive.initDrive(couch, {
    windowRect: (kind, id) => {
      if (kind === 'playerWindow') return playerBounds();
      if (kind === 'devicePanelTile') {
        if (!devices.isVisible()) return null;
        const c = devices.getContentBounds();
        const r = id ? tileRects.get(id) : undefined;
        return r ? ({ x: Math.round(c.x + r.x), y: Math.round(c.y + r.y), width: Math.round(r.width), height: Math.round(r.height) } satisfies Rectangle) : devices.getBounds();
      }
      return null; // his dialogue is where he lives: nothing to walk to
    },

    home: () => settings.homeCorner,
    reducedMotion: () => settings.reducedMotion || osReducedMotion,
    roam: () => settings.roam,
    onPhase: (p) => {
      phase = p;
      if (p === 'idle' && (guy === 'delivering' || guy === 'thinking')) guy = 'idle';
      pushState();
    },
    onPoint: (at) => emit(couch, { t: 'point', at }),
    onMotion: (m) => emit(couch, { t: 'motion', ...m }),
    say: (t) => say(t),
  });
  drive.parkHome();
  // Where is the mouse? Looked up 15 times a second. Electron's own way (forward: true) puts a hook on every mouse move of
  // the whole PC, so the mouse of the user stutters whenever this process is busy.
  setInterval(() => {
    const at = screen.getCursorScreenPoint();
    let his = false;
    for (const w of [couch, results]) {
      if (w.isDestroyed() || !w.isVisible()) continue;
      const b = w.getBounds();
      const inside = at.x >= b.x && at.y >= b.y && at.x < b.x + b.width && at.y < b.y + b.height;
      if (inside) emit(w, { t: 'mouse', x: at.x - b.x, y: at.y - b.y });
      else if (mouseIn.has(w)) emit(w, { t: 'mouse', x: -1, y: -1 });
      if (inside) his = true, mouseIn.add(w);
      else mouseIn.delete(w);
    }
    if (turn) turn.trail.push(his ? null : at), turn.trail.length > 450 && turn.trail.shift(); // 30 seconds
  }, 66).unref();
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed'] as const) screen.on(ev as 'display-added', dockTalk);
  buildTray();
  setGuy('idle');
  // What he says before his page has loaded would be lost.
  const loaded = (w: BrowserWindow) => new Promise<void>((r) => (w.webContents.isLoading() ? w.webContents.once('did-finish-load', () => r()) : r()));
  void Promise.all([loaded(couch), loaded(results)]).then(() => {
    if (!settings.onboarded) summon("Hi, I'm Stick, your helper. Setup takes two minutes, I'll guide you."); // later he starts without a word
    registerHotkey();
    if (registryNote) say(registryNote);
    if (settings.onboarded) void checkBrain(false); // setup shows both by itself
    startSchedules(); // late reminders too
    setWake();
  });
  setInterval(maybeAsk, 60_000).unref();
  if (app.isPackaged) {
    const look = () => void newer(app.getVersion()).then((v) => v && v !== update && ((update = v), buildTray(), status(`Version ${v} is there. Right-click me to update.`)), () => undefined);
    setTimeout(look, 60_000).unref();
    setInterval(look, 24 * 3_600_000).unref();
  }
  // A film, a game, slides: he is gone until it is over, or until he is called.
  setInterval(() => {
    const calm = () => (guy === 'idle' || guy === 'asleep') && phase === 'idle' && !agentBusy && !turn && !results.isVisible();
    if (!calm()) return;
    void runPs('[CouchWin32]::Bare([CouchWin32]::GetForegroundWindow())', 3000).then((s) => {
      const [x, y, width, height] = s.trim().split(' ').map(Number);
      const his = screen.getDisplayMatching(couch.getBounds()).bounds;
      const r = height ? screen.screenToDipRect(null, { x, y, width, height }) : null;
      if (!r || Math.abs(r.x - his.x) + Math.abs(r.y - his.y) + Math.abs(r.width - his.width) + Math.abs(r.height - his.height) > 4) comeBack();
      else if (calm() && !gone) (gone = true), couch.hide();
    }, () => undefined);
  }, 4000).unref();
  // Well-known names help the speech service to write "WhatsApp" and not "what's up". What is installed or open here is not sent.
  setHints({ speaks: settings.speaks, apps: Object.values(SITES).map((x) => x.tabs[0]) });
  if (settings.onboarded) startFiles(); // folders were picked already, even if the questions were skipped
  else onboarding.startOnboarding(); // the index waits for the folder consent
  setTimeout(() => void warmUp(), 1500);
  void cleanupSessions();
  if (process.env.COUCH_DEMO) void runDemo(process.env.COUCH_DEMO);
  // Real devices have no push channel here: refresh the panel every 15 s while it is visible.
  setInterval(() => !devices.isDestroyed() && devices.isVisible() && listDevices().some((d) => d.adapter !== 'sim') && void pushDeviceList(), 15_000).unref();
  if (watchToken()) void startWatchRemote();
});

app.on('before-quit', () => {
  quitting = true;
  stopWake();
  drive.cancelAll();
  void closeMemory();
  void flushTrace();
});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
