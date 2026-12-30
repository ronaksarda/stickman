// Music and videos. Videos play in a small window of ours, songs open in YouTube Music in your browser.
//
// Media: YouTube search via SerpApi (browser fallback), 3 options, in-app embed player for videos, YouTube Music for songs.
// Nothing is ever downloaded from YouTube.
import { BrowserWindow, shell } from 'electron';
import { findTab, isAt } from './goto';
import { pressKeys, SITES } from './local';
import { addressOf, onTab, steer, toFrontOf } from './ui';
import { youtube, SerpDown, type Video } from './serp';
import { recordPlay } from '../memory';
import { ids, ref, rt, ToolError, type Ctx, type Item, type Tool } from './rt';

let player: BrowserWindow | null = null;
export const playerBounds = () => (player && !player.isDestroyed() && player.isVisible() ? player.getBounds() : null);


async function search(query: string, ctx: Ctx): Promise<Video[]> {
  try {
    return await youtube(query, ctx.signal);
  } catch (e) {
    if (!(e instanceof SerpDown)) throw e;
    // No key for the search, or its limit is reached: the results page of YouTube carries the same list as data.
    const html = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, { headers: { 'Accept-Language': 'en' }, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(15_000)]) }).then((r) => r.text(), () => '');
    return videosIn(html);
  }
}

/** The videos of a results page, in its order. Empty when YouTube shows something else (a consent page). */
export function videosIn(html: string): Video[] {
  const text = (s = '') => { try { return String(JSON.parse(`"${s}"`)); } catch { return ''; } };
  return html.split('"videoRenderer":{').slice(1).flatMap((part) => {
    const videoId = /^"videoId":"([\w-]{11})"/.exec(part)?.[1];
    const title = text(/"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/.exec(part)?.[1]);
    if (!videoId || !title) return [];
    return [{ videoId, title, link: `https://www.youtube.com/watch?v=${videoId}`, channel: text(/"(?:ownerText|longBylineText)":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/.exec(part)?.[1]), length: /"lengthText":\{.*?"simpleText":"([\d:]+)"/.exec(part)?.[1] ?? '' }];
  }).slice(0, 10);
}

function openPlayer(videoId: string, watchUrl: string) {
  if (!player || player.isDestroyed()) {
    player = new BrowserWindow({
      width: 640,
      height: 380,
      title: 'Stick player',
      autoHideMenuBar: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required' },
    });
  }
  const p = player;
  const fallback = () => {
    if (!p.isDestroyed()) p.close();
    void shell.openExternal(watchUrl);
  };
  p.webContents.removeAllListeners('did-fail-load');
  p.webContents.on('did-fail-load', (_e, code, _d, _u, isMainFrame) => isMainFrame && code !== -3 && fallback());
  // Embeds want a referrer; without one YouTube shows error 153.
  void p.loadURL(`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0`, { httpReferrer: 'https://couch.tech/' }).catch(() => undefined);
  p.show();
  p.once('closed', () => rt.redock());
  rt.redock(); // his dialogue makes room for the player
  // Embed refused or unavailable: YouTube shows an error panel inside the page. Then use the browser.
  setTimeout(async () => {
    if (p.isDestroyed()) return;
    const refused = await p.webContents.executeJavaScript(`!!document.querySelector('.ytp-error, .ytp-embed-error')`).catch(() => false);
    if (refused) fallback();
  }, 4000);
}

/** The tab really went there. */
async function arrives(hwnd: number, url: string) {
  for (let i = 0; i < 8; i++) {
    if (isAt(await addressOf(hwnd).catch(() => ''), url, true)) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function control(js: string) {
  if (!player || player.isDestroyed()) throw new ToolError("Nothing is playing in my window. Is it in your browser?", 'refuse');
  await player.webContents.executeJavaScript(`(() => { const v = document.querySelector('video'); if (!v) return false; ${js}; return true; })()`);
}

export const mediaTools: Record<string, Tool<any>> = {
  'media.search': {
    async run(a: { query: string; kind: 'song' | 'video' }, ctx) {
      const found = await search(a.kind === 'song' ? `${a.query} official audio` : a.query, ctx);
      if (!found.length) return { say: 'YouTube found nothing. Try other words.', failed: true };
      const items: Item[] = ids(
        found.slice(0, 3).map((v) => ({ kind: a.kind, title: v.title, detail: `${v.channel}${v.length ? ` · ${v.length}` : ''}`, data: { videoId: v.videoId, url: v.link, channel: v.channel } })),
      );
      // He plays the best match straight away; the other two stay in the popup if you'd rather have those.
      return { items, chosen: items[0] };
    },
  },
  'media.play': {
    async run(a: { ref: string }, ctx) {
      const it = ref(a.ref, ctx);
      const id = String(it.data.videoId ?? '');
      if (!/^[\w-]{11}$/.test(id)) throw new ToolError("I can't play that one. Tell me a song or video instead.", 'refuse');
      void recordPlay(it.title, String(it.data.channel ?? '')); // title + channel only
      if (it.kind === 'song') {
        const url = `https://music.youtube.com/watch?v=${id}`;
        // One YouTube Music tab is enough: the song goes into the one that is open.
        const tab = await findTab(SITES['youtube music']);
        if (tab?.id && (await onTab(tab.id).catch(() => false)) && (await steer(tab.hwnd, url).catch(() => false)) && (await arrives(tab.hwnd, url))) {
          await toFrontOf(tab.hwnd).catch(() => false);
          return { say: 'On YouTube Music, in the tab you had open.' };
        }
        await shell.openExternal(url);
        return { say: 'On YouTube Music.' };
      }
      openPlayer(id, `https://www.youtube.com/watch?v=${id}`);
      return { sayKind: 'done' };
    },
  },
  'media.control': {
    async run(a: { action: 'pause' | 'resume' | 'stop' | 'volume'; level?: number }, ctx) {
      if (a.action === 'stop') {
        if (player && !player.isDestroyed()) return player.close(), { say: 'Stopped.' };
        if (!/\b(music|song|songs|video|playing|playback|audio|radio|podcast|spotify|youtube)\b/i.test(ctx.userText)) return { say: 'Nothing is running right now.' };
        await pressKeys(178);
        return { say: 'Pressed stop.' };
      }
      // Songs play in the browser: the media keys of Windows reach whatever plays there.
      if (!player || player.isDestroyed()) {
        const level = Math.round(Math.min(100, Math.max(0, Number(a.level ?? 50))) / 2); // one press is 2 percent
        if (a.action === 'volume') await pressKeys(...Array<number>(50).fill(174), ...Array<number>(level).fill(175));
        else await pressKeys(179);
        return { say: a.action === 'volume' ? `Volume ${level * 2}.` : `Pressed ${a.action === 'pause' ? 'pause' : 'play'}.` };
      }
      if (a.action === 'pause') await control('v.pause()');
      else if (a.action === 'resume') await control('v.play()');
      else await control(`v.volume = ${Math.min(100, Math.max(0, Number(a.level ?? 50))) / 100}`);
      return { sayKind: 'done' };
    },
  },
};
