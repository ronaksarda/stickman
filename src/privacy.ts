// "What leaves this machine": the table on the privacy page and in setup.
export const PRIVACY: [data: string, goesTo: string, when: string][] = [
  ['Your voice', 'ElevenLabs speech-to-text. Groq or Google Gemini instead, when you have no ElevenLabs key or it does not answer', 'While you speak a request, from just before your first word to the end, only while "Use voice" is on. A small model on this PC decides when that is. Never written to disk.'],
  ['What the microphone hears while he waits for "hey stick"', 'Nowhere: Windows checks it on this PC', 'Only if you turned that on. When it thinks it heard the two words, that one sentence goes to the same service as your voice. Not kept.'],
  ['Your request text, date, taste profile, last turns', 'Gemma on local Ollama', 'Every request in the default local mode. Stays on this machine.'],
  ['File names, folders, dates, snippets, extracted file text', 'Gemma on local Ollama', 'When a plan or an answer needs them, in local mode. Stays on this machine.'],
  ['Your request text, date, taste profile, last turns', 'Gemma via the Gemini API', 'Every request, only if you chose the cloud brain.'],
  ['File names, folders, dates, snippets of search candidates', 'Gemma via the Gemini API', 'Cloud brain only, only with "send file names to the AI" on.'],
  ['Relevant parts of one file\'s text', 'Gemma via the Gemini API', 'Cloud brain only, with "send file contents" on.'],
  ['The question "is there a newer version?"', 'GitHub, with nothing about you', 'Once a day, only in the installed app'],
  ['The guy\'s reply text', 'Google Gemini, which speaks it, when Gemini is his brain. ElevenLabs when Gemini is not his brain or does not answer. After that he only writes', 'Every reply while voice is on. It can hold what you asked about, for example a line of a file or what a command printed. Names of files he found only if "speak file names" is on (off by default).'],
  ['The screen of this PC, his answers, and what you tap and type there', 'Your own phone, encrypted, straight from this PC', 'Only on a phone you connected, the picture only while Screen is open there. Nothing is black in it, banking pages and private windows too. When you talk, the speech service of the phone writes it down.'],
  ['Search keywords and the named site\'s domain', 'SerpApi', 'Web search, web find and media search. Never file names, paths or contents.'],
  ['Search words, when there is no SerpApi key', 'DuckDuckGo, or YouTube for music and videos', 'Web answers and music, in his own hidden browser that knows no login of yours.'],
  ['The city you told him you live in', 'SerpApi', 'When you say "brief me", for the weather. Only if you told him, and only with that key.'],
  ['How his jobs and reminders ended (brief.json), names of new downloads', 'Nowhere', 'For "brief me", counted by plain code on this PC. The spoken line goes the way of every reply, without file names. Kept a week, Forget me deletes it.'],
  ['Page URLs to open', 'Browserbase cloud browser', 'Web find checks, page reading, YouTube fallback. No local files.'],
  ['Download URL', 'The website itself (direct HTTPS)', 'Web download, after you tap Yes.'],
  ['Taste profile, things you asked him to remember, habit counts (tool names only), chosen media titles', 'MongoDB Atlas', 'After setup and on use, only if MONGODB_URI is set.'],
  ['Error traces: tool names, step names, durations, error types', 'Sentry', 'Only if SENTRY_DSN is set. No text, paths, URLs or device names.'],
  ['Card and account numbers, ID numbers, passwords, login codes, keys', 'Nowhere', 'Found on this PC and replaced by "[hidden card 1]" before anything goes to a cloud AI, black in screenshots. Only a number inside a photo, a scan or an unusual layout can be missed.'],
  ['Private browser windows, banking and payment pages, password managers', 'Nowhere', 'Black in screenshots, no title, no text. A bank statement in a file is read only after you tap Yes.'],
  ['Names and values of the controls in the app he is operating, open window titles', 'Gemma: local Ollama, or the Gemini API in cloud mode', 'Only while he does a task inside an app that you asked for. Password boxes are never read. A password manager is read only with Full control on, and after you tap Yes.'],
  ['Pages he opens for a task, and what he types there', 'The website itself, from his own hidden browser. The page text goes to Gemma', 'Only while he does a task you asked for. It has its own cookies, not those of your browser.'],
  ['Code of a project he made', 'Gemma: local Ollama, or the Gemini API in cloud mode', 'When you ask him to build or change it. In cloud mode a change needs "send file contents".'],
  ['The same things as for Gemini above', 'Groq, OpenRouter, or the service you set as BRAIN_URL', 'Cloud brain only, only if you added that key: the work is shared between your keys. Free plans may use what you send to improve their models.'],
  ['Names you listed in people.txt', 'The speech service, and Gemma', 'With every spoken request, so names are spelled right. Email addresses in it stay here, except the one you write to.'],
  ['A mail you ask him to write', 'Gmail or Outlook, in your own browser', 'As a draft. You press Send.'],
  ['Commands he runs and what they print', 'Gemma: local Ollama, or the Gemini API in cloud mode', 'When a task needs a command. That can include the text of files the task is about, whatever the "send file contents" setting says. Your API keys are not passed to commands.'],
  ['One screenshot, when an app shows him no readable controls', 'Gemma: local Ollama, or the Gemini API in cloud mode', 'During a task inside an app that you asked for. Never saved.'],
  ['What he learned: recipes, failures, your corrections', 'This PC only (learned.json). The parts that fit a request go to Gemma with it', 'On use. Tray, What I learned shows it. Forget me deletes it.'],
  ['One screenshot of the display your mouse is on', 'Gemma: local Ollama, or the Gemini API in cloud mode', 'Only when your question is about what you see, for example "what is this" or "where do I click". While he shows you how to do something: a new one after each of your clicks on his mark, ten at most, until it is done or you say stop. None once a banking page or a private window is in front. Never saved.'],
  ['Where your mouse was, or what you circled with it, while you spoke', 'Gemma, together with that screenshot', 'Only when you ask about your screen by voice. Kept in memory until then, never over his own windows, never saved.'],
  ['Video ids of search results', 'YouTube image host (i.ytimg.com)', 'Thumbnails on video and song cards.'],
  ['Your answers to his small questions', 'This PC only (about.json). They go to Gemma with a request, like your taste profile', 'On use. Tray, What I learned shows them. Forget me deletes them.'],
  ['File names when he sorts a folder', 'Nowhere', 'Sorting is plain code on this PC. The list of moved files shows in the chat.'],
  ['A problem report', 'GitHub, in your own browser', 'Only when you choose Report a problem and send it yourself. He fills in his version and that of Windows, nothing else.'],
  ['What you say to the phone page, and the picture of your screen on it', 'Your words: the speech service of the phone, Google or Apple. The picture: only from this PC to your phone', 'Only after you connected a phone.'],
  ['Device commands', 'Devices on your home network (LAN) only', 'When you ask. Hosts must be private addresses. Cloud-only devices are not supported.'],
];

export function renderPrivacy(el: HTMLElement) {
  const table = document.createElement('table');
  table.className = 'privacy';
  const head = table.createTHead().insertRow();
  for (const h of ['Data', 'Goes to', 'When']) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = h;
    head.append(th);
  }
  const body = table.createTBody();
  for (const row of PRIVACY) {
    const tr = body.insertRow();
    for (const c of row) tr.insertCell().textContent = c;
  }
  el.replaceChildren(table);
}
