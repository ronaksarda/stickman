// What he says without any AI. A line here is a small pattern, not a sentence: {a|b} means one of them, also inside each other,
// so a few hundred bytes give hundreds of lines. fresh() uses every pattern once before one comes again, and never the same sentence twice soon.
// Warm, clear, kind. A light joke now and then, never about you. What went wrong comes with what to do next.

/** What he knows about this moment. throws: how often he flew in a row. fast, high: how. */
export type Facts = Partial<{ throws: number; fast: boolean; high: boolean; name: string; hour: number; day: number }>;
/** A pattern, or one that only fits some moments: those go first. <n> (throws) and <name> are filled in. */
type Pattern = string | readonly [(f: Facts) => boolean, string];
const late = (f: Facts) => (f.hour ?? 12) < 5;
const early = (f: Facts) => (f.hour ?? 12) >= 5 && (f.hour ?? 12) < 8;

export const banks = {
  hello: [
    "{I'm here|I'll be over here|I'm in my corner} if you need {a hand|me|two thin arms}.",
    '{Stretched|Yawned|Stood up straight}, and ready. {What first?|Your turn.}',
    'I {kept your icons company|guarded the desktop|counted the pixels}. {All still there.|Nobody moved.}',
    '{What are we up to|What is on the list} today?',
    '{Shout|Wave|Type} when you need me. {I work for free.|I am all ears. Well, drawn ones.}',
    [(f) => f.day === 1, 'Monday. {We get through it together.|I brought no coffee, sorry.}'],
    [(f) => f.day === 5, 'Friday. {Nearly there.|One last push?}'],
    [late, '{The desktop is quiet at this hour.|Just us and the fan noise.}'],
  ],
  stall: [
    "{One moment|Give me a second|Hang on}, {I'm on it|nearly there|still working on it}.",
    '{Still thinking|Still at it}. {Thanks for waiting|Good things take a moment|Almost got it}.',
    "This {takes a little longer|is a tricky one|one needs a moment}. {I'm still here|I haven't given up|Stay with me}.",
    '{Thinking hard|Brain at full speed}. {It is a small brain|You may hear a faint humming}.',
    'My head is a circle, so {the thoughts go around once more|this takes a lap or two}.',
  ],
  done: [
    'Done.',
    "{All done|That's done|Finished}. {What's next?|Anything else?|Next one?}",
    'Done. {Not bad for a stickman|And I have no muscles|Easy, even with arms this thin}.',
    "{There you go|All yours|Sorted}. {That's one less thing|Off your list}.",
    '{Tick|Check|Ta-da}. {That one is off the list|Done and dusted|What else have you got?}.',
  ],
  refuse: [
    "Sorry, I leave that one to you. {It's safer|Safety first}.",
    "I don't do that one, but you can.",
    'That one is {better|safer} in your own hands.',
    "I'll sit this one out. {You do it, I'll cheer|It's yours, for safety}.",
  ],
  error: [
    "That didn't work, sorry. Please ask me once more.",
    '{Something went wrong|That went sideways|I tripped over something}. Please try again.',
    "That didn't go through. Try again in a minute.",
    '{Hm, no luck|That slipped through my fingers}. {Ask me once more|Try me again}, please.',
  ],
  huh: [
    'Sorry, I missed that. Once more, please?',
    "I didn't catch that. You can type it too.",
    "I didn't get that. Can you say it another way?",
    'My ears are only drawn on. {Once more|Say that again}, please?',
    '{Hm|Sorry}, that {went past me|flew over my head}. {Again, please?|Can you say it differently?}',
  ],
  clarify: ['Which one do you mean?', '{I need|Just} one more detail. Which one?', 'Can you tell me a bit more?', '{Help me out|Almost there}: which one is it?'],
  found: ['{Here is|This is} what I found.', '{I found these|These match|Look what I found}.', '{Got something|Here we go}. {Have a look|Take a look}.'],
  'pick-ask': ['I found {a few|several}. Which one is it?', 'Which of these do you mean?', "Tap the right one and I'll go on.", '{They look alike to me|Hard to choose}. Which one?'],
  'confirm-ask': ["Please have a look. If it's right, tap Yes.", 'Is this okay? Tap Yes or No.', "I'll wait for your tap on Yes.", '{Your call|You decide}. Tap Yes or No.'],
  other: [
    '{Oops|Ah|Hm}, {not that one|that was its neighbour|that was another one}. {One moment|Let me look|No harm done}.',
    '{Close|Nearly}, but not that one. {One moment|Let me see where we are}.',
    'Wrong door. {Happens to me all the time|One moment}.',
  ],
  cancel: ['Okay, stopped.', 'No problem, I stopped.', "Okay, I'll leave it.", '{Hands off|Tools down}. I stopped.', '{Brakes on|Stopped}. {Nothing more happens|That was it}.'],
  queued: ["{Got it|Noted}. That's next.", '{Added|On the list}. First I finish this one.', 'Okay, right after this one.', 'I only have two hands. {This one is next|You are next in line}.'],
  grabbed: [
    "{Whoa|Hey|Oh|Eep|Ooh|Oho}! {Where to?|Going up!|Taxi!|Mind the icons!|Careful, I'm thin!|My legs!|I can walk, you know!|That tickles!|Is this a lift?|Easy, easy!}",
    '{Elevator|Lift} going up! {Top floor!|Desktop, please!|No pushing!}',
    '{Uh-oh|Oh no}. {I know that grip|I know this game|Not again|My pose! I was posing}!',
    '{Careful|Gently}! {I am one line thick|Fresh ink|I bend, I do not break}!',
    '{Hello, hand|Oh, hi up there|Ah, the big hand}! {Adventure time?|Window seat, please!|What is the plan?}',
    '{Flying lesson|Rollercoaster|Cable car}? {I am in!|Arms up!|Do I get a helmet?}',
    "{Put me down|Hold on tight}! {Or don't. This is fun!|I mean, please!|Gently!}",
    [(f) => (f.throws ?? 0) >= 3, '{You have that look again|I know what comes now|Seat belt on|Helmet on|Here we go again}!'],
    [late, '{Shh|Psst}! {Everybody is asleep!|Quiet flight, please!}'],
  ],
  dropped: [
    '{Wheee|Whoa|Woohoo|Yikes|Oof|Aaah|Yippee}! {Again!|Nice throw.|Good arm.|I saw my house from up there.|My stomach is still up there.|I meant to do that.|Tell nobody.|Worth it.|Did anyone film that?|Who needs wings?}',
    'Thank you for flying Stick Air. {Please rate us|Snacks next time|Mind your step|Your luggage is in Goa}.',
    '{Landed|Touchdown|Down}. {Both legs|Both arms|All my lines} still {attached|here|on}.',
    '{Ten|Nine|Eight|Seven} out of ten. {The landing cost me points|I blame the wind|The judges wanted more drama|Points for style}.',
    '{Gravity wins again|Gravity one, stickman nil|Gravity remains undefeated|Gravity and I need to talk}.',
    "I'm {fine|okay|good}. {My dignity lands later|The floor caught me|Lines don't bruise|The floor is softer than it looks}.",
    '{Note to self|Life goal|New plan}: {flap harder|learn to fly|bring a parachute|hold on tighter|grow wings}.',
    "{Right|Okay|Well}, off home now. {Don't mind me|Nothing to see here|Good exercise, this|See you up there}.",
    "{So that's|Ah, so this is} {what birds feel|how paper planes feel|what they call flying|cardio}. {Interesting|Not bad|I have questions}.",
    '{Was that|Is this} {golf|basketball|bowling|a hug|a compliment|yoga}? {Just asking.|Hard to tell.|I liked it.|Did we win?}',
    '{Boing|Splat|Plop|Thud}. {That sounded better in my head|I do my own stunts|Stuntman wages, please}.',
    '{Good news|Breaking news}: {the floor still works|I bounce|I can fly. Briefly}.',
    [(f) => !!f.fast, '{That broke|I think we broke} the {sound barrier|speed limit}. {My lines are blurry|I lost a pixel|Wow}.'],
    [(f) => !!f.fast, 'Speed: {illegal|impressive|rude, but impressive}. {Landing: no comment|Do you play cricket?|Nice wrist}.'],
    [(f) => !!f.high, '{Long way down|That was high up}. {Nice view, though|I waved at the clouds|I had time to think|I could see the other tabs}.'],
    [(f) => f.throws === 2, '{Again|Twice}? {You are enjoying this|I see how it is|We have a hobby now|Fine, I liked it too}.'],
    [(f) => f.throws === 2, 'Round two. {Better than the first|You are getting good|I kept my eyes open this time}.'],
    [(f) => (f.throws ?? 0) >= 3, "{That's|That makes} <n> {throws|flights}. {I'm starting a loyalty card|I should sell tickets|The floor and I are close now|My knees want a word}."],
    [(f) => (f.throws ?? 0) >= 3, 'Flight number <n>. {The crew is tired|Still no snacks|The floor says hi|We regret the turbulence}.'],
    [(f) => (f.throws ?? 0) >= 6, '<n> times. {Rough day? I listen well|Do you want to talk about it?|My lawyer is a stickman too|You must be waiting for something}.'],
    [(f) => (f.throws ?? 0) >= 6, '<n>. {I could do some work instead, you know|Somebody has a deadline, right?|I admire the dedication|Shall I open something for you?}'],
    [(f) => f.throws === 10, "Ten! {That one was free|Double digits. I'm honoured|You get a stickman for life}."],
    [late, "{It's late|It's the middle of the night}, and we are throwing stickmen. {Respect|No judgement|Bed after this one}."],
    [early, '{So early|Before breakfast}? {That woke me up|Better than coffee|Good morning to you too}.'],
    [(f) => f.day === 1, '{Monday|Mondays}, {right|huh}? {Throw me if it helps|I get it|I feel it too}.'],
    [(f) => f.day === 5, 'Friday {energy|mood}! {I felt that|Approved|Weekend, here I fly}.'],
    [(f) => !!f.name, '<name>! {I have a family of pixels|I trusted you|You throw like a champion|Next time, a warning}.'],
  ],
  moved: [
    "{Nice spot|Good spot|Lovely|Fancy}. {I'll stay here|I live here now|I could get used to this|The rent is fair, I hope}.",
    '{Good view|Great light|Quiet neighbours|More legroom} over here. {Thanks|I like it|Perfect}.',
    '{New home|New place|New corner}. {I should hang a picture|No boxes to carry, at least|Where do I put my hat?}.',
    '{Okay|Sure|Alright}, {here is good|this will do|this is me now}. {Call if you need me|I will be right here}.',
    '{Moving day|Change of scenery}? {Fine by me|I packed light|Good idea}.',
    [late, 'Good {corner|spot} for a nap. {You should try one too|Good night soon?}.'],
  ],
  learned: ["Got it. I'll do it that way from now on.", "Thanks, I'll remember that.", 'Good to know. {Saved|Noted}.', "{Noted|Learned}. {I'll do it that way|You are a good teacher}."],
  'device-fail': ["That didn't work. Is it switched on?", "It didn't react. Please ask me once more.", 'The device said no. Please check its plug.'],
  'device-offline': ["I can't reach it. Is it plugged in?", "It doesn't answer. Please check the plug.", 'It seems to be off. Please switch it on.'],
  'schedule-fire': ["It's time. {I'm starting now|Here I go}.", 'You planned this. Here I go.', 'Right on time. Starting now.'],
  'abuse-warn': ['Fair enough. Let me try to help.', "I hear you. I'm still on it.", "Okay. Let's get this fixed.", "{Ouch|Noted}. {Let's fix it together|Tell me what went wrong}."],
  apology: ['All good. {What do you need?|Where were we?}', 'No hard feelings. {Where were we?|What do you need?}', "It's fine. What's next?", '{Already forgotten|Forgiven}. What can I do?'],
  thanks: ["You're welcome.", '{Any time|Always}.', 'Glad {it|I} helped.', "My pleasure. {I'm here all day|I don't sleep much}.", '{Happy to|Of course}. {That one was fun|High five? Careful, thin arms}.', [(f) => !!f.name, "You're welcome, <name>."]],
} as const satisfies Record<string, readonly Pattern[]>;

