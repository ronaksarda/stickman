import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '.', on: () => undefined }, screen: {} }));
const memory = await import('../electron/memory');
const { hideFileNames } = await import('../electron/workflow');

describe('memory', () => {
  const dir = mkdtempSync(join(tmpdir(), 'couch-mem-'));

  memory.initMemory(dir);

  it('offers a shortcut only after 3 uses across 2+ days, once', async () => {
    const d1 = new Date('2026-10-20T19:00:00');
    const d2 = new Date('2026-10-21T19:30:00');
    expect(memory.recordHabit('screen.dim', d1)).toBe(false);
    expect(memory.recordHabit('screen.dim', d1)).toBe(false);
    expect(memory.recordHabit('screen.dim', d1)).toBe(false); // 3 uses, 1 day
    expect(memory.recordHabit('screen.dim', d2)).toBe(true);
    expect(memory.recordHabit('screen.dim', d2)).toBe(false); // already offered
  });

  it('habit files hold tool names only', () => {
    expect(readFileSync(join(dir, 'habit-days.json'), 'utf8')).toMatch(/^\{"screen\.dim\|evening\|weekday":/);
  });

  it('remembers facts the user asks it to, and uses them in the summary', () => {
    memory.addFact('I love sci-fi movies, especially Interstellar');
    memory.addFact('i love sci-fi movies, especially interstellar'); // same fact: kept once
    expect(memory.knowsAnything()).toBe(true);
    expect(memory.profileSummary()).toMatch(/interstellar/i);
    expect(readFileSync(join(dir, 'facts.json'), 'utf8').match(/Interstellar/gi)?.length).toBe(1);
  });

  it('keeps every show the user named', async () => {
    expect(memory.splitList('The Office, Friends, Breaking Bad and Taskmaster.')).toEqual(['The Office', 'Friends', 'Breaking Bad', 'Taskmaster']);
    expect(memory.splitList('Pride and Prejudice')).toEqual(['Pride and Prejudice']);
    memory.saveProfile({ likes: 'Dark; Severance & Taskmaster' as never, vibe: '', sadMusic: [], funny: [] });
    for (const s of ['Dark', 'Severance', 'Taskmaster']) expect(memory.profileSummary()).toContain(s);
  });

  it('profile summary feeds media queries; forget me wipes it', () => {
    memory.saveProfile({ likes: ['Taskmaster'], vibe: 'bright and cozy', sadMusic: [], funny: ['cats'] });
    expect(memory.profileSummary()).toContain('Taskmaster');
    memory.forgetMe();
    expect(memory.profileSummary()).toBe('');
  });
});

describe('spoken replies', () => {
  it('hide file names unless "speak file names" is on', () => {
    const items = [{ id: 'r1', kind: 'file' as const, title: 'lease-2026.pdf', detail: '', data: {} }];
    expect(hideFileNames('Opened lease-2026.pdf for you.', items)).toBe('Opened that file for you.');
    expect(hideFileNames('Found lease-2026. Want it?', items)).toBe('Found that file. Want it?');
    const done = [{ id: 'r1', kind: 'file' as const, title: 'Done.docx', detail: '', data: {} }];
    expect(hideFileNames('Finished. Opened Done.docx.', done)).toBe('Finished. Opened that file.');
    expect(hideFileNames('Done. You are welcome.', done)).toBe('Done. You are welcome.');
    expect(hideFileNames('Undone stuff.', done)).toBe('Undone stuff.');
  });
});

describe('low-compute memory graph', () => {
  const dir = mkdtempSync(join(tmpdir(), 'couch-graph-'));

  it('stores nodes/edges locally, bumps weights, recalls relevant subgraph via minisearch, and caps size', async () => {
    memory.initMemory(dir);
    memory.rememberEdge('Mom', 'uses', 'WhatsApp Web', 'person');
    memory.rememberEdge('Mom', 'uses', 'WhatsApp Web', 'person');
    memory.rememberEdge('Oordo', 'is', 'wearable AI internship', 'topic');
    const hits = memory.recallGraph('text Mom', 3);
    expect(hits.some((h) => /Mom.*WhatsApp Web/i.test(h))).toBe(true);
    expect(hits.some((h) => /Oordo/i.test(h))).toBe(false);

    // Hard cap keeps graph bounded (<= 250 nodes)
    for (let i = 0; i < 270; i++) memory.rememberEdge(`node-${i}`, 'rel', `target-${i}`);
    expect(memory.graphStats().nodes).toBeLessThanOrEqual(250);

    memory.forgetMe();
    expect(memory.recallGraph('Mom', 3)).toEqual([]);
  });
});
