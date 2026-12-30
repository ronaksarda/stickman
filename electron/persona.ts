// His manners: which kind of line fits, small talk without the AI, and how he takes insults. The lines themselves are in lines.ts.
import { banks, fresh, type Facts } from './lines';

// The type is made from the list in lines.ts: every name in it is allowed, a typing mistake is an error.
export type LineKind = keyof typeof banks;

// ---------- tone: he works for you, so be decent to him ----------

// Insults aimed at him. Plain swearing about the situation ("this fucking printer") is not abuse.
const ABUSE = /\b(fuck (you|off|u)|\bf\W+u\b|screw you|shut (up|the fuck up)|stfu|go to hell|(you|u)('?re| are| r)? (so |such an? |a |an |fucking |damn )*(stupid|dumb|useless|idiot|moron|retard\w*|trash|garbage|worthless|pathetic|bitch|asshole|piece of shit|loser|dumbass)|(stupid|dumb|useless|idiot|moron|retard\w*|dumbass|asshole|bitch) (couch|guy|bot|ai|thing|app)|piece of shit|son of a bitch)\b/i;
const SORRY = /\b(sorry|apologi[sz]e|my bad|i was rude|didn'?t mean (it|that)|forgive me)\b/i;
// Thanks on its own only: "thanks, now open spotify" is a request.
const THANKS = /^\s*(thanks|thank you|thx|ty|cheers|appreciate (it|you))( (so much|a lot|man|dude|buddy|mate|bro|couch|stick|guy))*[\s.!]*$/i;

/** When he was last insulted: only then does "sorry" mean him. */
export type Tone = { since: number };
export type ToneVerdict = { kind: 'ok' } | { kind: 'warn' | 'apology' | 'thanks'; line: string };

/** An insult gets one line back and the work still gets done. Plain thanks gets a thank-you back and nothing runs. */
export function judgeTone(text: string, t: Tone, now = Date.now()): ToneVerdict {
  // "Sorry, open Spotify" is a request: only a sorry with nothing else in it is an apology.
  const rest = text.toLowerCase().replace(SORRY, '').replace(/\b(i'?m|i am|i|was|so|very|really|about|that|for|being|rude|oh|ok|okay|hey|please|man|bro|dude|couch|stick)\b/g, '').replace(/[^a-z]/g, '');
  if (now - t.since < 30 * 60_000 && SORRY.test(text) && !rest) {
    t.since = -Infinity;
    return { kind: 'apology', line: line('apology') };
  }
  if (ABUSE.test(text)) {
    t.since = now;
    return { kind: 'warn', line: line('abuse-warn') };
  }
  if (THANKS.test(text)) return { kind: 'thanks', line: line('thanks') };
  return { kind: 'ok' };
}

export const line = (kind: LineKind, f: Facts = {}): string => fresh(kind, banks[kind], { hour: new Date().getHours(), day: new Date().getDay(), ...f });

// ---------- small talk: answered here, instantly, no brain call ----------

/** One of these, with {a|b} inside. The last one names the list, to keep count of what had its turn. */
const pickOne = (xs: readonly string[]) => fresh(xs.at(-1)!, xs);
const partOfDay = (h: number) => (h < 5 ? 'night' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 22 ? 'evening' : 'night');

// Small talk without the AI. re = a pattern for what you say, say = what he answers. The easiest place to add something of your own.
const TALK: { re: RegExp; say: (now: Date) => string }[] = [
  {
    re: /^(what('?s| is) (the )?time|what time is it|time|(abhi )?(kitna|kya|kitne) (baja|time|baje)( hai| ho raha hai)?( abhi)?|time kya hai)$/,
    say: (now) => `It's ${now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. ${pickOne(['Anything I can do?', 'Need a reminder? Just say when.', 'I checked twice.', '{Time flies|Already}.'])}`,
  },
  {
    re: /^(what('?s| is) (the |today'?s )?date|what day is (it|today)|date|what('?s| is) today)$/,
    say: (now) => `${now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}. ${pickOne(['Need a reminder for something?', 'Anything planned? I can help.'])}`,
  },
  {
    re: /^(good )?(night|nite|gn)$|^(bye|bye bye|goodbye|see (you|ya)( later)?|later|cya|ttyl)$/,
    say: (now) => (partOfDay(now.getHours()) === 'night' ? pickOne(['Good night.', '{Sleep well|Sweet dreams}. {I guard the icons|I keep an eye on things}.', "Good night. I'll be here tomorrow."]) : pickOne(['See you {later|soon}.', 'Take care. {I will hold the fort|I will mind the desktop}.', "Bye. I'll be right here."])),
  },
  {
    re: /^(how are (you|u)|how r u|how('?s| is) it going|how you doing|how('?re| are) you doing|you good|u good|what('?s| is) up|whats? up|wassup|sup|how('?s| is) (life|your day))$/,
    say: (now) => pickOne([`It's a good ${partOfDay(now.getHours())}. And yours?`, 'All good. What can I help with?', 'Good, thanks. And you?', "{Can't complain|Pretty good}. {I have a whole screen to myself|My rent is zero}. You?", '{Flat, but happy|Thin, but cheerful|Standing tall}. {And you?|How about you?}']),
  },
  {
    re: /^(hey|hi|hello|hiya|yo|heya|howdy|hey there|hi there|oi|good (morning|afternoon|evening))$/,
    say: (now) => {
      const p = partOfDay(now.getHours());
      return pickOne([p === 'night' ? "Hello. It's late, what can I do for you?" : `Good ${p}. What can I do for you?`, '{Hey|Hi|Hello}. What can I do for you?', 'Hello. What shall we do first?', 'Hi there. What do you need?', '{Hey you|Oh, hello}. {I was hoping for company|Good timing, I was bored}. What do you need?']);
    },
  },
  {
    re: /^(who are (you|u)|what are (you|u)|what('?s| is) your name|what can (you|u) do|help|what do (you|u) do)$/,
    say: () => pickOne(["I'm Stick, your helper on this PC. Tell me what you need.", "I'm Stick. I open apps, find files and write messages for you."]),
  },
  { re: /^(namaste|namaskar)$/, say: () => pickOne(['Namaste. {Kya karna hai aaj?|Bolo, kya karna hai?}', 'Namaste ji. {Kaise madad karoon?|Aaj kya plan hai?}', '{Arre, namaste|Namaste, namaste}. {Main ready hoon|Bataiye}.']) },
  { re: /^((aur )?(aap |tum )?(kaise|kaisa) ho( aap| tum)?|(aur )?kya haal( chaal)?( hai)?|(aur )?kya chal raha( hai)?)$/, say: () => pickOne(['{Badhiya|Ekdum mast|Sab badhiya}. {Aap batao|Aap sunao}, kya karna hai?', '{Patla hoon, par khush|Seedha khada hoon}. Aap kaise ho?']) },
  { re: /^(lol|lmao|haha+|hehe+|rofl|xd|ha)$/, say: () => pickOne(['Good one.', 'I have my moments.', "I'll be here all week.", '{Glad you like it|That makes my day|Careful, I might do it again}.']) },
  { re: /^(ok|okay|k|kk|cool|nice|great|alright|fine|sure|got it|perfect|awesome|sweet)$/, say: () => pickOne(['{Good|Great|Lovely}.', "Okay. I'm here if you need me.", '{Perfect|Nice}. {Shout when you need me|Back to standing around}.']) },
  { re: /^(i'?m bored|bored|im so bored)$/, say: () => pickOne(['I can put something on. Say "play something I like".', 'Say "make me a snake game" and we play.', '{Say "tell me a joke"|Say "rock" and we play rock paper scissors|Throw me across the screen. I like it}.']) },
  { re: /^(i love (you|u)|love (you|u)|ily|you('?re| are) (the best|great|awesome|cool))$/, say: () => pickOne(["Thank you. You're good company too.", 'Thanks. That makes my little arms wave.', '{Now I am blushing|I would hug you, but I am very thin}. {Thank you|Same here}.']) },
  { re: /^((can|could|will) you |would you )?(do|help me with) (something|a thing|me a favou?r)( for me)?$|^(can|could) you help( me)?$|^(i need|got) a favou?r$/, say: () => pickOne(['Of course. What is it?', "Sure. What do you need?"]) },
  { re: /^(are you there|you there|hello\?|anyone there|wake up)$/, say: () => pickOne(["I'm here.", "Yes, I'm here. What do you need?"]) },
];

/** "What all can you do?": the list goes on a card. */
export const ASKS_HELP = /^(?:(?:hey|so|ok|okay|and|couch|stick)[ ,]+)*(?:what(?:'?s| is)?(?: all| else)?(?: things| stuff)? (?:can|could|do) (?:you|u|he|it)(?: all| actually| really)? do(?: for me)?|what are you (?:able|capable).{0,20}|help|show me what you can do|(?:meri |mera )?(?:madad|help) (?:karo|kijiye|chahiye|kar do)|(?:tum|aap) kya (?:kar sakte ho|kar sakte hain))[ ?.!]*$/i;
/** Said out loud when someone asks. The long list goes into the chat. */
export const HELP_SAID = [
  'I open apps and folders, send messages, look things up, sort your files, and build games and sites. Just say it.',
  'Messages, web, files, apps, music, timers. I also write code: say "make me a snake game".',
];
export const HELP = `Just say it. Some examples:
- "Text Mom on WhatsApp that I'm late."
- "Find flights to Goa next Friday and show me."
- "Turn on dark mode."
- "Find my resume and open it."
- "Remind me every day at 9 am to take my medicine."
- "Make a folder called Trip on my desktop."
- "Sort my downloads." Then: "Undo the sort."
- "Make me a snake game." Then: "Make the snake faster."
- "What's the weather tomorrow?"
- "Brief me."
- "Play lo-fi. Volume 30."
- "Every weekday at 9, open my calendar."
- "Where do I change my wallpaper? Show me."
- "No, I meant the other Ana."

I work behind your windows, so keep using your PC.
Say "stop" or press Ctrl+Alt+X to stop me.`;

const FILL = new Set('the and for you your its it is are was now okay done sure will that this with can could would please hey right got all let going'.split(' '));
const stems = (t: string) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !FILL.has(w)).map((w) => w.slice(0, 4));
/** Does this line only say the request back ("Opening WhatsApp.")? Then "Done." is better. A question or a number is news. */
export function isEcho(said: string, asked: string): boolean {
  if (/[?\d]/.test(said)) return false;
  const heard = new Set(stems(asked));
  const words = stems(said);
  return words.length > 0 && words.every((w) => heard.has(w));
}

/** A reply for plain chit-chat, or null when the text is a real request for the brain. */
export function smallTalk(text: string, now = new Date()): string | null {
  const t = text
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^a-z0-9'? ]+/g, ' ')
    .replace(/\b(couch( guy)?|stick(man)?|buddy|bro|dude|man|mate|pal|again|please|pls)\b/g, '')
    .replace(/\?/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t || t.split(' ').length > 6) return null;
  // "hey, what's up": try the whole thing, then without the greeting in front.
  for (const v of [t, t.replace(/^(hey|hi|hello|yo|so|ok|okay) /, '')]) for (const x of TALK) if (x.re.test(v)) return x.say(now);
  return null;
}
