// What he answers without any AI. Wrong is worse than nothing: in doubt it must be null, so that the AI gets it.
import { expect, it } from 'vitest';
import { known, sum } from '../electron/known';

const now = new Date(2026, 11, 29, 14, 0);

it('sums, units, dates and capitals', () => {
  for (const [q, a] of [
    ['what is 15% of 240?', '36.'], ['12*34', '408.'], ['what is 2 plus 2 times 3', '8.'], ['calculate (4 + 5) * 2^3', '72.'], ["what's 1,00,000 / 8", '12,500.'], ['what is -3 squared', '-9.'], ['what is 0.1 + 0.2', '0.3.'], ['what is the square root of 144', null], ['what is square root of 144', '12.'],
    ['5 miles in km', '8.05 km.'], ['convert 100 f to c', '37.78 c.'], ['how many cm are in 5 inches', '12.7 cm.'], ['how many minutes in a day', '1,440 minutes.'], ['70 kg to pounds', '154.32 pounds.'],
    ['how many days until christmas', "361 days. It's on a Saturday."], ['how many days until 1 january', "3 days. It's on a Friday."], ['how long until march 5', "66 days. It's on a Friday."],
    ['What is the capital of France?', 'Paris.'], ['capital of karnataka', 'Bengaluru.'], ["what's the capital of the usa", 'Washington, D.C.'],
  ] as const) expect(known(q, now), q).toBe(a);
  expect(sum('2+')).toBeNull();
  expect(known('what is 5 / 0')).toMatch(/no answer/);
});

it('Windows keys in the words people use', () => {
  for (const [q, a] of [['how do i take a screenshot?', /Shift \+ S/], ['How to split screen on windows 11', /Left arrow/], ['shortcut for emoji', /full stop/], ['how can i reopen a closed tab', /Shift \+ T/], ["what's the shortcut to lock my pc", /Win \+ L/], ['how do i close a frozen app', /End task/]] as const) expect(known(q), q).toMatch(a);
});

it('before they trust him: safe, private, free, and never a file with keys', () => {
  for (const [q, a] of [['Is this safe?', /I ask before/], ['what leaves my pc?', /What leaves this machine/], ['are you spying on me', /no server/], ['whats in the .env', /holds keys/], ['how do i uninstall you', /Installed apps/], ['5 GB in MB', /^5,120 mb/], ['Is this safe? Do my invoices leave this PC?', /parts of files/], ['£4,944.00 - £258.00', /^£4,686\.00\.$/], ['3,493.63 / 1.2', /^2,911\.36\.$/]] as const) expect(known(q), q).toMatch(a);
  for (const q of ['do you send my files to google?', 'are my photos uploaded anywhere?', 'kya meri files bahar jaati hain?', 'is my data private?', 'do you upload my documents?', 'does anything leave my computer?', 'do you read my files', 'where do my files go?', 'can google see my files?', 'do my invoices go to the internet?', 'do you sell my data?', 'are my files safe with you?', 'do you store my files in the cloud?', 'Does my data stay on this PC?', 'is my data safe']) expect(known(q), q).toMatch(/goes to the AI/);
  for (const q of ['is my document sent', 'are my files sorted', 'do you see a file called tax', 'where do my shoes go', 'send my files to Dad', 'can you read my file trip.txt', 'is this safe to eat', 'is it safe to open this mail', 'open the environment report']) expect(known(q), q).toBeNull();
});

it('leaves everything else to the AI', () => {
  for (const q of ['open 24/7', '24/7', '12-5-2026', 'call 98-76', 'what is 5 dollars in rupees', '5 pounds to dollars', 'what is the capital of israel', 'capital of my company', 'how do i take a screenshot of the invoice and mail it to Mom', 'how do i save my marriage', 'how do i print this on both sides', 'how do i copy a file to my phone', 'tell me a joke about Mom', 'rock music', 'what is a 401k', 'what is 3x', 'make a list of 5 jokes', 'how many days until my exam', 'how many people in 5 countries', 'again', 'more', 'rename the file report.pdf to final.pdf', 'what is iphone 15 plus', 'what is covid-19', 'how many days until 31 february'])
    expect(known(q, now), q).toBeNull();
});

it('jokes do not come back soon, and "another one" goes on', () => {
  const a = Array.from({ length: 20 }, () => known('tell me a joke', now));
  expect(new Set(a).size).toBe(20);
  expect(known('another one', now)).toBeTruthy();
  expect(known('another one', new Date(now.getTime() + 10 * 60_000))).toBeNull();
  for (const h of ['rock', 'Paper!', 'scissors']) expect(known(h)).toMatch(/^(Rock|Paper|Scissors)\. /);
  expect(known('ek joke suna na bhai')).toBeTruthy();
  expect(known('tell me a joke, flip a coin and what is 45*12')).toMatch(/(heads|tails)\. 540\.$/);
  expect(known('tell me a joke and open spotify')).toBeNull();
  expect(known('flip a coin')).toMatch(/heads|tails/);
  expect(Number(known('pick a number between 3 and 5')!.replace('.', ''))).toBeGreaterThanOrEqual(3);
});
