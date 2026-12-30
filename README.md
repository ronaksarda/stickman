<div align="center">

<img src="site/stick.gif" alt="Someone throws the stickman across the screen and he says: Gravity one, stickman nil. Then he sorts 212 files into folders after one Yes, and marks the Export button on a page" width="640" />

# Stick

**A stickman who lives in the corner of your screen and does your computer stuff.**

Tell him what you want. He writes the code, finds the bug, makes the file and shows you the right button, while you do something else.

[**Download for Windows**](https://github.com/ronaksarda/stickman/releases/latest) · [Website](https://ronaksarda.github.io/stickman/) · Free · Open source (MIT)

</div>

Hold a key, talk, let go. He answers out loud, does the job behind your windows, and asks before he sends, deletes or buys anything. Then he goes back to being tiny in his corner. You can also throw him.

## What you can ask him

**Write and fix code**

| You say | He does |
| --- | --- |
| "Make me a snake game." | writes it, tries it out, repairs what breaks, opens it |
| "shop.js crashes, find the bug and fix it." | reads the file, fixes it, runs it to check |
| "Why did it crash?" | looks at the file again and explains it in plain words |
| "Write a Python script that renames photos by date." | writes it and puts it in its own folder on your desktop |

**Make and tidy files**

| You say | He does |
| --- | --- |
| "Which city has the most orders in orders.csv?" | works it out with a command, not in his head |
| "Make a bar chart of my expenses." | saves a picture with the real numbers |
| "Make a PDF invoice for 3 hours at 1000 an hour." | saves the finished PDF |
| "Rename my photos to trip 1, trip 2, trip 3." | done, after one Yes |
| "Sort my downloads." | shows the plan, waits for your Yes. "Undo the sort" puts everything back |
| "Find the invoice from Holm." | searches inside your files, not only their names |

**Look at your screen**

| You say | He does |
| --- | --- |
| "How do I save this as a PDF? Show me." | marks the button, waits for your click, marks the next one |
| "Explain this page to me." | goes through it with numbered marks while he talks |
| "Is this safe?" | looks at the window and tells you what he thinks. He can be wrong: ask a person too before you pay |

**Look things up and remember**

| You say | He does |
| --- | --- |
| "What is the newest version of Node.js?" | looks it up on the web instead of guessing |
| "Read this page and tell me in two lines." | opens it in his own hidden browser |
| "Play some lofi." | plays it from YouTube |
| "Remind me tomorrow at 5 pm to call Mom." | reminds you, also after a restart |
| "Every weekday at 9, open Spotify." | does it, as long as he is running |
| "What is 18% of 2450?" | answers at once, without any AI |

## How he behaves

- **He asks once.** One Yes covers the plain steps of a job. Sending, deleting for good, paying, signing in and commands that use the internet ask every time.
- **He stays out of your way.** Tiny when he has nothing to do, gone while a game or a film fills the screen, and he never starts a chat by himself.
- **He keeps the old version.** Before a command changes a file that it names, he saves a copy. "Bring back the old one" gets it.
- **He covers private things.** Password boxes, card numbers, private windows and the bank pages he knows are hidden before anything goes to the AI. He can miss some, for example in photos.
- **He learns.** What worked last time, and what you corrected, he uses next time. It stays on your PC.

## Start

You need Windows 10 or 11 and about 600 MB of space.

1. Download `Stick-Setup.exe` from [Releases](https://github.com/ronaksarda/stickman/releases/latest) and open it. [Windows warns you](#windows-warns-me).
2. Paste a free [Gemini key](https://aistudio.google.com/apikey). It is his brain, ears and voice. He opens the window for it.
3. Hold **Ctrl + Alt + Space** and talk. If another program uses these keys, he tells you which ones he took. Or move the mouse to him and click the keyboard button to type.

First thing to say: **"Sort my downloads."** Second thing: throw him.

**One key is enough.** It costs nothing and has a daily limit, about 500 requests for each of two quick models (December 2026). A question takes one or two, a longer job 5 to 20. When it is used up, he tells you when he is back. A free [Groq](https://console.groq.com/keys) or [OpenRouter](https://openrouter.ai/settings/keys) key takes over when the first one is full.

**Google's rules for the free key:** you must be 18, and Google may read what you send and use it to improve its products. In the EU, the UK and Switzerland, Google asks for its paid plan. [The terms](https://aistudio.google.com/docs/terms).

## How well does he work?

We gave him 15 small jobs like the ones above, as a new user with one free key. In the first round 10 worked. We fixed what broke, and then each of the 15 worked at least once. That is a small test on one PC, not a promise.

- Short answers took 1 to 4 seconds, web answers 14 to 27, file jobs 6 to 33, new programs 33 to 72.
- He makes mistakes. Check what matters.
- He is weak in games and in programs that draw their own buttons, and he cannot touch windows that run as administrator.
- Big code projects are not tested.
- Windows only.

**Also in there, but not proven yet:** sending messages in apps like WhatsApp, calendar events, mail drafts, your [phone](docs/PHONE.md) or [watch](docs/WATCH.md) as a remote, and [smart lights](docs/DEVICES.md). They pass our own tests, but we have not tried them enough with real accounts and real devices. Try them, and [tell us](https://github.com/ronaksarda/stickman/issues) what happens.

## Is it safe?

He runs as you, never as administrator, and he never types your passwords. We have no server: your keys and files stay on your PC, and what you ask goes to the AI you picked. [What leaves your PC, line by line](docs/PRIVACY.md).

**Full control** in his menu lets him work without asking. Even then he asks before he deletes for good or spends money. With it on, a cunning web page or message could trick him. If you are not sure, leave it off. More in [SECURITY.md](SECURITY.md).

## Windows warns me

"Windows protected your PC" appears because nobody has paid for a certificate for him yet. It does not mean that Windows found something bad.

- **Your browser stops the download:** choose **Keep**.
- **The blue window:** click **More info**, then **Run anyway**.
- **"Smart App Control blocked this app":** there is no way around it for a single app. Please don't turn that protection off for him. Wait for a signed version.

Do you want to check the file first? Every release has a `SHA256.txt`. This must show the same letters and numbers:

```powershell
Get-FileHash .\Stick-Setup.exe
```

## Something is wrong

Right-click his icon near the clock, then **Report a problem...**. It opens an empty report on GitHub, for which you need a free account there. Nothing is sent by itself. Everyone can read a report, so leave out names, messages and keys. For a security problem see [SECURITY.md](SECURITY.md).

## Remove him

1. In his menu, under **More settings**, turn off **Start with Windows** if you turned it on, then choose **Quit**.
2. Open the Windows settings, **Apps**, **Installed apps**, **Stick**, **Uninstall**.
3. Your keys and all he learned stay in one folder, in case you come back. To delete them too, press `Win` + `R`, type `%APPDATA%`, press Enter, and delete the folder `couch`.
4. Windows also leaves a copy of the installer behind, about 170 MB. Press `Win` + `R`, type `%LOCALAPPDATA%`, press Enter, and delete the folder `couch-updater`.

What he made for you stays yours: look in the folders `Stick` and `Stick projects` in Documents, and `Stick` in Downloads. The keys themselves still work until you delete them on the website where you made them.

## Change him

You need Windows and [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/ronaksarda/stickman
cd stickman
npm ci
npm start
```

A good first change: his lines are in [`electron/lines.ts`](electron/lines.ts), and his drawings in [`src/stick.ts`](src/stick.ts) and [`electron/props.ts`](electron/props.ts). Give him a joke or a hat. How to send it in: [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Free for everyone, also for business. The parts he is built from keep their own licenses, which come with the app.
