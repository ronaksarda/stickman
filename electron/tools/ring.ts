// A ring around the thing he talks about. His hand cannot reach the top edge of the screen, the ring can.
import { BrowserWindow, type Rectangle } from 'electron';

let win: BrowserWindow | null = null;
let timer: NodeJS.Timeout | null = null;
export let round = 0; // goes up when the marks go away, so whoever drew them knows that they are gone
export const ringOn = () => win !== null;
const PAD = 26; // room for the ring and its pulse
const TAG = { width: 270, height: 30 }; // 24 wide letters fit
const PAGE = `<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}
i{position:absolute;box-sizing:border-box;border:2.5px solid #2563eb;border-radius:12px;box-shadow:0 0 0 2px #ffffffd9,0 2px 14px #2563eb59;animation:p .25s ease-out}
div{visibility:hidden}p{position:absolute;margin:0;width:${TAG.width}px;text-align:center;font:600 15px/24px "Segoe UI",sans-serif}
span{display:inline-block;padding-right:10px;background:#fff;color:#1d1b19;border-radius:12px;box-shadow:0 2px 10px #0003;white-space:nowrap;box-sizing:border-box;max-width:266px;overflow:hidden;text-overflow:ellipsis}
b{display:inline-block;min-width:24px;margin-right:6px;background:#2563eb;color:#fff;border-radius:12px}
@keyframes p{from{opacity:0;transform:scale(1.04)}}@media (prefers-reduced-motion:reduce){i{animation:none}}</style>`;
// The size is written into the page: Windows makes the window a few pixels bigger than asked for, and the ring would sit beside the thing.
const ringAt = (x: number, y: number, r: Rectangle) => `<i style="left:${x - 12}px;top:${y - 12}px;width:${r.width + 24}px;height:${r.height + 24}px"></i>`;
const plain = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`); // a name comes from the screen: anybody can have written it

export function clearRing() {
  round++;
  if (timer) clearTimeout(timer);
  timer = null;
  if (win && !win.isDestroyed()) win.destroy();
  win = null;
}

export function fadeRing(ms: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(clearRing, ms);
}

/** One see-through window on top of everything. Clicks go through to the app behind. */
async function open(box: Rectangle, html: string, ms: number) {
  clearRing();
  const w = new BrowserWindow({
    ...box,
    frame: false, transparent: true, focusable: false, skipTaskbar: true, resizable: false, movable: false, hasShadow: false, show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
  });
  win = w;
  w.setBounds(box); // a new window is cut off at the taskbar, a moved one is not
  w.setIgnoreMouseEvents(true);
  w.setAlwaysOnTop(true, 'screen-saver');
  fadeRing(ms);
  // Not shown at "ready-to-show": for a window that nobody sees yet that can take seconds.
  await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE + html)}`).catch(() => undefined);
  if (win === w) w.showInactive();
  return w;
}

/** Around one thing, for ms. */
export const ring = (r: Rectangle, ms = 8000) => void open({ x: r.x - PAD, y: r.y - PAD, width: r.width + 2 * PAD, height: r.height + 2 * PAD }, ringAt(PAD, PAD, r), ms);

/** Several things with a number and a name, all ready but not to be seen. What comes back shows the next one, and only that one. */
export async function marks(area: Rectangle, list: { spot: Rectangle; label: string }[]): Promise<() => void> {
  const html = list.map(({ spot: r, label }, i) => {
    const [x, y] = [r.x - area.x, r.y - area.y];
    // The name goes under the ring, or over it at the bottom of the screen, and never past the side.
    const left = Math.max(0, Math.min(x + r.width / 2 - TAG.width / 2, area.width - TAG.width));
    const under = y + r.height + PAD + TAG.height <= area.height;
    return `<div id=m${i + 1}>${ringAt(x, y, r)}<p style="left:${left}px;top:${under ? y + r.height + PAD : y - PAD - TAG.height + 6}px"><span><b>${i + 1}</b>${plain(label)}</span></p></div>`;
  });
  const w = await open({ ...area, height: area.height - 1 }, html.join(''), 120_000); // a pixel less: as big as the screen, Windows would take it for a game
  let n = 0;
  return () => void (n++, w.isDestroyed() || w.webContents.insertCSS(`#m${n - 1}{visibility:hidden}#m${n}{visibility:visible}`).catch(() => undefined));
}
