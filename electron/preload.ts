// The only door between the pages (what you see) and the main process (what can touch your PC).
// Nothing runs here. It is a list of every message there is. If it is not on one of these two lists, it cannot happen.
//
//   CouchEvent    main -> page     "say this", "you are walking now"
//   CouchCommand  page -> main     "I was clicked", "here is a recording"
//
// The | sign means "or". So GuyState is the word 'idle' OR 'listening' OR 'thinking', and no other word.

import { contextBridge, ipcRenderer } from 'electron';

export type GuyState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'talking'
  | 'delivering'
  | 'asleep'
  | 'sulking'
  | 'departing'
  | 'driving'
  | 'arriving'
  | 'working'
  | 'returning'
  | 'parking'
  | 'held'
  | 'falling'
  | 'crawling';

/** What he holds or wears while he is on a job. blind: his hands over his eyes. */
export type Prop = 'magnifier' | 'teacher' | 'builder' | 'clock' | 'broom' | 'letter' | 'headphones' | 'wrench' | 'medic' | 'blind';

/** A result card as the renderer sees it: labels only, never paths or URLs. */
export type CardItem = { id: string; key: string; kind: string; title: string; detail: string; snippet?: string; cloud?: boolean; thumb?: string };
export type DeviceView = { id: string; name: string; room?: string; kind: string; adapter: string; state: Record<string, boolean | number | string>; online: boolean };
export type Rect = { x: number; y: number; width: number; height: number };

/** Main to renderer. */
export type CouchEvent =
  | { t: 'state'; state: GuyState }
  | { t: 'motion'; vel: number; accel: number; facing: 1 | -1 }
  /** Where to point, in window coordinates. Null: arm down. */
  | { t: 'point'; at: { x: number; y: number } | null }
  | { t: 'prop'; prop: Prop | null }
  /** What he is doing right now: shown at once, never spoken or queued. */
  | { t: 'status'; text: string }
  | { t: 'say'; id: number; text: string; card?: boolean }
  /** null: the voice service has nothing, so Windows' own voice reads the line. */
  | { t: 'audio'; id: number; bytes: Uint8Array | null }
  /** A piece of a line that is still being said: 16 bits, 24000 a second. null: that was all of it. */
  | { t: 'piece'; id: number; pcm: Uint8Array | null }
  | { t: 'stopAudio' }
  /** wait: how many ms he waits for a first word, if not the usual time. The same id again only changes that. */
  /** hold: the hotkey is held down. He listens until it is let go, however long you are silent. */
  | { t: 'listen'; on: true; id: number; wait?: number; hold?: boolean }
  | { t: 'listen'; on: false }
  /** In his balloon at once, never spoken: what he understood so far, or a small question of his. ms = how long it stays. */
  | { t: 'words'; text: string; ms?: number }
  /** Up to two small buttons under his last line. Empty: away with them. */
  | { t: 'chips'; list: string[] }
  | { t: 'nod' }
  | { t: 'you'; text: string }
  | { t: 'working'; on: boolean }
  | { t: 'dock'; side: 'left' | 'right'; tail: boolean }
  /** The chat is open. Closed: his lines show in the small balloon over his head. */
  | { t: 'talk'; open: boolean }
  | { t: 'openInput' }
  /** The chat is closed, but a card of it shows next to him. */
  | { t: 'peek'; on: boolean }
  /** Where the mouse is inside this window; -1 = it left. */
  | { t: 'mouse'; x: number; y: number }
  | { t: 'settings'; reducedMotion: boolean; voice: boolean; muted: boolean }
  /** stay: until it is closed. */
  | { t: 'card'; title: string; body: string; stay?: boolean }
  | { t: 'confirm'; id: string; action: string; source: string; dest: string; size: string; image?: string; why?: string }
  | { t: 'closeConfirm' }
  | { t: 'cards'; items: CardItem[]; picking: boolean }
  | { t: 'undo'; on: boolean }
  | { t: 'devices'; list: DeviceView[] }
  | { t: 'device'; id: string; state: Record<string, boolean | number | string>; online: boolean }
  | { t: 'obStep'; step: 0 | 1 | 2 }
  | { t: 'obBrain'; status: 'ok' | 'not-installed' | 'not-running' | 'model-missing' | 'no-key'; provider: 'ollama' | 'gemini'; tag: string; size: string }
  | { t: 'obProgress'; pct: number }
  | { t: 'obSettings'; roots: { path: string; checked: boolean }[]; voice: boolean; simHome: boolean; lanDiscovery: boolean; cloud: boolean; sendFileNames: boolean; sendFileContents: boolean; fullControl: boolean }
  | { t: 'obFolder'; path: string }
  | { t: 'obKeyWrong'; names: string[] }
  | { t: 'obKeys'; set: Record<string, boolean> }; // which keys exist: never their values

/** Renderer to main. Main zod-validates every one of these. */
export type CouchCommand =
  | { c: 'ready'; osReducedMotion: boolean }
  | { c: 'hit'; over: boolean }
  | { c: 'drag'; phase: 'start' | 'move' | 'end'; x: number; y: number }
  | { c: 'text'; text: string }
  /** The microphone delivers sound. */
  | { c: 'hearing'; id: number }
  /** A piece of your voice: 16 bit, 16000 a second. */
  | { c: 'sound'; id: number; pcm: Uint8Array }
  /** The recording is over. some = there was a voice in it. */
  | { c: 'heard'; id: number; some: boolean }
  | { c: 'micError' }
  | { c: 'mic' }
  /** The one card that was up is answered, read or closed. */
  | { c: 'cardGone' }
  | { c: 'closeChat' }
  | { c: 'toggleTalk' }
  | { c: 'mute' }
  | { c: 'talkReady' }
  | { c: 'stop' }
  | { c: 'spoken'; id: number }
  | { c: 'confirm'; id: string; yes: boolean }
  | { c: 'pick'; index: number }
  | { c: 'cardAction'; key: string; action: 'open' | 'reveal' | 'copyPath' }
  | { c: 'undo' }
  | { c: 'menu' }
  | { c: 'quit' }
  | { c: 'devicesReady' }
  | { c: 'hideDevices' }
  | { c: 'tiles'; rects: Record<string, Rect> }
  | { c: 'obCheck' }
  | { c: 'obInstall' }
  | { c: 'obDownload' }
  | { c: 'obPermissions' }
  | { c: 'obAddFolder' }
  | { c: 'obSave'; roots: string[]; voice: boolean; simHome: boolean; lanDiscovery: boolean; sendFileNames: boolean; sendFileContents: boolean; fullControl: boolean }
  | { c: 'obAnswer'; text: string }
  | { c: 'obKeys'; keys: Record<string, string> };

// These two functions are all a page gets: send a message, and listen for messages.
const api = {
  send: (cmd: CouchCommand) => ipcRenderer.send('cmd', cmd),
  on: (cb: (e: CouchEvent) => void) => {
    ipcRenderer.on('evt', (_e, ev: CouchEvent) => cb(ev));
  },
};

export type CouchApi = typeof api;

contextBridge.exposeInMainWorld('couch', api);
