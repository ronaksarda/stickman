// What the cloud brain never gets to see: card and account numbers, passwords, codes, keys, banking pages, private windows.
// All of it is found here, on this PC, before anything is sent. A number inside a photo or a scan cannot be found this way.

const luhn = (s: string) => {
  const d = s.replace(/\D/g, '');
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    const n = Number(d[d.length - 1 - i]) * (i % 2 ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
  }
  return sum % 10 === 0;
};
/** "DE89 ... 00 EUR 500": groups come off the end until the check passes. */
const ibanIn = (s: string): string | null => (s.length < 15 ? null : iban(s) ? s : ibanIn(s.slice(0, Math.max(0, s.lastIndexOf(' ')))));
const iban = (s: string) => {
  const t = s.replace(/\s/g, '').toUpperCase();
  if (t.length < 15 || t.length > 34) return false;
  let rest = 0;
  for (const c of t.slice(4) + t.slice(0, 4)) for (const d of String(parseInt(c, 36))) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
};

type Rule = { what: string; find: RegExp; /** the secret in what was found, or null when it is none. all = with the words around it */ take?: (s: string, all?: string) => string | null; code?: boolean };
// "password: string", "password: getValue('pw')" and "Forgot your password: click here" hold no password. Hidden, his next save wrote "[hidden password 2]" into the user's program.
const CODE_WORD = /^(?:string|number|boolean|bool|str|int|text|varchar|char|any|null|undefined|none|true|false|required|optional|click|see|forgotten|[a-z_$]+(?:\.[a-z_$]+)*\(\)?)[)\]}>.!?]*$/i;
// The group is the secret, the words around it stay. code = also looked for in program code, where "password: string" is no secret.
const RULES: Rule[] = [
  { what: 'key', code: true, find: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g },
  { what: 'key', code: true, find: /\b(?:sk-[\w-]{20,}|[sr]k_(?:live|test)_\w{10,}|AIza[\w-]{30,}|gh[pousr]_\w{30,}|github_pat_\w{30,}|AKIA[A-Z0-9]{16}|gsk_\w{20,}|xox[abprs]-[\w-]{10,}|(?<![\w-])eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,})/g },
  { what: 'account', code: true, find: /(?<![\w/.-])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{2,4}){3,8}(?![\w-])/g, take: ibanIn },
  { what: 'account', code: true, find: /(?<![\w/.-])[a-z]{2}\d{2}(?: ?[a-z]{4})?(?: ?\d{2,4}){3,8}(?![\w-])/g, take: ibanIn },
  { what: 'card', code: true, find: /(?<![\w/.-])(?:[2-6]\d{3}(?:[ \u00a0.-]?\d{4}){3}|3\d{3}[ \u00a0.-]?\d{6}[ \u00a0.-]?\d{5})(?![\w-])/g, take: (s) => (luhn(s) ? s : null) },
  { what: 'ID', find: /(?<![\w/=.-]|\d )(?:\d{3}-\d{2}-\d{4}|[2-9]\d{3} \d{4} \d{4}|[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z])(?![\w-]| \d)/g, take: (s) => (/^(?:20\d\d ?)+$/.test(s) ? null : s) },
  { what: 'ID', find: /\b(?:aadhaar|aadhar|ssn|pan)\b[^\d\n]{0,20}(\d{9,12})\b/gi },
  { what: 'account', find: /\b(?:account|a\/c|acct|konto)(?:[ -]?(?:number|no|nr|nummer))?\.?\s*(?:is|ist|[:#=])?\s*(\d[\d -]{6,20}\d)\b/gi },
  { what: 'password', find: /(?<![a-z])(?:password|passwort|kennwort|pw|key content|api[_-]?key|secret(?:[_-]?(?:access[_-]?)?key)?|(?:access|auth)[_-]?token|passcode|passphrase|pwd|cvv|cvc|otp|pin|(?:one[- ]time|verification|security|login|sign-?in|access)[ -](?:pass)?code)["']?[ \t]*(?:is|ist|[:=])\s*["']?([^\s"',;|]{3,64})/gi, take: (s, all = '') => (!CODE_WORD.test(s) && (/\d|[^\p{L}]/u.test(s) || /[:=][ \t]*["']?$/.test(all.slice(0, -s.length))) ? s : null) },
  // In a page he builds: "Password: tulip99", never "password: string". What comes back gets it back.
  { what: 'password', code: true, find: /(?<![a-z])(?:password|passwort|kennwort|passcode|pwd|pw)["']?[ \t]*(?:is|ist|[:=])\s*["']?([^\s"',;|<>()]{5,64})/gi, take: (s) => (/\d/.test(s) && /\p{L}/u.test(s) ? s : null) },
  { what: 'password', find: /(?<![a-z])(?:password|passwort|kennwort|passcode|passphrase|pwd|pw)(?:[ \t]+|[ \t]*\r?\n[ \t]*)([^\s"',;|]{5,64})(?!\S)/gi, take: (s) => (/\d/.test(s) && /\p{L}/u.test(s) ? s : null) },
  { what: 'code', find: /\b(?:cvv|cvc)2?[ \t]{1,3}(\d{3,4})\b|\bpin[ \t]{1,3}(\d{4})\b/gi },
  { what: 'ID', find: /\b(?:passport|reisepass)(?:[ -]?(?:number|no|nr|nummer))?\.?[ \t]*(?:is|ist|[:#=])?[ \t]*([A-Z0-9]{7,9})\b/gi, take: (s) => (/\d{4}/.test(s) ? s : null) },
  { what: 'code', find: /\botp\b[^\d\n]{0,30}(\d{4,8})\b/gi },
  { what: 'password', code: true, find: /:\/\/[^\s:/@]+:([^\s@/]{3,})@/g },
  { what: 'code', find: /(?<!\b(?:zip|pin|post|postal|area|country|error|status|exit|dress|bar|product) ?)\bcode\s*(?:is|:)\s*(\d{4,8})\b/gi },
  { what: 'code', find: /\b(\d{4,8}) (?:is|ist) (?:your|dein|ihr)\b[^.\n]{0,40}\b(?:code|otp|pin)\b/gi },
];

/** Every secret in a text, longest first. */
export function secretsIn(text: string, code = false): { what: string; value: string }[] {
  const out = new Map<string, string>();
  for (const r of RULES) {
    if (code && !r.code) continue;
    for (const m of text.matchAll(r.find)) {
      const found = m[1] ?? m[2] ?? m[0];
      const value = r.take ? r.take(found, m[0].slice(0, m[0].lastIndexOf(found) + found.length)) : found;
      if (value && !value.startsWith('[hidden') && !out.has(value)) out.set(value, r.what);
    }
  }
  return [...out].map(([value, what]) => ({ what, value })).sort((a, b) => b.value.length - a.value.length);
}

let theirs = new Set<string>(); // numbers the user put into the request themself: he may type those for them
export const givenByUser = (text: string) => void (theirs = new Set(secretsIn(text).filter((s) => s.what !== 'password' && s.what !== 'code').map((s) => s.value)));

/** Takes the secrets out, and puts back the ones that belong back. The brain only ever sees "[hidden card 1]". */
export function hider(code = false) {
  const names = new Map<string, string>();
  return {
    hide(text: string): string {
      for (const { what, value } of secretsIn(text, code)) if (!names.has(value)) names.set(value, `[hidden ${what} ${names.size + 1}]`);
      // Whole words only: the password "not" is no reason to change "nothing".
      for (const [value, name] of names) text = value.length > 99 ? text.replaceAll(value, name) : text.replace(new RegExp(`(?<![\\p{L}\\d])${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'gu'), () => name);
      return text;
    },
    back(text: string): string {
      for (const [value, name] of names) if (code || theirs.has(value)) text = text.replaceAll(name, () => value);
      return text;
    },
  };
}
/** For what is written down or said by another service: gone for good. */
export const hide = (text: string) => hider().hide(text).replace(/(\[hidden \w+) \d+\]/g, '$1]');

const PRIVATE = /incognito|in-?private|inkognito|private brows|privates? (?:fenster|surfen)|navigation priv|navegación privada|incógnit|anonim|anonyme? |navigazione (?:in incognito|anonima)|シークレット|गुप्त|无痕|無痕|시크릿|инкогнито|приватн|gizli/i;
/** The name Windows gives to a browser window. Chrome says "(Incognito)" there, Edge "[InPrivate]", Firefox "Private Browsing". */
export const isPrivateName = (name: string) => /\[InPrivate\]/i.test(name) || PRIVATE.test(/[^-—–]*$/.exec(name)?.[0] ?? name);

const BANKS =
  'paypal|venmo|cash\\.app|wise|revolut|monzo|n26|starling|chase|wellsfargo|bankofamerica|citi|citibank|capitalone|usbank|americanexpress|discover|hsbc|barclays|barclaycard|lloyds|natwest|santander|halifax|nationwide|sparkasse|commerzbank|ing|dkb|comdirect|postbank|volksbank|bnpparibas|creditagricole|hdfcbank|icicibank|onlinesbi|axisbank|kotak|idfcfirstbank|yesbank|paytm|phonepe|zerodha|groww|upstox|robinhood|coinbase|binance|kraken|fidelity|schwab|vanguard|etrade|tdbank|rbcroyalbank|scotiabank|commbank|westpac|anz|nab|dbs|ocbc|emiratesnbd|ally|pnc|truist|sofi|mercury|stripe|chime|regions|citizensbank|navyfederal|marcus|klarna|afterpay|skrill|payoneer|interactivebrokers|traderepublic|scalable|tsb|firstdirect|metrobank|rabobank|abnamro|bunq|nordea|seb|swedbank|bbva|caixabank|unicredit|intesasanpaolo|cibc|bmo|usaa|bankofbaroda|bankofindia|unionbankofindia|pnbindia|canarabank|indusind|federalbank|rblbank|sbi';
const BANK_HOST = new RegExp(`(?:^|\\.)(?:${BANKS})\\.[a-z.]{2,8}$|(?:^|[.-])(?:net|online|e|internet|my)?-?bank(?:ing|en)?(?=[.-])|(?<!food|data|blood|world|time|phone|power|image|photo|test|question|word)bank\\.[a-z.]{2,8}$`, 'i');
const BANK_TITLE = /\b(?:net ?banking|(?:online|internet|mobile|personal)[ -]?banking|bank (?:account|statement)s?|account (?:overview|summary|statement|balance)|transaction history|recent transactions|kontostand|umsätze|wells fargo|bank of america|chase online|capital one|(?:hdfc|icici|axis|yes|kotak mahindra|deutsche|td|us|ally|metro) bank\b|\bnetbanking|(?:paypal|venmo|revolut|monzo|coinbase|robinhood|zerodha|kite|groww)(?: - |: |$))/i;
// Password managers in a browser, on their own page and built into the browser itself.
const VAULT_PAGE = /^(?:https?:\/\/)?(?:[\w-]+\.)*(?:vault\.bitwarden\.(?:com|eu)|passwords\.google\.com|1password\.(?:com|eu|ca)|lastpass\.com|app\.dashlane\.com|pass\.proton\.me|keepersecurity\.(?:com|eu|com\.au)|app\.nordpass\.com)(?::\d+)?(?:[/?#]|$)|^(?:edge|chrome|brave|opera|vivaldi|about):\/*(?:password-manager|wallet|logins|settings\/(?:passwords|autofill))/i;
/** Banking, payment, broker and password manager pages, by the words in the title or the address. */
export function isMoneyPage(title: string, address = ''): boolean {
  if (BANK_TITLE.test(title) && !/wikipedia|youtube|spotify|netflix|google (?:search|ads|docs)|github/i.test(title)) return true;
  if (VAULT_PAGE.test(address.trim()) || /^(?:google|microsoft) password manager\b/i.test(title)) return true;
  const host = /^(?:https?:\/\/)?([\w.-]+\.[a-z]{2,})(?::\d+)?(?:[/?#]|$)/i.exec(address.trim())?.[1];
  return !!host && !/^(?:docs|support|help|developers?|blog|status|community)\./i.test(host) && BANK_HOST.test(host);
}

const LEDGER = [/\b(?:opening|closing|available|running) balance\b/i, /\baccount (?:number|no\b|statement|holder)/i, /\bstatement (?:period|date|of account)\b/i, /\b(?:iban|ifsc|sort code|swift|routing number)\b/i, /\bwithdrawals?\b/i, /\bdeposits?\b/i, /\bkontoauszug\b/i, /\b(?:debit|credit)\b[^\n]{0,300}?\bbalance\b/i];
/** A bank statement in a file. Two signs, so that one word in a letter does not count. */
export const isStatement = (text: string) => LEDGER.filter((r) => r.test(text)).length >= 2;

export type Box = { x: number; y: number; width: number; height: number };
/** What is left of a box after another one is laid on top. */
export function minus(a: Box, b: Box): Box[] {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y), x2 = Math.min(a.x + a.width, b.x + b.width), y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x1 >= x2 || y1 >= y2) return [a];
  return [
    { x: a.x, y: a.y, width: a.width, height: y1 - a.y },
    { x: a.x, y: y2, width: a.width, height: a.y + a.height - y2 },
    { x: a.x, y: y1, width: x1 - a.x, height: y2 - y1 },
    { x: x2, y: y1, width: a.x + a.width - x2, height: y2 - y1 },
  ].filter((r) => r.width > 0 && r.height > 0);
}

/** Paint boxes black in a raw picture (4 bytes for each pixel). */
export function blacken(pixels: Buffer, width: number, height: number, boxes: Box[]) {
  for (const b of boxes) {
    const x1 = Math.max(0, Math.floor(b.x)), x2 = Math.min(width, Math.ceil(b.x + b.width));
    for (let y = Math.max(0, Math.floor(b.y)); x2 > x1 && y < Math.min(height, Math.ceil(b.y + b.height)); y++)
      for (let i = (y * width + x1) * 4; i < (y * width + x2) * 4; i += 4) pixels.writeUInt32LE(0xff000000, i);
  }
  return pixels;
}
