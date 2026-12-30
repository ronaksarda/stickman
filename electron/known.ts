// What he knows by himself: sums, units, dates, capitals, Windows keys, jokes. No AI, no internet, a few kilobytes, an answer at once.
// Strict on purpose: the whole sentence has to fit. Anything else is null and goes to the AI, which knows more.
import { fresh } from './lines';

const num = (n: number) => Number(n.toPrecision(12)).toLocaleString('en', { maximumFractionDigits: Math.abs(n) < 1 ? 6 : 4 });

/** 2 + 3 * (4 - 1), 15% of 240, 7 squared. Null: not a sum. Reads it itself, nothing in it is ever run as code. */
export function sum(text: string): number | null {
  const s = text
    .replace(/(\d),(?=\d{2,3}(?:\D|$))/g, '$1') // 1,234 and 1,00,000
    .replace(/\bplus\b/g, '+').replace(/\bminus\b/g, '-').replace(/\b(?:times|multiplied by)\b|[x×]/g, '*').replace(/\b(?:divided by|over)\b|÷/g, '/')
    .replace(/(?:%|\bpercent\b) of\b/g, '/100*').replace(/\bsquared\b/g, '^2').replace(/\bcubed\b/g, '^3').replace(/\bto the power of\b/g, '^')
    .replace(/\bsquare root of (\d+(?:\.\d+)?)/g, '($1^0.5)').replace(/\s+/g, '');
  if (!/^[\d.+\-*/^()]+$/.test(s) || !/\d/.test(s) || s.length > 200) return null;
  let i = 0;
  const atom = (): number => {
    if (s[i] === '-') return i++, -power();
    if (s[i] === '(') {
      i++;
      const v = add();
      return s[i++] === ')' ? v : NaN;
    }
    const m = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(s.slice(i));
    if (!m) return NaN;
    i += m[0].length;
    return Number(m[0]);
  };
  const power = (): number => {
    const v = atom();
    return s[i] === '^' ? (i++, v ** power()) : v;
  };
  const mul = (): number => {
    let v = power();
    while (s[i] === '*' || s[i] === '/') v = s[i++] === '*' ? v * power() : v / power();
    return v;
  };
  const add = (): number => {
    let v = mul();
    while (s[i] === '+' || s[i] === '-') v = s[i++] === '+' ? v + mul() : v - mul();
    return v;
  };
  const v = add();
  return i === s.length && !Number.isNaN(v) ? v : null;
}

