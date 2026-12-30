// The twenty sentences, and the counting of wrong words. In their own file so that test/yardstick.test.ts can check them.
export const SENTENCES: { text: string; how: string }[] = [
  { text: 'Open Discord', how: 'Short, as usual.' },
  { text: 'Pause', how: 'One word.' },
  { text: 'Open YouTube Music and play Tame Impala', how: 'As usual.' },
  { text: 'Text Mom on WhatsApp that I will be home by eight', how: 'As usual.' },
  { text: 'Remind me in twenty minutes to take the food out', how: 'As usual.' },
  { text: 'Find the lease and open it', how: 'Softly, like at night.' },
  { text: 'Turn the volume down a little', how: 'Softly, the last word very quiet.' },
  { text: 'Open the folder where I keep my college notes', how: 'Stop for one second in the middle, as if you were thinking.' },
  { text: 'Send a mail to Dad and tell him the train is late', how: 'Stop for one second before "and".' },
  { text: 'Make me a small website for my portfolio with three pages', how: 'With pauses, as they come.' },
  { text: 'Search for flights from Hyderabad to Goa next Friday and show me the cheapest one', how: 'Long, in one go.' },
  { text: 'What is the weather in Bangalore tomorrow', how: 'Fast.' },
  { text: 'Sort my downloads', how: 'Fast.' },
  { text: 'Open GitHub and show me the open pull requests of my project', how: 'As usual.' },
  { text: 'Every weekday at nine open my calendar and read me what is on', how: 'As usual.' },
  { text: 'Delete the third one, no wait, the second one', how: 'With the pauses you would make.' },
  { text: 'Mummy ko WhatsApp pe bolo main late aaunga', how: 'Hindi and English mixed.' },
  { text: 'Yaar thoda volume kam karo please', how: 'Hindi and English mixed.' },
  { text: 'Kal subah saat baje ka alarm laga do', how: 'Hindi.' },
  { text: 'Play something calm, I want to study for two hours', how: 'With music or a fan on, if you have one.' },
];

const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => NUMBERS[Number(w)] ?? (w === '20' ? 'twenty' : w));

/** The fewest words you must change, add or remove to get from one to the other. This is how speech services are compared. */
export function wrongWords(want: string, got: string): { wrong: number; words: number } {
  const a = words(want);
  const b = words(got);
  let row = b.map((_, j) => j + 1);
  row.unshift(0);
  a.forEach((w, i) => {
    const next = [i + 1];
    b.forEach((v, j) => next.push(Math.min(row[j] + (w === v ? 0 : 1), row[j + 1] + 1, next[j] + 1)));
    row = next;
  });
  return { wrong: row[b.length], words: a.length };
}
