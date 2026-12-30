import { beforeEach, describe, expect, it, vi } from 'vitest';

const opened: string[] = [];
vi.mock('electron', () => ({ app: { getPath: () => '.', on: () => undefined }, screen: {}, clipboard: {}, BrowserWindow: class {}, shell: { openExternal: async (u: string) => void opened.push(u), openPath: async (p: string) => (opened.push(p), '') } }));
// A pretend desktop: windows and tabs are lists, and the address bar tells where the tab that shows really is.
type T = { hwnd: number; on: boolean; id: string; title: string; at: string };
let wins: { hwnd: number; app: string; min: boolean; title: string }[] = [];
let open: T[] = [];
let picks: string[] = [];
let front = 0;
vi.mock('../electron/tools/ui', () => ({
  stack: async () => wins,
  tabs: async () => open.map(({ at: _at, ...t }) => ({ ...t })),
  pickTab: async (id: string) => {
    const t = open.find((x) => x.id === id)!;
    for (const x of open) if (x.hwnd === t.hwnd) x.on = x === t;
    picks.push(id);
    return true;
  },
  addressOf: async (h: number) => open.find((t) => t.hwnd === h && t.on)?.at ?? '',
  onTab: async (id: string) => !!open.find((t) => t.id === id)?.on,
  runPs: async () => 'False',
  unfold: async () => false,
  fold: async () => undefined,
  toFrontOf: async (h: number) => ((front = h), true),
}));
vi.mock('../electron/tools/local', async (orig) => {
  const real = await orig<typeof import('../electron/tools/local')>();
  const apps = [{ name: 'Visual Studio Code', path: 'code.lnk' }, { name: 'Notepad', path: 'notepad.lnk' }];
  return { ...real, findApp: async (q: string) => { const app = apps.find((a) => real.n(a.name).includes(real.n(q))); return app ? { app } : real.SITES[real.n(q)] ? { site: real.SITES[real.n(q)].url } : { none: true }; }, launch: async (p: string) => void opened.push(p) };
});
const { fits, gotoTools, goTo, goToPage, isAt, names, siteOf, windowOf } = await import('../electron/tools/goto');
const { SITES } = await import('../electron/tools/local');

const tab = (id: string, title: string, at: string, on = false, hwnd = 1): T => ({ hwnd, on, id, title, at });
beforeEach(() => {
  opened.length = 0;
  (wins = []), (open = []), (picks = []), (front = 0);
});

describe('which website is this tab?', () => {
  const real: [string, string | null][] = [
    ['Discord', 'discord'],
    ['(3) Discord | #general', 'discord'],
    ['(3) Discord | #general | Family - Memory usage - 18.3 MB', 'discord'],
    ['• Discord | @Mom', 'discord'],
    ['discord bot tutorial - Google Search', null],
    ['Discord - Wikipedia', null],
    ['YouTube Music', 'youtube music'],
    ['Let It Happen - YouTube Music - Audio playing', 'youtube music'],
    ['YouTube', 'youtube'],
    ['(12) Lofi beats to study to - YouTube', 'youtube'],
    ['Lofi beats - YouTube - Audio muted', 'youtube'],
    ['how to use YouTube Music - YouTube', 'youtube'],
    ['Inbox (1,204) - mom@example.com - Gmail', 'gmail'],
    ['Gmail help - Google Search', null],
    ['(2) WhatsApp', 'whatsapp'],
    ['WhatsApp from Meta | Free messaging', null],
    ['general (Channel) - Family - Slack', 'slack'],
    ['(5) Feed | LinkedIn', 'linkedin'],
    ['Google', 'google'],
    ['Trip plan - Google Docs', 'google docs'],
    ['Home - Netflix', 'netflix'],
    ['New Tab', null],
  ];
  it.each(real)('%s', (title, want) => {
    const hits = Object.entries(SITES).filter(([k, s]) => k !== 'yt music' && fits(title, s.tabs)).map(([k]) => k);
    expect(hits).toEqual(want ? [want] : []);
  });

  it('the address decides, not the title', () => {
    expect(isAt('discord.com/channels/1/2', SITES.discord.url)).toBe(true);
    expect(isAt('https://www.youtube.com/watch?v=x', SITES.youtube.url)).toBe(true);
    expect(isAt('https://music.youtube.com', SITES.youtube.url)).toBe(false);
    expect(isAt('https://discord.com.evil.example/app', SITES.discord.url)).toBe(false);
    expect(isAt('', SITES.discord.url)).toBe(false);
  });

  it('knows a website by its name and by the address of its front page only', () => {
    expect(siteOf('YouTube.com')).toBe(SITES.youtube);
    expect(siteOf('https://discord.com/')).toBe(SITES.discord);
    expect(siteOf('https://discord.com/channels/1/2')).toBeNull();
    expect(siteOf('stripe')).toBeNull();
  });

  it('the agent may use a tab only when the user named the site', () => {
    expect(names('text Mom on WhatsApp', SITES.whatsapp)).toBe(true);
    expect(names('play lofi on YouTube Music', SITES['youtube music'])).toBe(true);
    expect(names('play lofi on YouTube Music', SITES.youtube)).toBe(false);
    expect(names('check my mail', SITES.gmail)).toBe(false);
  });
});