// Each group in its smallest common measure: metres, grams, litres, seconds, km/h.
const UNITS: Record<string, number>[] = [
  { mm: 0.001, millimeter: 0.001, millimetre: 0.001, cm: 0.01, centimeter: 0.01, centimetre: 0.01, m: 1, meter: 1, metre: 1, km: 1000, kilometer: 1000, kilometre: 1000, inch: 0.0254, inches: 0.0254, foot: 0.3048, feet: 0.3048, ft: 0.3048, yard: 0.9144, mile: 1609.344 },
  { mg: 0.001, milligram: 0.001, g: 1, gram: 1, kg: 1000, kilo: 1000, kilogram: 1000, oz: 28.349523125, ounce: 28.349523125, lb: 453.59237, lbs: 453.59237, pound: 453.59237, tonne: 1e6 },
  { ml: 0.001, milliliter: 0.001, millilitre: 0.001, l: 1, liter: 1, litre: 1 },
  { second: 1, sec: 1, minute: 60, min: 60, hour: 3600, hr: 3600, day: 86400, week: 604800 },
  { kb: 1, kilobyte: 1, mb: 1024, megabyte: 1024, gb: 1024 ** 2, gigabyte: 1024 ** 2, tb: 1024 ** 3, terabyte: 1024 ** 3 }, // as Windows counts
  { kmh: 1, 'km/h': 1, kph: 1, mph: 1.609344 },
];
const unit = (u: string) => {
  for (const g of UNITS) for (const k of [u, u.replace(/s$/, '')]) if (Object.hasOwn(g, k)) return { g, size: g[k] };
  return null;
};
function convert(n: number, from: string, to: string): number | null {
  const t = [from, to].map((u) => (/^(?:degrees? )?(c|f)(?:elsius|ahrenheit)?$/.exec(u) ?? [])[1]);
  if (t[0] && t[1]) return t[0] === t[1] ? n : t[0] === 'c' ? (n * 9) / 5 + 32 : ((n - 32) * 5) / 9;
  const [a, b] = [unit(from), unit(to)];
  return a && b && a.g === b.g ? (n * a.size) / b.size : null;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAYS: Record<string, [number, number]> = { christmas: [25, 11], 'new year': [1, 0], "new year's": [1, 0], "new year's day": [1, 0], halloween: [31, 9], "valentine's day": [14, 1], 'republic day': [26, 0], 'independence day': [15, 7] };
function daysUntil(what: string, now: Date): string | null {
  const m = /^(?:the )?(\d{1,2})(?:st|nd|rd|th)?(?: of)? ([a-z]{3,9})$/.exec(what) ?? /^([a-z]{3,9}) (\d{1,2})(?:st|nd|rd|th)?$/.exec(what);
  const word = m && (/\d/.test(m[1]) ? m[2] : m[1]);
  const month = word ? MONTHS.findIndex((x) => x.startsWith(word)) : -1;
  const d = DAYS[what] ?? (m && month >= 0 ? [Number(/\d/.test(m[1]) ? m[1] : m[2]), month] : null);
  if (!d) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const at = new Date(now.getFullYear(), d[1], d[0]);
  if (at.getMonth() !== d[1]) return null; // 31 February
  if (at < today) at.setFullYear(at.getFullYear() + 1);
  const n = Math.round((at.getTime() - today.getTime()) / 86_400_000);
  const day = at.toLocaleDateString('en', { weekday: 'long' });
  return n === 0 ? "That's today." : n === 1 ? `Tomorrow, a ${day}.` : `${n} days. It's on a ${day}.`;
}

// Country or Indian state, then its capital. Where people argue about it, it is not in here: the AI can explain that.
const CAPITALS = new Map(
  `Afghanistan Kabul|Albania Tirana|Algeria Algiers|Angola Luanda|Argentina Buenos_Aires|Armenia Yerevan|Australia Canberra|Austria Vienna|Azerbaijan Baku|Bahrain Manama|Bangladesh Dhaka|Belarus Minsk|Belgium Brussels|Belize Belmopan|Bhutan Thimphu|Bosnia_and_Herzegovina Sarajevo|Botswana Gaborone|Brazil Brasília|Bulgaria Sofia|Burkina_Faso Ouagadougou|Cambodia Phnom_Penh|Cameroon Yaoundé|Canada Ottawa|Chad N'Djamena|Chile Santiago|China Beijing|Colombia Bogotá|Costa_Rica San_José|Croatia Zagreb|Cuba Havana|Cyprus Nicosia|Czech_Republic Prague|Czechia Prague|Denmark Copenhagen|Ecuador Quito|Egypt Cairo|El_Salvador San_Salvador|England London|Eritrea Asmara|Estonia Tallinn|Ethiopia Addis_Ababa|Fiji Suva|Finland Helsinki|France Paris|Gabon Libreville|Germany Berlin|Ghana Accra|Greece Athens|Guatemala Guatemala_City|Guinea Conakry|Guyana Georgetown|Haiti Port-au-Prince|Honduras Tegucigalpa|Hungary Budapest|Iceland Reykjavik|India New_Delhi|Iran Tehran|Iraq Baghdad|Ireland Dublin|Italy Rome|Jamaica Kingston|Japan Tokyo|Jordan Amman|Kazakhstan Astana|Kenya Nairobi|Kuwait Kuwait_City|Kyrgyzstan Bishkek|Laos Vientiane|Latvia Riga|Lebanon Beirut|Liberia Monrovia|Libya Tripoli|Lithuania Vilnius|Luxembourg Luxembourg|Madagascar Antananarivo|Malawi Lilongwe|Malaysia Kuala_Lumpur|Maldives Malé|Mali Bamako|Malta Valletta|Mauritius Port_Louis|Mexico Mexico_City|Moldova Chișinău|Mongolia Ulaanbaatar|Montenegro Podgorica|Morocco Rabat|Mozambique Maputo|Namibia Windhoek|Nepal Kathmandu|Netherlands Amsterdam|New_Zealand Wellington|Nicaragua Managua|Niger Niamey|Nigeria Abuja|North_Korea Pyongyang|North_Macedonia Skopje|Northern_Ireland Belfast|Norway Oslo|Oman Muscat|Pakistan Islamabad|Panama Panama_City|Papua_New_Guinea Port_Moresby|Paraguay Asunción|Peru Lima|Philippines Manila|Poland Warsaw|Portugal Lisbon|Qatar Doha|Romania Bucharest|Russia Moscow|Rwanda Kigali|Saudi_Arabia Riyadh|Scotland Edinburgh|Senegal Dakar|Serbia Belgrade|Seychelles Victoria|Sierra_Leone Freetown|Slovakia Bratislava|Slovenia Ljubljana|Somalia Mogadishu|South_Korea Seoul|South_Sudan Juba|Spain Madrid|Sudan Khartoum|Suriname Paramaribo|Sweden Stockholm|Switzerland Bern|Syria Damascus|Tajikistan Dushanbe|Thailand Bangkok|Togo Lomé|Tunisia Tunis|Turkey Ankara|Uganda Kampala|Ukraine Kyiv|United_Arab_Emirates Abu_Dhabi|UAE Abu_Dhabi|United_Kingdom London|UK London|United_States Washington,_D.C.|USA Washington,_D.C.|Uruguay Montevideo|Uzbekistan Tashkent|Venezuela Caracas|Vietnam Hanoi|Wales Cardiff|Yemen Sanaa|Zambia Lusaka|Zimbabwe Harare|Assam Dispur|Bihar Patna|Chhattisgarh Raipur|Goa Panaji|Gujarat Gandhinagar|Haryana Chandigarh|Jharkhand Ranchi|Karnataka Bengaluru|Kerala Thiruvananthapuram|Madhya_Pradesh Bhopal|Maharashtra Mumbai|Manipur Imphal|Meghalaya Shillong|Mizoram Aizawl|Nagaland Kohima|Odisha Bhubaneswar|Punjab Chandigarh|Rajasthan Jaipur|Sikkim Gangtok|Tamil_Nadu Chennai|Telangana Hyderabad|Tripura Agartala|Uttar_Pradesh Lucknow|West_Bengal Kolkata`
    .split('|')
    .map((x) => x.split(' ').map((w) => w.replaceAll('_', ' ')) as [string, string])
    .map(([a, b]) => [a.toLowerCase(), b]),
);

// What people ask a friend about their own PC. The pattern has to fit all that comes after "how do I" or "shortcut for".
const KEYS: [RegExp, string][] = [
  [/(?:take|make|do|get|capture) (?:a )?(?:screen ?shots?|snip)(?: of (?:a )?part.*)?|screen ?shots?/, 'Press Win + Shift + S and drag over what you want. Then paste it anywhere with Ctrl + V.'],
  [/(?:take|make|get|capture) (?:a )?(?:screen ?shot of )?(?:the|my) (?:whole|full|entire) screen|full screen ?shot/, 'Press Win + PrtSc. The picture lands in Pictures, in the folder Screenshots.'],
  [/(?:copy|copying)(?: (?:it|text|something|a file))?/, 'Mark it, then press Ctrl + C.'],
  [/(?:paste|pasting)(?: (?:it|text|something))?/, 'Press Ctrl + V.'],
  [/paste (?:text )?without (?:the )?(?:formatting|format|style)|paste (?:as )?plain text/, 'Press Ctrl + Shift + V. Most apps know it.'],
  [/(?:see|open|find|get|use) (?:my |the )?clipboard(?: history)?|clipboard history|see (?:what|everything) i copied/, 'Press Win + V. It shows the last things you copied.'],
  [/undo(?: (?:it|that|something|a mistake))?/, 'Press Ctrl + Z.'],
  [/redo(?: (?:it|that|something))?/, 'Press Ctrl + Y. In some apps it is Ctrl + Shift + Z.'],
  [/(?:type|add|insert|use|get|open) (?:an? |the )?emojis?(?: (?:menu|picker|panel|keyboard))?|emojis?/, 'Press Win and the full stop key. Then pick one or type its name.'],
  [/(?:open|start) (?:the )?task manager|task manager/, 'Press Ctrl + Shift + Esc.'],
  [/(?:close|kill|end|quit) (?:a|an|the|my) (?:frozen|stuck|hanging|unresponsive) (?:app|program|window)|force (?:close|quit)(?: (?:an?|the) (?:app|program))?/, 'Press Ctrl + Shift + Esc, click the stuck app, then End task. What was not saved in it is lost.'],
  [/(?:show|see|go to) (?:the |my )?desktop|(?:minimi[sz]e|hide) (?:all|everything|all (?:the |my )?windows)/, 'Press Win + D. The same keys bring everything back.'],
  [/(?:put|have|place) (?:two|2) (?:windows|apps) (?:side by side|next to each other)|(?:split|divide) (?:the |my )?screen|split screen|snap (?:a )?windows?/, 'Click one window and press Win + Left arrow. Then pick the other one for the right side.'],
  [/switch (?:between )?(?:apps|windows|programs)/, 'Hold Alt and press Tab until the right one is marked.'],
  [/(?:make|open|add|create|get) (?:a )?(?:new |second |another )?(?:virtual )?desktop|(?:virtual|second) desktop/, 'Press Win + Ctrl + D. Move between them with Win + Ctrl + Left or Right.'],
  [/(?:re ?open|restore|get back|bring back) (?:a |the |my )?(?:last )?(?:closed )?tabs?(?: (?:i|that i) (?:just )?closed)?/, 'Press Ctrl + Shift + T in your browser.'],
  [/(?:find|search(?: for)?) (?:a )?(?:word|text|something) (?:on|in) (?:a |the |this )?(?:page|website|document|pdf)/, 'Press Ctrl + F and type the word.'],
  [/(?:make (?:the )?(?:text|page|letters) (?:bigger|larger)|zoom in)(?: (?:on|in) (?:a |the |this )?(?:page|website|browser))?/, 'Press Ctrl and plus. Ctrl and zero brings it back.'],
  [/(?:make (?:the )?(?:text|page|letters) smaller|zoom out)(?: (?:on|in) (?:a |the |this )?(?:page|website|browser))?/, 'Press Ctrl and minus. Ctrl and zero brings it back.'],
  [/rename (?:a |the |my )?(?:file|folder)s?|renam(?:e|ing)/, 'Click it once and press F2.'],
  [/select (?:all|everything)(?: (?:the )?(?:files|text))?/, 'Press Ctrl + A.'],
  [/(?:select|mark) (?:several|multiple|many|more than one) (?:files|things|items|folders)/, 'Hold Ctrl and click each one. For a whole row, click the first, hold Shift, click the last.'],
  [/print(?: (?:a |the |this )?(?:page|document|file|something))?/, 'Press Ctrl + P.'],
  [/save(?: (?:a |the |this |my )?(?:page|document|file|work))?/, 'Press Ctrl + S.'],
  [/(?:go|make|get) (?:it )?(?:to |into )?full ?screen|full ?screen/, 'Press F11 in a browser. In a video, press F.'],
  [/(?:open|find|get to|go to) (?:the |my )?(?:windows )?settings|(?:windows )?settings/, 'Press Win + I.'],
  [/open (?:the |my )?(?:file )?explorer|(?:file )?explorer/, 'Press Win + E.'],
  [/(?:type|write|dictate) with my voice|(?:use |start )?(?:dictation|voice typing)|dictate(?: text)?/, 'Click where the text should go and press Win + H. Or just tell me what to write.'],
  [/(?:connect|use|add|set up) (?:a |the |my )?(?:second|other|external|another) (?:screen|monitor|display)|(?:show|put) (?:my )?screen on (?:a |the )?(?:projector|tv|other screen)/, 'Plug it in, then press Win + P and choose Extend or Duplicate.'],
  [/(?:make|create|add) (?:a )?new folder|new folder/, 'Press Ctrl + Shift + N in the folder where you want it.'],
  [/close (?:a|an|the|this) (?:window|app|program)/, 'Press Alt + F4. For a single tab, Ctrl + W.'],
  [/lock (?:the |my )?(?:pc|computer|laptop|screen)/, 'Press Win + L. Or tell me: lock the PC.'],
  [/(?:change|switch) (?:the |my )?(?:keyboard|typing|input) (?:language|layout)/, 'Press Win + Space. New languages go in Settings, Time & language.'],
  [/(?:fix|reset|restart) (?:a |the |my )?(?:black screen|graphics|graphics driver|screen driver)/, 'Press Win + Ctrl + Shift + B. The screen blinks once and starts afresh.'],
  [/(?:record|film) (?:the |my )?screen|screen record(?:ing)?/, 'Press Win + Alt + R to start, and again to stop. The video lands in Videos, in Captures.'],
  [/(?:free|clear)(?: up)? (?:some )?(?:disk |storage )?space|(?:see|find out) what (?:is )?(?:using|taking)(?: up)? (?:my |all the )?(?:disk )?space/, 'Settings, System, Storage shows what takes the room. Temporary files are the easy win.'],
  [/(?:see|check|find) how much (?:disk |storage )?space (?:i have|is left|i have left)/, 'Press Win + E and click This PC. Every drive shows what is free.'],
];

// What people ask before they trust him. True without any AI, so it is answered without one.
const ABOUT: [RegExp, string][] = [
  // Only about him. "Is this safe?" is about what they see, maybe a trick: then he has to look (policy.ts, doubts).
  [/(?:is|are) (?:you|stick) (?:really )?(?:safe|secure|dangerous|a virus|spyware)(?: to use)?|can i trust you/, 'I ask before I send, buy, delete, install or run something. I hide passwords, private windows and the bank pages I know from the AI. Everything that leaves this PC is listed in my menu, under What leaves this machine.'],
  [/what (?:leaves|goes out of|do you send from) (?:my|this|the) (?:pc|computer|machine|laptop)|(?:do|are) you (?:spy(?:ing)?|record(?:ing)?|watch(?:ing)?|listen(?:ing)?)(?: (?:on|to))?(?: me)?(?: all the time| always)?|where does my data go|(?:do|does|will|can) (?:my|these|those|the|any) [\w ]{2,30} (?:leave|go out of|get out of|stay on|get sent|go to google|go online)(?: (?:this|my|the) (?:pc|computer|machine|laptop))?|who (?:can )?sees? my (?:files|data|screen|documents|invoices)|(?:do|are|does) (?:you|google|the ai|anyone|anybody|someone|other people|anything|something) (?:really |ever |all |also )?(?:send|sending|upload|uploading|share|sharing|sell|selling|store|storing|save|saving|collect|collecting|read|reading|see|seeing|get|keep|keeping|leave|leaving)(?: (?:any of |all )?(?:my|our|the|this) (?:\w+ )?(?:data|files?|photos?|pictures|documents?|invoices|information|stuff|things|screen|voice)| (?:this|my|the) (?:pc|computer|laptop))(?: (?:to|in|on|with|anywhere|online|somewhere|away|from)[\w ]{0,30})?|(?:can|could) (?:google|the ai|anyone|anybody|someone|other people) (?:read|see|get|access) my (?:data|files?|photos?|pictures|documents?|invoices|information|stuff|things|screen|voice)|(?:is|are) my (?:\w+ )?(?:data|files?|photos?|pictures|documents?|invoices|information|stuff|things|screen|voice) (?:really |all )?(?:(?:private|safe|secure|protected)(?: (?:here|with you|on this (?:pc|computer|laptop)))?|(?:uploaded|sent|shared|stored|leaving|staying) (?:to|any|some|on|in|here|online|this|the|my)[\w ]{0,30})|where do my (?:data|files?|photos?|pictures|documents?|invoices|information|stuff|things|screen|voice) go(?: to)?|(?:do|does|will) my (?:data|files?|photos?|pictures|documents?|invoices|information|stuff|things|screen|voice) (?:go|get|stay)(?: (?:to|sent|on|in|into|onto|uploaded|online))[\w ]{0,25}|(?:kya )?(?:meri|mera|mere) (?:data|files?|photos?|pictures|documents?|invoices|information|stuff|things|screen|voice) (?:kahin |kahi )?(?:bahar|internet|google|online|safe|private|kahan|kaha)[\w ]{0,20}/, 'What you ask me, and what I say, goes to the AI you chose, and so do the file names and the parts of files I need for it. On the free plan of Google, people there may read it. A picture of the screen only when you ask about it, or while I work in an app for you. There is no server of mine. The full list: right-click me, What leaves this machine.'],
  [/(?:what (?:do you|does it|does this) cost|how much (?:do you|does (?:it|this)) cost|are you free|is (?:it|this) free|(?:iska |is ka )?(?:kitna|kya) (?:paisa|paise|kharcha|cost)(?: lagega| lagta hai| hai)?)/, 'I am free. You bring your own AI key, and the free one from Google is enough to start. It has a daily limit.'],
  [/who (?:made|built|created) you/, 'One person with a pen and a lot of patience. My code is open: github.com/ronaksarda/stickman.'],
  [/(?:how (?:do|can) i (?:stop|quit|close|uninstall|remove|delete|get rid of) you|how do you stop)/, 'Ctrl + Alt + X stops what I do. Right-click me and Quit sends me home. To remove me: Windows settings, Apps, Installed apps, Stick.'],
  [/(?:what(?:'?s| is)(?: in)?|show(?: me)?|open|read|print)(?: (?:my|the|this))? (?:file )?(?:\S*\.env|id_rsa|\S+\.pem)(?: file)?/, 'That file holds keys, so I do not read it. That way it can not leave this PC.'],
];

const JOKES = [
  'I would tell you a joke about my belly, but I am a stickman.',
  'Why did the computer go to the doctor? It had a virus.',
  'I tried yoga. Nobody could tell when I started.',
  'Why do programmers mix up Halloween and Christmas? Because Oct 31 equals Dec 25.',
  'My diet is simple. I am one line and I stay one line.',
  'Why was the cell phone wearing glasses? It lost its contacts.',
  'I asked the recycle bin how it felt. It said: empty.',
  'There are 10 kinds of people: those who know binary and those who do not.',
  'Parallel lines have so much in common. A pity they never meet.',
  'I went to a gym once. They used me as a coat rack.',
  'Why did the spreadsheet break up? Too many cells, no space.',
  'What do you call a stickman in the rain? Still a stickman, but in pen it gets sad.',
  'My password is the last eight digits of pi. Good luck.',
  'I have a joke about UDP, but you may not get it.',
  'Why did the picture go to jail? It was framed.',
  'I used to be a circle. Then I grew up, and out came the legs.',
  'How do trees get online? They log in.',
  'Why are ghosts bad liars? You can see right through them.',
  'I am reading a book about glue. I cannot put it down.',
  'Your keyboard and I have a lot in common. We both get tired of the space.',
  'Why did the scarecrow get a prize? He was outstanding in his field.',
  'I once had a shadow. We were equally thin.',
  'What does a cloud wear under its trousers? Thunderwear.',
  'I told the printer a joke. It jammed.',
];
const FACTS = [
  'Octopuses have three hearts. I have none, and I still like you.',
  'Honey hardly ever spoils. Jars from old Egypt were still good.',
  'Bananas are berries. Strawberries are not. Nobody asked me.',
  'A day on Venus is longer than its year.',
  'The dot over an i has a name: tittle.',
  'Wombats make cube shaped droppings. Nature has a sense of humour.',
  'Sharks are older than trees.',
  'Scotland has the unicorn as its national animal.',
  'The Eiffel Tower grows by some centimetres in a hot summer.',
  'The first computer mouse was made of wood.',
  'Oxford University is older than the Aztec capital.',
  'A shrimp has its heart in its head.',
  'Sea otters hold hands when they sleep, so they do not drift apart.',
  'Hot water makes a different sound than cold water when you pour it.',
  'Bluetooth is named after a Viking king, Harald Bluetooth.',
  'Chess was born in India, some 1,500 years ago.',
  'The zero as a number was worked out in India.',
  'A group of flamingos is called a flamboyance.',
  'Your PC counts time from 1 January 1601. Windows does, really.',
  'Butterflies taste with their feet.',
];

const HANDS = ['rock', 'paper', 'scissors'];
let lastFun: 'joke' | 'fact' | null = null;
let funAt = 0;

/** His own answer, or null when it is one for the AI. Several in one breath count too, when he knows every one of them. */
export function known(text: string, now = new Date()): string | null {
  const one = answer(text, now);
  if (one) return one;
  const parts = text.split(/\s*(?:,|;|\band then\b|\band\b|\bthen\b|\baur\b|[?!.](?=\s))\s*/i).filter(Boolean);
  if (parts.length < 2 || parts.length > 4) return null;
  // Together with a question about him ("Is this safe? Do my files leave the PC?") it is about him too.
  const all = parts.map((p) => answer(/^\s*is (?:this|it) safe\s*$/i.test(p) ? 'are you safe' : p, now));
  return all.every(Boolean) ? all.join(' ') : null;
}

function answer(text: string, now: Date): string | null {
  if (text.length > 120) return null;
  const t = text.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim().replace(/^(?:(?:hey|hi|ok|okay|so|and|please|stick|couch|can you|could you|tell me quickly)[ ,]+)+/, '').replace(/(?: please| for me)?[\s?!.=]*$/, '');
  if (!t) return null;

  // sums: "12*34", "what is 15% of 240". A date or "24/7" is no sum.
  const asked = /^(?:what(?:'?s| is)|how much is|calculate|work out|solve|compute) (.+)$/.exec(t);
  const coin = /[£$€₹]/.exec(t)?.[0] ?? '';
  const s = (asked?.[1] ?? t).replace(/[£$€₹] ?/g, '');
  if (asked ? /\d.*(?:[+\-*/^x×÷%]|plus|minus|times|multiplied|divided|over|percent|squared|cubed|power).*|square root of \d/.test(s) : /^[\d\s.,()]+(?:[+*x×÷^]|% of)[\d\s.,()+\-*/x×÷^]+$|^[\d.,]+(?: [-+*/] [\d.,]+)+$/.test(s)) {
    const v = sum(s);
    if (v !== null && Number.isFinite(v) && (coin || /\d\.\d\d(?!\d)/.test(s))) return `${coin}${v.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`; // money
    if (v !== null) return Number.isFinite(v) ? `${num(v)}.` : "That one has no answer. Nobody can divide by zero, not even me.";
  }

  // units: "5 miles in km", "convert 100 f to c", "how many cm are in 5 inches"
  const u = /^(?:convert |what(?:'?s| is) |how much is )?(-?\d+(?:\.\d+)?) ?(?:°|degrees? )?([a-z/]+) (?:to|in|into) (?:degrees? )?([a-z/]+)$/.exec(t);
  const h = u ? null : /^how many ([a-z/]+) (?:are |is )?(?:there )?(?:in )?(-?\d+(?:\.\d+)?|an?|one) ([a-z/]+)$/.exec(t);
  const c = u ? { n: Number(u[1]), from: u[2], to: u[3] } : h ? { n: /\d/.test(h[2]) ? Number(h[2]) : 1, from: h[3], to: h[1] } : null;
  if (c) {
    const v = convert(c.n, c.from, c.to);
    if (v !== null) return `${num(Number(v.toFixed(Math.abs(v) < 1 ? 4 : 2)))} ${c.to}.`;
  }

  const until = /^(?:how many days|how long)(?: is it| are there| are left)?(?: until| till| to| before) (.+)$/.exec(t);
  if (until) return daysUntil(until[1], now);

  const cap = /^(?:what(?:'?s| is) )?(?:the )?capital(?: city)? (?:of|for) (?:the )?(.+)$/.exec(t);
  if (cap) return CAPITALS.has(cap[1]) ? `${CAPITALS.get(cap[1])}.`.replace('..', '.') : null;

  for (const [re, say] of ABOUT) if (new RegExp(`^(?:${re.source})$`).test(t)) return say;

  const how = /^(?:how (?:do|can|could|would) (?:i|you|we)|how to|what(?:'?s| is| are) the (?:keyboard )?(?:shortcuts?|keys?)(?: combination)? (?:for|to)|(?:keyboard )?shortcuts? (?:for|to)) (.+?)(?: (?:on|in) (?:windows(?: 1[01])?|(?:my|this|a|the) (?:pc|computer|laptop)))?$/.exec(t);
  if (how) for (const [re, say] of KEYS) if (new RegExp(`^(?:${re.source})$`).test(how[1])) return say;

  // play
  const again = /^(?:(?:tell me )?(?:another|one more)(?: one)?|again|more)$/.test(t) && now.getTime() - funAt < 5 * 60_000 ? lastFun : null;
  const fun = /^(?:tell me |say |know |do you know |got )?(?:a |any |another |some |one more )?(?:good |funny |new )?jokes?$|^(?:make me laugh|say something funny|cheer me up|(?:koi |ek |ek aur )?(?:accha |acha |mast )?(?:joke|chutkula) (?:suna|sunao|suna do|sunaao|bata|batao)(?: na)?(?: (?:bhai|yaar))?)$/.test(t) ? 'joke' : /^(?:tell me |give me |say )?(?:a |another |some |one more )?(?:fun |random |interesting |cool )?(?:facts?|something interesting)$/.test(t) ? 'fact' : again;
  if (fun) {
    (lastFun = fun), (funAt = now.getTime());
    return fresh(fun, fun === 'joke' ? JOKES : FACTS);
  }
  if (/^(?:flip|toss)(?: me)? a coin$|^heads or tails$/.test(t)) return fresh('coin', [`{It's|I got} ${Math.random() < 0.5 ? 'heads' : 'tails'}.`]);
  if (/^(?:roll|throw)(?: me)? (?:a |the )?(?:dice|die)$/.test(t)) return `A ${1 + Math.floor(Math.random() * 6)}.`;
  const r = /^(?:pick|choose|give me|say)(?: a| any)?(?: random)? number (?:between|from) (\d{1,9}) (?:and|to) (\d{1,9})$/.exec(t);
  if (r) {
    const [a, b] = [Number(r[1]), Number(r[2])].sort((x, y) => x - y);
    return `${a + Math.floor(Math.random() * (b - a + 1))}.`;
  }
  if (/^(?:(?:let'?s |can we |want to )?play )?rock,? paper,? (?:and |or )?scissors$/.test(t)) return 'I am ready. Say rock, paper or scissors.';
  const mine = HANDS.indexOf(t);
  if (mine >= 0) {
    const his = Math.floor(Math.random() * 3);
    const end = (mine - his + 3) % 3;
    return `${HANDS[his][0].toUpperCase()}${HANDS[his].slice(1)}. ${fresh(`hand${end}`, [['{A draw|Same}. {Great minds|Once more?}'], ['{You win|Yours}. {I want a rematch|My hands are only lines}.'], ['{I win|Mine}. {I practise at night|Once more?}']][end])}`;
  }
  return null;
}
