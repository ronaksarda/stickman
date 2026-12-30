<div align="center">

<img src="site/stick.png" alt="Someone asked how to save a budget as a PDF. A thin blue frame marks the Export button, and a small stickman in the corner says: just click the blue Export button" width="720" />

# Stickman

**Stuck in an app? Ask out loud. He points at the button.**

[Website](https://ronaksarda.github.io/stickman/) · [Download](https://github.com/ronaksarda/stickman/releases) · Free and open source

</div>

## What is it?

A small stickman in the corner of your Windows desktop. Hold a key and ask. He looks at your screen, marks the button you need, and waits until you have clicked it. Then he marks the next one.

Or say "do it for me". Then he does it himself, behind your windows, so you can keep using your PC. The rest of the time he is tiny and quiet. He does not start a chat by himself.

It is like OpenAI's Skydive, but free, open, and yours to change. You bring your own AI key, or you run the AI on your own PC. The app calls him **Stick**.

It is a free beta made by one person. It works, and it also gets things wrong. Start with small things.

## Who is it for?

| You | You say | He |
| --- | --- | --- |
| Learn a new program | "How do I save this as a PDF? Show me." | marks each button, one after the other |
| Help Mom and Dad with their PC | "What is this window? I'm scared." | says if it looks like a trick, and what to press |
| Have a messy PC | "Sort my downloads." | shows the plan, waits for your Yes, can put it all back |
| Study, or read a page full of numbers | "Explain this page to me." | goes through it, with a mark on what he talks about |

He can be wrong about a window. When money is involved, ask a person too.

## What he can do

- Open apps, click, type and scroll for you
- Write and send a message, for example on WhatsApp
- Write an email and open it in Gmail, ready for you to send
- Find a file by what is written in it
- Sort a messy folder like Downloads into Pictures, Documents and so on, and put it all back if you don't like it
- Look something up on the web and tell you the answer
- Show you where a setting is
- Make a small game or program, and change it later
- Show you how: he marks the button, you click it, he goes on to the next one
- Explain a page with numbered marks on the real things while he talks
- Play music and videos, set timers, take notes, dim the screen
- Do something every day at a set time, while he is running
- Turn smart lights and plugs on and off at home ([how](docs/DEVICES.md))
- Take orders from your phone, with the screen of the PC on it ([how](docs/PHONE.md))
- Take orders from a Samsung watch ([how](docs/WATCH.md))
- Say "brief me": what is on today, what finished or failed, and new downloads. He cannot read your calendar or mail
- Answer small things at once, without AI and without internet: sums, units, Windows keys, capitals, jokes
- Stay out of your way: a tiny figure in the corner, big only while you talk to him, gone in full screen
- Remember what you corrected, and get to know you: one small question a day at most, if you turn it on

Things you can try:

> "Open Calculator and work out 12 times 34."
>
> "Text Mom on WhatsApp that I'll be late."
>
> "Where do I change my wallpaper? Show me."
>
> "Sort my downloads." Then: "Undo the sort."
>
> "Every weekday at 9, open Spotify."

## What he can't do

- Work on Mac or Linux
- Type your passwords or login codes. You do that part.
- Do anything that needs administrator rights
- Work well in games, or in apps that draw their own buttons
- Control windows that were opened as administrator
- Do real tasks without an AI. For those he needs a key, or a PC that can run one. Opening apps, timers and small questions work without.

## What is still missing

- **He makes mistakes.** In our last test, 4 of 5 tasks worked the first time. We have not tested hundreds of tasks yet.
- **He can be slow.** Simple things take a second or two. Working inside an app took about 16 seconds in our test. When the free AI is busy, it can take longer.
- **Free AI keys run out.** They have a daily limit. You can add more than one key, and he shares the work between them.
- **Windows shows a warning when you install him**, because he is not signed yet. With Smart App Control on, Windows blocks him completely.
- **Updates take one click.** He looks once a day, and his menu gets a line when there is a new version.
- **Not tested** with several screens or with a screen reader.
- **"Hey stick"** wakes him up without a click, but he can miss it when you say it fast. It is off until you turn it on.

## Try it

You need Windows 10 or 11, and about 600 MB of space.

1. Download `Stick-Setup.exe` from [Releases](https://github.com/ronaksarda/stickman/releases) and open it. [Windows warns you](#windows-warns-me).
2. Give him an AI. The easiest way is a free [Gemini key](https://aistudio.google.com/apikey) from Google. He opens a window for it the first time, and shows you three things to try.
3. Hold **Ctrl + Alt + Space** and talk. Or move the mouse to him and click the keyboard button to type.

**Where do the keys go?** Right-click his icon near the clock, then **AI keys and setup...**. Every key has a link to get one. Paste it and press **Save keys**. They stay on your PC. Everyone uses their own keys.

### What a free key costs

Nothing. These were the free limits in December 2026. The companies change them.

| Key | Free limit | About |
| --- | --- | --- |
| Gemini | About 500 requests a day for each of two quick models | A question is 1 request. A task inside an app is one for every step, often 5 to 20 |
| Groq | About 100 requests a day | |
| OpenRouter | 50 requests a day | |
| ElevenLabs | 10,000 credits a month | About 330 short lines |
| SerpApi | 250 searches a month | |
| Browserbase | 1 browser hour | |

When the free part is used up he says so, and goes on when it is back. A key costs money only if you turn on billing at that company.

**Google's rules for the free Gemini key:** you must be 18, Google may use what you send to improve its products, and people there may read it. In the EU, the UK and Switzerland, Google asks apps to use its paid plan. [Read the terms](https://aistudio.google.com/docs/terms).

**Want more?** These keys are optional:

| Add a key from | And you get |
| --- | --- |
| [ElevenLabs](https://elevenlabs.io/app/settings/api-keys) | A second pair of ears, and a spare voice. You don't need it: the Gemini key already lets him hear you and talk to you |
| [Groq](https://console.groq.com/keys) or [OpenRouter](https://openrouter.ai/settings/keys) | A second AI for when the first one is full |
| [SerpApi](https://serpapi.com/manage-api-key) | Searching the web and YouTube |
| [Browserbase](https://www.browserbase.com/settings) | Reading web pages for you |

Do you want everything to stay on your PC? Use [Ollama](https://ollama.com/download) as the AI. It is slower, and it downloads about 3 GB.

## Is it safe?

He asks you first before he sends something, installs something, runs a command or puts a file in the bin. You answer by tapping **Yes**. For the plain commands of one job, one Yes is enough. Deleting for good, sending and anything on the internet still ask each time.

You can turn that off with **Full control**. Then he just does it. Even then he still asks before he deletes something for good or spends money.

**Please know this:** with Full control on, a bad website or message could trick him into doing something you don't want. We block the obvious tricks, not every trick. If you are not sure, leave it off. More in [SECURITY.md](SECURITY.md).

**Your data:** we have no server and we get nothing. What you ask goes to the AI you picked. Free AI plans may use it to improve their AI. [The full list](docs/PRIVACY.md).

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

The code is yours to use, change and share. You need Windows and [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/ronaksarda/stickman
cd stickman
npm ci
npm start
```

Want to help? See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Free for everyone, also for business. The parts he is built from keep their own licenses, which come with the app.
