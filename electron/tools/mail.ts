// mail.draft: the finished mail opens in the user's own mail page with everything filled in. One page load instead of a dozen
// clicks, so there is nothing to misclick. The user reads it and presses Send.
import { shell } from 'electron';
import { mailOf, people } from '../people';
import { handsTools } from './hands';
import type { Tool } from './rt';

/** The AI likes to complete "Adam" to an address that looks right. True = the user said it, also as "adam at gmail dot com", or it is in their list. */
export const saidAddress = (mail: string, said: string) =>
  people().some((p) => p.mail?.toLowerCase() === mail.toLowerCase()) || said.toLowerCase().replace(/ at /g, '@').replace(/ dot /g, '.').replace(/\s/g, '').includes(mail.toLowerCase());

export function draftUrl(a: { to?: string; subject: string; body: string }, outlook: boolean): string {
  const u = new URL(outlook ? 'https://outlook.live.com/mail/0/deeplink/compose' : 'https://mail.google.com/mail/?view=cm&fs=1');
  if (a.to) u.searchParams.set('to', a.to);
  u.searchParams.set(outlook ? 'subject' : 'su', a.subject);
  u.searchParams.set('body', a.body);
  return u.href.replace(/\+/g, '%20'); // some mail pages show a plus sign for every space
}

/** A new event with everything filled in. start = "2026-12-24T14:30", the clock of the user. */
export function eventUrl(a: { title: string; start: string; minutes: number }, mails: string[]): string {
  const from = new Date(`${a.start}:00Z`); // counted as if it were UTC, so no clock change gets in between
  const stamp = (d: Date) => d.toISOString().slice(0, 19).replace(/[-:]/g, '');
  const u = new URL('https://calendar.google.com/calendar/render?action=TEMPLATE');
  u.searchParams.set('text', a.title);
  u.searchParams.set('dates', `${stamp(from)}/${stamp(new Date(from.getTime() + a.minutes * 60_000))}`);
  if (mails.length) u.searchParams.set('add', mails.join(','));
  return u.href.replace(/\+/g, '%20');
}

export const mailTools: Record<string, Tool<any>> = {
  // The page opens filled in, so all that is left for the agent is Save.
  'calendar.add': {
    async run(a: { title: string; start: string; minutes: number; guests?: string[] }, ctx) {
      const guests = (a.guests ?? []).map((g) => ({ g, mail: mailOf(g) }));
      const byName = guests.filter((x) => !x.mail).map((x) => x.g);
      const goal = [
        `The new event "${a.title}" is open and filled in already. Do not open anything.`,
        byName.length ? `Type each of these names in "Add guests" and pick the match: ${byName.join(', ')}. No match, or several: leave that guest out and say so at the end.` : '',
        `Click Save.${guests.length ? ' When it asks about invitation emails, click Send.' : ''} Then you are done.`,
      ].filter(Boolean).join(' ');
      return handsTools['agent.do'].run({ goal, open: eventUrl(a, guests.flatMap((x) => x.mail ?? [])) }, ctx);
    },
  },
  'mail.draft': {
    async run(a: { to?: string; subject: string; body: string }, ctx) {
      const found = a.to ? mailOf(a.to) : null;
      const to = found && saidAddress(found, `${ctx.userText} ${ctx.earlier ?? ''}`) ? found : null;
      await shell.openExternal(draftUrl({ to: to ?? undefined, subject: a.subject, body: a.body }, /\boutlook\b/i.test(ctx.userText)));
      return { say: to ? 'Your mail is ready. Check it and press Send.' : `Your mail is ready. ${a.to ? `I don't have an address for ${a.to}, so fill` : 'Fill'} in who it goes to, then press Send.` };
    },
  },
};
