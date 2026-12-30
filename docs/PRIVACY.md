# What leaves your PC

Stick has no server of his own. He talks straight from your PC to the services you gave a key for. The same table is in his menu under **What leaves this machine**.

"Gemma" in this table means the AI you chose. With a Gemini key that is one of Google's models, so it goes to Google.

| Data | Goes to | When |
| --- | --- | --- |
| Your voice | ElevenLabs speech-to-text. Groq or Google Gemini instead, when you have no ElevenLabs key or it does not answer | While you speak a request, from just before your first word to the end, only while "Use voice" is on. A small model on the PC decides when that is. Never written to disk. |
| Request text, date, profile summary, last turns | Gemma on local Ollama | Every request in local mode. Stays on the machine. |
| File names, folders, dates, snippets, extracted file text | Gemma on local Ollama | When a plan or answer needs them, in local mode. Stays on the machine. |
| Card and account numbers, ID numbers, passwords, login codes, keys | Nowhere | Found on this PC and replaced by "[hidden card 1]" before anything goes to a cloud AI, black in screenshots. Only a number inside a photo, a scan or an unusual layout can be missed. |
| Private browser windows, banking and payment pages, password managers | Nowhere | Black in screenshots, no title, no text. A bank statement in a file is read only after you tap Yes. |
| Names and values of controls in the app he is operating, window titles, commands and their output | Gemma, local or via Gemini API | Only during a task inside an app, or one that needs a command. Password boxes are never read. |
| The same things as in the Gemini rows here | Groq, OpenRouter or your `BRAIN_URL` | Cloud mode only, only with that key. Free plans may use what you send to improve their models. |
| What the microphone hears while he waits for "hey stick" | Nowhere, Windows checks it on this PC | Only with that switch on. When it thinks it heard the two words, that one sentence goes to the same service as your voice. |
| Request text, date, profile summary, last turns | Gemma via Gemini API | Every request, only in cloud mode. |
| File names, folders, dates, snippets of search candidates | Gemma via Gemini API | Cloud mode only, only with "send file names to the AI" on. |
| Relevant parts of one file's text | Gemma via Gemini API | Cloud mode only, with "send file contents" on. |
| One screenshot | Gemma | Only when you ask about your screen. While he shows you how to do something: a new one after each of your clicks on his mark, ten at most, until it is done or you say stop. None once a banking page or a private window is in front. Never saved to disk. |
| Where your mouse was, or what you circled with it, while you spoke | Gemma, with that screenshot | Only when you ask about your screen by voice. Kept in memory until then, never over his own windows, never saved. |
| His reply text | Google Gemini, which speaks it, when Gemini is his brain. ElevenLabs when Gemini is not his brain or does not answer. After that he only writes | Every reply while voice is on. It can hold what you asked about, for example a line of a file or what a command printed. Names of files he found only if "speak file names" is on (off by default). |
| The screen of the PC, his answers, and what you tap and type there | Your own phone, encrypted, straight from the PC | Only on a phone you connected, the picture only while **Screen** is open there. Nothing is black in it, banking pages and private windows too. When you talk, the speech service of the phone writes it down. |
| Search keywords and the named site | SerpApi | Web find and media search. Never file names, paths or contents. |
| Search words, when there is no SerpApi key | DuckDuckGo, or YouTube for music and videos | Web answers and music. He opens the pages in his own hidden browser, which knows no login of yours. |
| The city you told him you live in | SerpApi | When you say "brief me", for the weather. Only if you told him, and only with that key. |
| How his jobs and reminders ended (`brief.json`), names of new downloads | Nowhere | For "brief me", counted by plain code on the PC. The spoken line goes the way of every reply, without file names. Kept a week, "Forget me" deletes it. |
| Page URLs | Browserbase | Checking and reading pages. No local files. |
| Names you listed in `people.txt` | The speech service, and Gemma | With every spoken request, so names are spelled right. Email addresses in it stay here, except the one you write to. |
| Taste profile, things you asked him to remember, habit counts, chosen media titles | MongoDB Atlas | Only if `MONGODB_URI` is set. |
| Your answers to his small questions (`about.json`) | Gemma, with a request, like the profile summary | On use. Never in MongoDB. |
| File names when he sorts a folder | Nowhere | Sorting is plain code on the PC. |
| The 20 recordings of `npm run yardstick` | The speech service | Only when you run `npm run yardstick check` yourself. They stay on the PC otherwise. |
| Error traces: step and tool names, durations, error types | Sentry | Only if `SENTRY_DSN` is set. No user text, paths, URLs or device names. |
| A problem report | GitHub, in your own browser | Only when you choose **Report a problem...** and send it yourself. He fills in his version and that of Windows, nothing else. |
| What you say to the phone page, and the picture of your screen on it | Your words: the speech service of the phone, Google or Apple. The picture: only from your PC to your phone | Only after you connected a phone. |
| Pages he opens for a task, and what he types there | The website, from his own hidden browser. The page text goes to Gemma | Only during a task you asked for. He has his own cookies, not those of your browser. |
| Code of a project he made | Gemma, local or via Gemini API | When you ask him to build or change it. In cloud mode a change needs "send file contents". |
| A mail you ask him to write | Gmail or Outlook, in your own browser | As a draft. You press Send. |
| What he learned: recipes, failures, your corrections (`learned.json`) | Gemma, only the parts that fit a request | On use. "Forget me" deletes it. |
| Address of a file you want to download | The website itself | After you tap Yes. |
| Video ids of search results | YouTube, for the small pictures | When videos or songs are shown. |
| The question "is there a newer version?" | GitHub, with nothing about you | Once a day, only in the installed app |
| Device commands | Devices on your home network only | When you ask. Hosts must be private LAN addresses. |

Never stored in the cloud: file paths, file names, file contents, request text, web addresses, device names, API keys.
