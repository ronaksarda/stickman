import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { qr } from '../electron/qr';
import { createWatchServer, lanAddress, newQrKey, pushPhone, lanOnly, tokenOk, type WatchDeps, type WatchReply } from '../electron/watch';

const TOKEN = 'test-token-0123456789';

function serve(over: Partial<WatchDeps> = {}) {
  const s = createWatchServer({ token: TOKEN, html: '<p>watch</p>', busy: () => false, run: async () => ({ reply: ['ok'] }), hear: async (a, m) => ({ heard: `${a.length} ${m}`, reply: ['ok'] }), confirm: async () => ({ reply: ['yes'] }), showPin: () => undefined, ...over });
  return new Promise<{ url: string; close: () => void }>((r) =>
    s.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => s.close() })),
  );
}

let close = () => undefined as void;
afterEach(() => close());

const post = (url: string, body: string, token = TOKEN) =>
  fetch(`${url}/cmd`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body });

describe('watch remote', () => {
  it('checks the token', () => {
    expect(tokenOk(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(tokenOk(`Bearer ${TOKEN}x`, TOKEN)).toBe(false);
    expect(tokenOk(TOKEN, TOKEN)).toBe(false);
    expect(tokenOk(undefined, TOKEN)).toBe(false);
  });

  it('accepts only loopback and private addresses', () => {
    for (const ip of ['127.0.0.1', '::1', '192.168.1.20', '10.0.0.5', '::ffff:192.168.1.20']) expect(lanOnly(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '::ffff:8.8.8.8', '169.254.1.1', '100.64.0.1', undefined]) expect(lanOnly(ip), String(ip)).toBe(false);
  });

  it('serves the page, runs a command, rejects a wrong token', async () => {
    const s = await serve();
    close = s.close;
    expect(await (await fetch(s.url)).text()).toBe('<p>watch</p>');
    const ok = await post(s.url, JSON.stringify({ text: 'open youtube' }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ reply: ['ok'] });
    expect((await post(s.url, JSON.stringify({ text: 'x' }), 'wrong-token-0123456789')).status).toBe(401);
  });

  it('rejects a body over 2 KB and text over 300 characters', async () => {
    const s = await serve();
    close = s.close;
    expect((await post(s.url, JSON.stringify({ text: 'a'.repeat(3000) }))).status).toBe(413);
    expect((await post(s.url, JSON.stringify({ text: 'a'.repeat(301) }))).status).toBe(400);
  });

  it('takes recorded audio: audio types only, 1 MB cap', async () => {
    const s = await serve();
    close = s.close;
    const audio = (body: BodyInit, type: string) => fetch(`${s.url}/audio`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': type }, body });
    expect(await (await audio(new Uint8Array(500), 'audio/webm;codecs=opus')).json()).toEqual({ heard: '500 audio/webm;codecs=opus', reply: ['ok'] });
    expect((await audio(new Uint8Array(500), 'text/plain')).status).toBe(415);
    expect((await audio(new Uint8Array(1_000_001), 'audio/webm')).status).toBe(413);
  });

  it('returns 429 while a request is in flight or the PC is busy', async () => {
    let finish = (_: WatchReply) => undefined as void;
    const s = await serve({ run: () => new Promise((r) => (finish = r)) });
    close = s.close;
    const first = post(s.url, JSON.stringify({ text: 'slow' }));
    await new Promise((r) => setTimeout(r, 50));
    expect((await post(s.url, JSON.stringify({ text: 'again' }))).status).toBe(429);
    finish({ reply: ['done'] });
    expect((await first).status).toBe(200);

    const b = await serve({ busy: () => true });
    close = () => (s.close(), b.close());
    expect((await post(b.url, JSON.stringify({ text: 'hi' }))).status).toBe(429);
  });

  it('someone asking for codes all the time cannot block a paired watch, and other web pages are refused', async () => {
    let codes = 0;
    const s = await serve({ showPin: () => void codes++ });
    close = s.close;
    const ask = (headers = {}) => fetch(`${s.url}/pin`, { method: 'POST', headers }).then((r) => r.status);
    expect(await ask({ Origin: 'https://evil.example' })).toBe(403);
    expect(await ask({ Origin: s.url })).toBe(200);
    for (let i = 0; i < 12; i++) await ask();
    expect(codes).toBe(10);
    for (let i = 0; i < 30; i++) expect((await post(s.url, JSON.stringify({ text: 'next tab' }))).status).toBe(200);
    expect((await post(s.url, JSON.stringify({ text: 'next tab' }))).status).toBe(429);
  });

  it('pairs with a 4-digit code shown on the laptop: single use, then the token', async () => {
    let shown = '';
    const s = await serve({ showPin: (p) => (shown = p) });
    close = s.close;
    const pair = (pin: string) => fetch(`${s.url}/pair`, { method: 'POST', body: JSON.stringify({ pin }) });
    expect((await pair('0000')).status).toBe(401); // no code shown yet
    expect((await fetch(`${s.url}/pin`, { method: 'POST' })).status).toBe(200);
    expect(shown).toMatch(/^\d{4}$/);
    const wrong = shown === '0000' ? '0001' : '0000';
    expect((await pair(wrong)).status).toBe(401);
    expect((await pair(shown)).status).toBe(401); // a wrong guess burns the code
    await fetch(`${s.url}/pin`, { method: 'POST' });
    expect(await (await pair(shown)).json()).toEqual({ token: TOKEN });
    expect((await pair(shown)).status).toBe(401); // single use
  });

  it('only answers a confirm this watch was shown', async () => {
    const id = '0b6f0b4e-6f2a-4b8e-9d1a-3a4b5c6d7e8f';
    const s = await serve({ run: async () => ({ reply: ['Sure?'], confirm: { id, summary: 'Put the PC to sleep' } }) });
    close = s.close;
    const c = (cid: string) => fetch(`${s.url}/confirm`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ id: cid, yes: true }) });
    expect(await (await c(id)).json()).toEqual({ reply: ['That took a while. Please say it again.'] });
    await post(s.url, JSON.stringify({ text: 'sleep the pc' }));
    expect(await (await c(id)).json()).toEqual({ reply: ['yes'] });
    expect(await (await c(id)).json()).toEqual({ reply: ['That took a while. Please say it again.'] }); // single use
  });

  it('pushes real-time SSE events on /events to authenticated watches', async () => {
    const { pushWatchEvent } = await import('../electron/watch');
    const s = await serve();
    close = s.close;
    expect((await fetch(`${s.url}/events`)).status).toBe(401);
    const ac = new AbortController();
    const res = await fetch(`${s.url}/events?token=${encodeURIComponent(TOKEN)}`, { signal: ac.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    pushWatchEvent({ type: 'context', mode: 'code' });
    let chunk = '';
    while (!chunk.includes('"mode":"code"')) {
      const { value, done } = await reader.read();
      if (done) break;
      chunk += new TextDecoder().decode(value);
    }
    expect(chunk).toContain('"mode":"code"');
    ac.abort();
  });
});

it('gives the Wi-Fi address, not one of a virtual network', () => {
  const at = (address: string, internal = false) => [{ address, internal, family: 'IPv4' }] as never;
  expect(lanAddress({ 'vEthernet (WSL)': at('172.20.0.1'), Ethernet: at('10.0.0.7'), 'Wi-Fi': at('192.168.1.20') })).toBe('192.168.1.20');
  expect(lanAddress({ 'Loopback': at('127.0.0.1', true) })).toBeNull();
});

it('a strange path, a website that points at this PC, and guesses without a code get nowhere', async () => {
    const s = await serve();
    close = s.close;
    const { request } = await import('node:http');
    const raw = (path: string, host?: string, method = 'GET') => new Promise<number>((res) => request(`${s.url}/`, { path, method, headers: host ? { host } : {} }, (r) => (r.resume(), res(r.statusCode!))).end());
    expect(await raw('//')).toBe(404);
    expect(await raw('/pin', 'evil.example:8787', 'POST')).toBe(403);
    const pair = () => fetch(`${s.url}/pair`, { method: 'POST', body: JSON.stringify({ pin: '1234' }) });
    for (let i = 0; i < 10; i++) await pair();
    expect((await fetch(`${s.url}/pin`, { method: 'POST' })).status).not.toBe(403);
  });

it('a Yes gets through while a second wish waits in line', async () => {
  let n = 0;
  const s = await serve({ run: () => (n++ ? new Promise(() => undefined) : Promise.resolve({ reply: ['?'], confirm: { id: '11111111-1111-4111-8111-111111111111' } as never })) });
  close = s.close;
  await post(s.url, JSON.stringify({ text: 'text Mom hi' }));
  void post(s.url, JSON.stringify({ text: 'what is the weather' })).catch(() => undefined);
  await new Promise((r) => setTimeout(r, 100));
  const r = await fetch(`${s.url}/confirm`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', yes: true }) });
  expect(r.status).toBe(200);
});

const PHONE = 'a-secret-of-its-own-for-the-phone';
describe('phone', () => {
  const page = { token: PHONE, html: '<p>phone</p>', run: () => undefined, words: async () => 'hi', stop: () => undefined, pick: () => undefined, answer: () => undefined, screen: async () => Buffer.from('jpg'), touch: async () => undefined, paired: () => undefined };
  const call = (url: string, path: string, body: unknown, token = PHONE) => fetch(`${url}/phone/${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }).then((r) => r.status);

  it('the square code connects one phone, once', async () => {
    const s = await serve({ phone: page });
    close = s.close;
    const pair = (pin: string) => fetch(`${s.url}/pair`, { method: 'POST', body: JSON.stringify({ pin }) });
    const key = newQrKey();
    expect(qr(`https://192.168.100.100:8788/phone#k=${key}`)).toHaveLength(29);
    for (let i = 0; i < 8; i++) expect((await pair('A'.repeat(16))).status).toBe(401);
    expect(await (await pair(key)).json()).toEqual({ token: PHONE });
    expect((await pair(key)).status).toBe(401);
  });

  it('nothing works without the secret, and nonsense never reaches the mouse', async () => {
    const touched: unknown[] = [];
    const s = await serve({ phone: { ...page, touch: async (t) => void touched.push(t) } });
    close = s.close;
    for (const path of ['say', 'stop', 'pick', 'answer', 'touch', 'audio']) expect(await call(s.url, path, {}, 'wrong-token-0123456789'), path).toBe(401);
    expect((await fetch(`${s.url}/phone/screen`)).status).toBe(401);
    expect(await call(s.url, 'say', { text: 'hi' }, TOKEN), 'the secret of the watch').toBe(401);
    expect((await fetch(`${s.url}/phone/events?token=wrong`)).status).toBe(401);
    for (const bad of [{ x: 2, y: 0, do: 'left' }, { x: 0, y: 0, do: 'left; calc' }, { key: 'f4' }, {}]) expect(await call(s.url, 'touch', bad)).toBe(400);
    expect(await call(s.url, 'touch', { x: 0.5, y: 1, do: 'left' })).toBe(200);
    expect(touched).toEqual([{ x: 0.5, y: 1, do: 'left' }]);
  });

  it('a request that the phone sends again, because it heard no answer, is done once', async () => {
    const ran: string[] = [];
    const s = await serve({ phone: { ...page, run: (t) => void ran.push(t) } });
    close = s.close;
    for (const body of [{ text: 'a', id: '1' }, { text: 'a', id: '1' }, { text: 'a', id: '2' }, { text: 'b' }, { text: 'b' }]) expect(await call(s.url, 'say', body)).toBe(200);
    expect(ran).toEqual(['a', 'a', 'b', 'b']);
  });

  it('a phone that was away gets what it missed, once', async () => {
    const s = await serve({ phone: page });
    close = s.close;
    const read = async (after: number) => {
      const stop = new AbortController();
      const r = await fetch(`${s.url}/phone/events?after=${after}`, { headers: { Authorization: `Bearer ${PHONE}` }, signal: stop.signal });
      const text = new TextDecoder().decode((await r.body!.getReader().read()).value);
      stop.abort();
      return text;
    };
    pushPhone({ t: 'say', text: 'one' } as { t: string });
    const first = await read(0);
    expect(first).toContain('"one"');
    pushPhone({ t: 'say', text: 'two' } as { t: string });
    const next = await read(Number(/id: (\d+)\ndata: .*"one"/.exec(first)![1]));
    expect(next).toContain('"two"');
    expect(next).not.toContain('"one"');
  });
});

it.each(['phone', 'watch'])('the script of %s.html can be read by a browser', (page) => {
  const html = readFileSync(new URL(`../electron/${page}.html`, import.meta.url), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  expect(scripts.length).toBeGreaterThan(0);
  for (const s of scripts) expect(() => new Function(s)).not.toThrow(); // one quote too many kills the whole page
});