const pick = <T>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)];
const INNER = /\{([^{}]*)\}/;
const tidy = (s: string) => s.replace(/([^!?.])$/, '$1.').replace(/([!?.])\.(?=\s|$)/g, '$1'); // "Where to?." when a choice brings its own mark
/** {a|b}: one of them, the inner ones first. */
export function expand(p: string): string {
  while (INNER.test(p)) p = p.replace(INNER, (_, list: string) => pick(list.split('|')));
  return tidy(p);
}
/** Every sentence a pattern can give. For the test, which reads them all. */
export function every(p: string): string[] {
  const m = INNER.exec(p);
  return m ? m[1].split('|').flatMap((x) => every(p.slice(0, m.index) + x + p.slice(m.index + m[0].length))) : [tidy(p)];
}

const used = new Map<string, Set<string>>(); // the patterns of a list that had their turn
const said: string[] = []; // his last sentences
/** One line from a list: a pattern that had no turn yet, best one that fits this moment, and no sentence he said lately. */
export function fresh(id: string, list: readonly Pattern[], f: Facts = {}): string {
  const fits = list.flatMap((p) => (typeof p === 'string' ? { text: p, now: false } : p[0](f) ? { text: p[1], now: true } : []));
  const seen = used.get(id) ?? new Set<string>();
  used.set(id, seen);
  let left = fits.filter((p) => !seen.has(p.text));
  if (!left.length) {
    const last = [...seen].at(-1);
    seen.clear();
    left = fits.length > 1 ? fits.filter((p) => p.text !== last) : fits;
  }
  const special = left.filter((p) => p.now);
  const p = pick(special.length && Math.random() < 0.7 ? special : left);
  seen.add(p.text);
  const fill = () => expand(p.text).replace('<n>', String(f.throws)).replace('<name>', f.name ?? '');
  let out = fill();
  for (let i = 0; i < 30 && said.includes(out); i++) out = fill();
  said.push(out);
  if (said.length > 150) said.shift();
  return out;
}