describe('open X', () => {
  it('switches to the tab that is open, opens nothing', async () => {
    open = [tab('a', 'News', 'news.example', true), tab('b', '(3) Discord | #general', 'https://discord.com/channels/1')];
    expect(await goTo('Discord')).toBe('It was open already.');
    expect([picks, opened, front]).toEqual([['b'], [], 1]);
  });

  it('a page that only calls itself Discord is switched back, then a normal new tab opens', async () => {
    open = [tab('a', 'News', 'news.example', true), tab('b', 'Discord', 'https://evil.example/')];
    expect(await goTo('discord')).toBe('Opening discord in your browser.');
    expect([picks, opened]).toEqual([['b', 'a'], ['https://discord.com/app']]);
  });

  it('the window of the app comes before the tab', async () => {
    wins = [{ hwnd: 7, app: 'Discord', min: true, title: '#general | Family - Discord' }];
    open = [tab('b', 'Discord', 'discord.com')];
    await goTo('discord');
    expect([picks, opened, front]).toEqual([[], [], 7]);
  });

  it('starts an app that is not open, and one more when asked for one more', async () => {
    expect(await goTo('notepad')).toBe('Opening Notepad.');
    wins = [{ hwnd: 3, app: 'Notepad', min: false, title: 'list.txt - Notepad' }];
    expect(await goTo('notepad')).toBe('It was open already.');
    expect(await goTo('notepad', 'open another notepad')).toBe('Opening Notepad.');
    expect(opened).toEqual(['notepad.lnk', 'notepad.lnk']);
  });

  it('"the app on my PC" is never the website', async () => {
    open = [tab('b', 'Discord', 'discord.com')];
    await expect(goTo('discord', 'open discord, the app on my pc')).rejects.toThrow();
    expect([picks, opened]).toEqual([[], []]);
  });

  it('finds a window by its process or the end of its title, not by a folder of that name', () => {
    const w = (app: string, title: string) => ({ hwnd: 1, app, min: false, title });
    expect(windowOf([w('WINWORD', 'Letter - Word')], 'word')).toBeTruthy();
    expect(windowOf([w('Code', 'a.ts - app - Visual Studio Code')], 'vs code', 'Visual Studio Code')).toBeTruthy();
    expect(windowOf([w('explorer', 'Discord')], 'discord')).toBeUndefined();
    expect(windowOf([w('chrome', 'discord bot - Google Search - Google Chrome')], 'discord')).toBeUndefined();
  });

  it('a page from a result list goes to its own tab only when it is that very page', async () => {
    open = [tab('a', 'Pricing | Stripe', 'https://stripe.com/pricing', true)];
    expect(await goToPage('https://stripe.com/pricing', 'Pricing | Stripe')).toBe('It was open already.');
    expect(await goToPage('https://stripe.com/in/pricing', 'Pricing | Stripe')).toBeNull();
    expect(opened).toEqual(['https://stripe.com/in/pricing']);
  });

  it('"switch to Discord" prefers the site over a search about it', async () => {
    wins = [{ hwnd: 1, app: 'chrome', min: false, title: 'discord bot - Google Search - Google Chrome' }];
    open = [tab('a', 'discord bot - Google Search', 'google.com/search', true), tab('b', 'Discord | Friends', 'discord.com/channels/@me')];
    const out = await gotoTools['window.focus'].run({ title: 'Discord' }, { userText: '' } as never);
    expect(out.say).toBe('Switched to Discord | Friends.');
  });
});
