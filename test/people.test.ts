import { describe, expect, it, vi } from 'vitest';
import { mailOf, parsePeople } from '../electron/people';

vi.mock('electron', () => ({ app: { getPath: () => '.', on: () => undefined }, shell: {} }));

describe('names he should get right', () => {
  const list = parsePeople('# help line, a@b.co\r\nSubramaniam, subramaniam@example.com\n\n  Presentia \nAna Lee ana@x.org\nAna Roy, roy@x.org\nsubramaniam\n');

  it('one per line, comments and doubles ignored', () => {
    expect(list).toEqual([{ name: 'Subramaniam', mail: 'subramaniam@example.com' }, { name: 'Presentia' }, { name: 'Ana Lee', mail: 'ana@x.org' }, { name: 'Ana Roy', mail: 'roy@x.org' }]);
  });

  it('a new event has the right time in its address, also past midnight', async () => {
    const { eventUrl } = await import('../electron/tools/mail');
    const u = new URL(eventUrl({ title: 'Call with Mom & Dad', start: '2026-12-26T23:45', minutes: 30 }, ['a+b@x.org', 'c@x.org']));
    expect(Object.fromEntries(u.searchParams)).toEqual({ action: 'TEMPLATE', text: 'Call with Mom & Dad', dates: '20261226T234500/20261227T001500', add: 'a+b@x.org,c@x.org' });
  });

  it('finds the address, and never guesses between two people', () => {
    expect(mailOf('subramaniam', list)).toBe('subramaniam@example.com');
    expect(mailOf('ana lee', list)).toBe('ana@x.org');
    expect(mailOf('Ana', list)).toBeNull();
    expect(mailOf('Presentia', list)).toBeNull();
    expect(mailOf('new@site.com', list)).toBe('new@site.com');
    expect(mailOf('a@b.com, evil@x.com', list)).toBeNull();
  });

  it('a draft keeps every character of the text', async () => {
    const { draftUrl } = await import('../electron/tools/mail');
    const body = 'Hi Priya,\n\n1 + 1 = 2 & more? 100% #yes';
    const u = draftUrl({ to: 'a+b@x.org', subject: 'Résumé', body }, false);
    expect(u).not.toContain('+');
    expect(Object.fromEntries(new URL(u).searchParams)).toEqual({ view: 'cm', fs: '1', to: 'a+b@x.org', su: 'Résumé', body });
  });
});

it('a huge line pasted by mistake does not freeze him', () => {
  const from = Date.now();
  expect(parsePeople(`${'x'.repeat(200_000)}\nMom`).at(-1)?.name).toBe('Mom');
  expect(Date.now() - from).toBeLessThan(300);
});
