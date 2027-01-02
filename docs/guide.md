# Guide

How to use EverLoop, part by part. New here? Start with the
[quick start](../README.md#quick-start).

- [The live screen](#the-live-screen)
- [The office](#the-office)
- [Floors](#floors)
- [Steering the research](#steering-the-research)
- [Build something](#build-something), and [see the website](#see-the-website)
- [How a video is made](#how-a-video-is-made), and [how a game is made](#how-a-game-is-made)
- [Your rules for each role](#your-rules-for-each-role)
- [Skills](#skills)
- [Results repository](#results-repository)
- [Backup](#backup), another computer, and starting fresh
- [Commands](#commands)
- [EverLoop as a website](website.md), in the browser alone

The pictures show a practice team with made-up work.

## The live screen

`npm start` opens it. It shows the running session (time, cost, cap, how long the money
lasts, what each agent is doing) and has menus for everything: move with the arrow keys,
choose with Enter, go back with Esc. There is nothing to memorize. It asks before anything
that lets a session spend more. Closing it does not stop a session.

## The office

Your building in 3D, in your browser. From outside you see every floor, with
light in the windows of those that are clocked in, and what the whole building spends.
Click the name of a floor beside the building to go there: it opens, and the team is there as little people. You see
who works on what (the lamp on their desk is lit), they walk over to each other to talk,
and a click on a person or a bubble shows everything they said. Whoever has nothing to do
plays table tennis or a board game, reads, or has a coffee, and after a while does something else. Write to the team in the
bar at the bottom. All menus of the live screen are there too. Drag to turn the room,
scroll to get closer.

![The office from outside: a brick building with three floors, two of them lit, and what the whole building spent today and this month](images/building.jpg)

The menu on the left has four apps of your choice. **All apps** opens the rest: drag one onto the menu,
or click its pin. Every floor has its own four, and starts with those that suit its team. An app that nobody
on a floor works with says "Nobody here", and shows where to go instead. An orange number is how many
things wait for you. A dot without a number means that something is finished that you have not looked at yet.

The building comes in four designs: Brick works, Timber house, Bronze tower and Stone
hall. Choose one under "Settings", "Appearance"; floors and teams stay as
they are. The people on the plaza and the roof are only decoration, and
are gone while a floor is open.

The team comes in five styles: Animated film, Art toys, Oversized, Wooden figures and
Clankers. They are under "Appearance" too.

The board on the wall shows what the manager told everybody last. It is a slim screen, with a
picture from that moment and a line with all updates of the session, or the split-flap board of
an old train station. Choose under "Appearance", "Wall board". Click the board to go
up to it, with all updates beside it.

Click a computer to open it. It is a small desktop with four programs: the pictures someone
looked at, the files they wrote, the commands they ran and the pages they opened. It changes
while they work, and costs nothing.

- Click a picture in the list to see it, or go through them with the left and right arrow keys.
- Double-click one to give it a window of its own. "Side by side" puts all windows next to
  each other.
- Move a window by its bar and pull at its edges to change its size. The three buttons close
  it, put it away at the bottom and make it as large as the desktop.
- The arrows above a file go through its earlier versions.

![The designer's computer, open in the office: a window with all pictures, and one of them in a window of its own](images/computer.jpg)

```bash
npm --prefix office install   # once
npm --prefix office start     # then open http://localhost:4310
```

Looking is free. Under "All apps", "Read", "All sessions", you can watch any session of the last weeks
again. The office only answers your own computer, uses the same limits as the
CLI, and asks before it spends anything, except for answers on the phone, which cost about
a cent. Closing it does not stop a session.

### The phone

Text or call anyone on a floor: "Phone" under "All apps", the phone on the wall, or the buttons on a
person's page.

![A call with the designer: the office shows the person on the phone, and the phone shows what was said and a picture from their computer](images/phone.jpg)

- **Who answers.** Anthropic lets you write only to the manager of a session. So a second Claude
  (Sonnet 5.6) answers for that person. It reads their job, what they did and said, and the pictures
  on their computer. Nobody is interrupted, and it works while the floor is clocked out.
- **Nothing changes by itself.** When you decide something, a card appears. "Pass on to the
  manager" sends it as a message, or saves it for the next session if nobody works.
- **Calls.** Just talk, and stop when you are done. You can interrupt. If they interrupt
  themselves, your microphone hears the loudspeaker: use headphones.
- **What it costs.** The first answer in a chat is 1 to 2 cents, because the notes are read, and later
  ones are less. Five minutes on the phone are about 10 to 15 cents. These are estimates. It counts for
  the day and the month, and when the day is used up, it asks before it goes on.

Claude writes the answers but has no voice. Choose where the voices come from with the button
"Voices for calls" at the top of the phone:

| | ElevenLabs | Free voices |
|---|---|---|
| Runs | at ElevenLabs | on your computer: Mac, Windows or Linux |
| Needs | your key | 287 MB, downloaded once |
| Costs | about 2,000 to 3,000 credits for five minutes | nothing |
| Understands | many languages | English |

Give the key a credit limit at ElevenLabs: that is the only limit that surely holds. When the
credits are used up, the free voices go on, if you have them. Your key, the voices and your chats
stay in `.everloop/` on this computer. With ElevenLabs, what is said in a call goes to them.

## Your accounts

When you open the office for the first time, it shows you all accounts in one list, and then asks who should
work for you. Only Anthropic is needed to start. You can leave the list at any time and look around first: a
note at the top left brings you back to it, until every account is connected. Once Anthropic is connected, you
can hide the note.

Everything that can be connected is in one place: "Settings", "Accounts", in the office and in the live
screen. The page of each account also has what belongs to it, such as limits, what was used and who uses it.

| Account | What for | How |
|---|---|---|
| Anthropic | runs your team | sign in with your browser, or paste a key |
| GitHub | keeps what your team makes | a key for [one repository](#results-repository) |
| Vercel | [shows you websites](#see-the-website) before they are finished | a key |
| Google AI Studio | [clips, pictures and music](#ai-media) | a key |
| ElevenLabs | voices for calls, only in the office, and for [a narrator](#who-speaks-in-a-video) | a key |
| YouTube | [posts your videos](#videos-for-youtube), after your yes, only in the office | sign in at Google |
| Google Colab | [graphics cards for experiments](#gpu-time) | sign in at Google |

If a key stops working, the office says so on the left. Each page says where to make a key. EverLoop tries it first and keeps it only if it works. Keys
stay on this computer, in `.env` and `.everloop/`, which Git ignores, and no page shows them again.
A key that you set in your terminal counts more than one entered here. The browser sign-in needs
Anthropic's own program, [`ant`](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart).

## Floors

EverLoop is a building, and every floor has a team with one kind of work. A new building
has nothing but a manager, and you choose the first floor. Add as many as you like after that. In
the live screen: "Settings", then "Floors". In [the office](#the-office): click "Add a floor" beside
the building.

- **A new floor** starts with a ready-made team or with a manager alone:
  - **Websites:** a Researcher, a Designer, a Developer and a Tester.
  - **Games:** a Generative Artist, a Game Developer and a Beta Tester.
  - **Research:** a Researcher and a Developer. There is one of these in a building.
  - **Production:** a Script Writer, a Generative Artist and a Video Editor.
  - **Custom:** only your manager. You add who you want.
- **Production makes videos.** The team works with animation made by code and with footage and
  music that may be used freely, and with [AI clips](#ai-media) if you connect Google.
- **Games makes small games** that you play in your browser. See [how a game is made](#how-a-game-is-made).
- **You put the team together.** "Add an agent" has everybody named above, one by one, and
  "Custom", where you describe an agent in your own words: its name, its job, and what it may do (search the web, write files, run
  programs). A floor has one manager and up to 12 others.
- **A floor can become something else.** "Team", then "Change this floor": choose Websites, Games,
  Production or Custom, and you see who leaves, who joins and who stays before anything happens. "Keep" holds on
  to somebody who would leave. The manager, the house rules, the limit and everything that was made
  there stay, and "Undo" takes the change back. If you hire and let go people one by one instead, "Team"
  asks whether the floor should follow. Research works with topics, so it has a floor of its own.
- **One team for all jobs.** The people on a floor do every job you give it. The first job
  sets them up in your Anthropic account, and later ones bring them up to date, by
  themselves and free of charge. Somebody you add works on the next job that starts.
- **Every job has its own notes.** Two jobs on one floor know nothing of each other.
- **The same people stay.** For a new task the manager starts a fresh copy of an agent, because
  that costs less than one that reads its old conversation again. You see the same person, with
  everything they did. Another one appears only while more work at once than you set.
- **A session keeps the team it started with.** When you change skills, models, rules or the team
  and then continue an older session, EverLoop shows what will not count, and offers a new
  session that uses it.
- **Every agent has its own model and thinking level.** The prices stand beside them,
  from Haiku 5.5 to Fable 5.2.
- **Floors work at the same time**, and one floor can have several jobs under way. Each
  is a session with its own hard cap. A session at work counts as if it had already
  spent its whole cap, so together they stay within your limits for the day and the month.
- **Clocked in or clocked out:** a floor that is clocked in can spend money right now.
  One that is clocked out costs nothing.
- **Limits:** you set how much all floors together may spend in a day and in a month
  ("Settings", then "Spending"), and you choose
  an amount each time you start something. When the daily limit is reached, nothing new
  starts until midnight, unless you allow it for that one session. When the monthly one is
  reached, nothing starts until next month, unless you raise it.
- **Getting rid of a floor:** point at its name, beside the building or in the list at the top
  right, and three dots show up. There you can also rename it. A floor that had work is closed:
  what it made is kept, and you can open it again. One that never had any is removed with its
  team. "Undo" beside the message takes it back. On a phone, the same is on the page "Team".

```bash
npm run everloop -- floors                                       # who is at work, what each floor spent
npm run everloop -- floor new "Marketing"                         # or --team software, games, research, production
npm run everloop -- floor hire marketing researcher              # one of the ready-made ones
npm run everloop -- floor hire marketing "Trend spotter" --job "Finds what people in the trade talk about" --can web --model haiku-5.5
npm run everloop -- floor change marketing trend-spotter --effort low
npm run everloop -- floor turn marketing production --keep researcher  # another team, and other work
npm run everloop -- models                                       # what each model costs
npm run everloop -- limits --daily 60                            # of the whole building
```

A floor is a file, `building/floors/<floor>.yaml`. Everything you set up is in the folder `building/`,
which Git ignores, so your setup never becomes part of the program. Teams plan, make and check things. They have
no logins, so they cannot post, send or buy anything: a marketing team hands you the
finished posts.

## Steering the research

| You want to | Command |
|---|---|
| Focus the next sessions on something | `npm run everloop -- steer "Focus on noisy footage"` |
| Correct the session that is running | `npm run everloop -- tell "Skip the GPU question"` (`--now` interrupts) |
| Work on something else | `npm run everloop -- topic new battery-life --goal "Find out what drains laptop batteries"`, then `npm run everloop -- topic switch battery-life` |
| Go back | `npm run everloop -- topic switch video-upscaling` (its memory was kept) |
| Get suggestions for topics, starting from recent papers | `npm run everloop -- explore`, then `npm run everloop -- ideas` |
| Say which ideas you like | `npm run everloop -- ideas IDEA-001 --like` or `--dislike`, with `--note "why"` |
| Research a suggestion | `npm run everloop -- topic new --from IDEA-001` |
| Go on with a session that stopped, up to 7 days later | `npm run everloop -- continue --add 10` |
| Start although today's limit is used up | `npm run everloop -- run --ignore-daily` |

Exploration is a separate topic with its own team. It starts from recent papers,
only proposes and never starts research by itself.

## Build something

For work that is not research: a website, an app, a tool, or any other job. In the office,
choose "Give the team a job"; in the live screen "Start something", then "Build something":

1. **You describe it**: type or paste what you need, and choose what it may cost at most.
   That is all it takes. "Options" has the rest: the name, which comes from your words,
   files such as a logo or photos, where the results go, and whether you decide in
   between. "Save it for later" keeps the job without starting it.
2. **The team shows you ideas first**, if it has a designer. With [Google AI Studio](#ai-media)
   connected, it draws four very different pictures of the whole page, with your real text.
   Without it, it builds three first screens as real pages. The manager writes a plan with a
   checklist of what "done" means. Then the team stops.
3. **You pick one.** "Pick a design" at the bottom of the office shows them, and a click makes
   one large. "Build" asks what the rest may cost. If none of them is right, say what
   you miss, and the team makes others.
4. **The team builds it**: the whole product grows out of the design you picked. After a drawn
   idea, it first makes every photo and background the page needs, in one style, then builds the
   page and compares it with the picture, side by side. Developers
   build it part by part, the designer compares every screen with the one you picked, and a
   tester who did not build it tries out every part, in a real browser for websites. Only
   then does it count as done and is published.
5. **You get** the code with instructions to start it, pictures and a brief, which
   also lists what the manager decided for you. Say what should change, and the
   team goes on.

The ideas have a small amount of their own, $10 unless you change it, and $3 for the pictures.
First screens have $15. These are estimates. If you do not want to be asked at all, choose "From
start to finish" under "Options": the manager then picks the best one. A team without a designer shows you its plan instead, if you choose
"Show me the plan first". As commands: `--ask-first` with `build new`, and `--design "<name>"` with `build approve`.

Photos come from Wikimedia Commons and Openverse, only those that a business may use and change.
The team puts the photographer and the license of each into `CREDITS.md`. It can also cut a single
thing, such as a car or a vase, out of its background. Your own photos are always better, so add
them if you have some. Your products, places and logo are never made up: AI may only change the light
and the background of a real photo, and `CREDITS.md` says where it did.

### See the result

When the team has stopped, the first button at the bottom of the office says what there is, such as
"See the website" or "Read the scripts". It opens one page with the thing itself on top, what the
manager says about it, and the next step:

| You asked for | The page shows | Next step |
|---|---|---|
| A website | its pictures, for a computer and a phone | Open the website |
| A website, and the ideas are ready | all of them, one in large | Pick one, and choose the amount for the rest |
| Only a design | the designs | Pick one and have it built, for an amount you choose |
| Scripts | each script | Approve it, then have the video made |
| A video | the video, also on the wall | Choose when to post it, or save it |
| A report or a text | its beginning, and all of it beside the page | Ask for changes, save it as a file |
| Anything, but the money ran out | what is there, and what is still open | Let the team go on |

It depends on what you asked for, not on the floor. If you ask only for a design, nothing is built. Once you
have looked at a result, you find it again where it always was: under Builds or Jobs, Scripts, Posts or Read.

The code goes to `builds/<date>-<name>/` in the results repository, or to a
repository of its own, which is better for work you hand over.

Good to know:

- Nothing is ever put online by the team. You publish the result yourself.
- Unlike research, a build may open **any website**. Whatever the team can read
  could in theory leak through a malicious page: your attached files and the
  repository it publishes to. Attach nothing confidential, and give work for a
  client its own repository.
- iPhone and Mac apps can be written but not run there; test them on your Mac.
- Settings and files stay in `builds/`, which Git ignores.

The same as commands: `npm run everloop -- build --help`.

### See the website

"Open the website", on the page of the result, puts the website on
[Vercel](https://vercel.com) and gives you a link. While the team is at work, the same is
"Website preview", in the menu of a build. It works as soon as the team has
published a first part, and costs no credits.

Anyone who has the link can open it, without an account. The website also gets a short
address, `everloop-<build>.vercel.app`, which someone could guess. To close a preview to
others, turn on Vercel Authentication for its project at Vercel, under Deployment
Protection; EverLoop leaves it that way until you choose "Let anyone with the link open it".

Once, before the first preview, [connect Vercel](#your-accounts). The team never gets the key.
Vercel's free plan is for personal use, paid client work needs its paid plan. It
works for Next.js, Nuxt, Astro, SvelteKit, Gatsby, Vite and plain HTML.

## Your rules for each role

What a role must always or never do, such as which frameworks to use, stands in
`building/rules/<role>.md`, one file each for the manager, researchers, designers,
developers and testers. "Settings", "Rules" shows them, adds one, removes one or opens the file. As a command:

```bash
npm run everloop -- rules developer
npm run everloop -- rules developer --add "No cookies without asking the visitor first"
```

- They hold for every topic and build. The manager also gets the rules of its
  team, so that it plans with them.
- They outrank the other instructions, except those about money, safety and honest
  results. They are still instructions: a model can get one wrong, and is told to
  say so when it cannot keep one.
- New rules reach the team when the next session starts. A session that already started keeps the rules it began with.

## Skills

A skill is know-how from specialists that an agent looks up when a task needs it, such as
how a design studio builds a page, with the programs to check it. Rules are always in an
agent's mind, so they have to be short. A skill is opened only when it fits, so it can be long.

25 are included, for design, code, testing, writing and marketing, and research. They come
from public collections on GitHub and work like the skills of Claude Code. You turn them on
in one place, for each agent:

- In the office: "Team", then the agent.
- In the live screen: "Settings", "Floors", the floor, "Its team", the agent, "Skills".

Those that suit its job come first. As commands:

```bash
npm run everloop -- skills                                       # all skills, and who has them
npm run everloop -- floor change websites designer --skills design-taste-frontend,apple-design     # all it should have, or none
```

- A new Designer starts with one, Taste, which also has a program that finds what is broken on a
  page. The team runs it on every finished screen. You can turn it off like any other.
- **Turn on only what fits.** Two skills that both lead a design, such as Taste and UI/UX Pro
  Max, can contradict each other, so choose one of them.
- The manager sees who has which skill, and gives out the work accordingly.
- Your task, your rules and everything about money, safety and honest results win over a skill.
- They reach the team when the next session starts.
- Agents that cannot run programs, such as researchers, can only read what a skill says.
- A skill that is on is uploaded to your Anthropic account, where everybody in the workspace
  can see it.

[skills/README.md](../skills/README.md) says whose they are, what was changed in them, and how
to add one.

## GPU time

Anthropic's cloud has no graphics cards. Google's AI plans and Colab plans include time on
them, and a team can use yours for experiments. You connect it once, in the office or the live
screen: "Settings", "Accounts", "Google Colab". On a website that has a key for everybody, that is one click: choose the
account with your plan at Google, then say what the team may use. "Connect manually" is below the button. That is
also the way on your own computer, in four steps:

1. **Get a key from Google.** It is free and takes about two minutes on
   [Google's page](https://console.cloud.google.com/auth/overview/personal). Use the Google
   account that has your plan, because a key works only for the account that made it, and tick
   "Use this client for an AI-powered agent".
2. **Sign in at Google.** It asks whether EverLoop may use Colab, and nothing else.
3. **Turn on Colab** for that key, on a page that EverLoop opens.
4. **Say what the team may use.** EverLoop reads your plan from Google. Google tells only
   "Pro" or "Pro+", so you choose the exact one, and how much of it is for the team.

"Try whether it works" then starts a small machine for about two minutes.

| Plan | Units a month | T4, 16 GB | L4, 24 GB | RTX PRO 6000, 96 GB |
|---|---|---|---|---|
| Google AI Plus | 50 | 43 hours | 25 hours | 4.5 hours |
| Google AI Pro | 200 | 173 hours | 103 hours | 19 hours |
| Google AI Ultra 5x | 1,000 | 869 hours | 515 hours | 99 hours |
| Colab Pro | 100 | 86 hours | 51 hours | 9.5 hours |

The hours are for one kind of card alone, and approximate: Google publishes no fixed rates.
If your plan has another number of units, enter it.

- **It costs nothing extra.** When the units are used up, Google stops the machines and does not
  bill you. The Anthropic session around it costs what it always does.
- **You choose the floors** that may use it; at first that is Research. Their teams get it
  from the next session on.
- **Your limit is checked** before every session, and about once a minute while the office or the
  live screen is open. In between, only the plan itself stops the team. Machines that a session
  left behind are stopped the next time EverLoop looks.
- **The numbers are estimates.** EverLoop adds up how long machines existed. Colab shows the
  exact balance under Settings, Subscription.
- **Automatic sessions** get no graphics cards, because nobody checks the limit before they start.
- **The sign-in** is kept in `.everloop/google.json` on your computer, and in a vault of your own
  Anthropic account, which adds it to the calls of your team. The agents never see it.
  "Disconnect Google" removes it in both places and at Google. If your YouTube channel is connected through the same
  app at Google, Google keeps it until you disconnect that too, because both would end together.
- The machines are open to the internet, so the team is told to put nothing confidential there.

As commands:

```bash
npm run everloop -- gpu                                  # what is used, and what is running
npm run everloop -- gpu connect ~/Downloads/client_secret_....json
npm run everloop -- gpu plan ai-pro --limit 150          # the plan, and how much the team may use
npm run everloop -- gpu stop                             # stops all machines of the team
```

## AI media

With an account at Google AI Studio, your team can make clips, pictures and music, paid from your
credits there. In the office and in the live screen: "Settings", "Accounts", "Google AI Studio". It takes three steps:

1. **Get a key.** Open Google AI Studio with the account that has your credits, choose "Create API key",
   and paste the key. EverLoop tries it, which is free.
2. **Set the most for a month,** in EverLoop and at Google. EverLoop's limit is a count of its own. The one
   that really stops is Google's: under "Monthly spend cap", choose "Edit spend cap". Google can notice it
   up to 10 minutes late. Leave auto-reload off there.
3. **Choose who uses it.** Only agents that run programs can, such as the Generative Artist. A Designer
   on a floor for websites draws with it from the start, and you can turn that off on their page.

After that:

- **Each agent has its own models.** Click somebody, then "AI media", and choose what makes the clips, the
  pictures and the music, or nothing. The prices stand beside them.
- **Each job gets its own amount,** beside what the team may cost: none, $5, $10, $20 or another one. $10 is
  about 145 seconds of clips, and a shot often takes two or three tries. For a website it is $1, $3 or $5, and $3 is about 25 pictures.
  While the team only plans or writes a script, it makes nothing, except the ideas for a website.
- **"Try whether it works"** makes a small picture for about $0.03.
- **What was used** is on the same page. What a job did not use is free again a few minutes after it ended.

| | Model | Price |
|---|---|---|
| Clips | Gemini Omni 1.2 Flash | $0.07 a second in 720p, $0.10 in 1080p |
| Pictures | Nano Banana 3 | $0.03 in 1K, $0.11 in 4K |
| Music | Lyria 4 | $0.10 a song |

These are Google's prices of December 2026. A new account may make 40 clips a day. Everything made this way
has Google's invisible watermark, so say on YouTube that a video is made with AI.

The agents never see your key. It is on this computer and in a vault of your own Anthropic account, which adds
it to requests to Google. Any agent of the same session could use it, so who uses it is an instruction and
not a lock. The amounts are locks only as far as the program goes that the team uses. Google's own cap holds
in any case.

```bash
npm run everloop -- media                        # what was used, and by whom
npm run everloop -- media connect                # asks for the key, without showing it
npm run everloop -- media limit 25               # the most for a month
npm run everloop -- media agents studio/generative-artist
npm run everloop -- floor change studio generative-artist --media omni-1080p,banana-1k,lyria-4
npm run everloop -- build approve my-video --cap 15 --media-cap 10
```

### Who speaks in a video

A job for a team that makes videos asks "Who speaks?":

- **A narrator** reads the script over the video. You choose the voice from one list, and the button beside it
  lets you hear it first. The team makes the voice before the clips, so that every shot is as long as its words.
- **The clips themselves:** only the speech and sounds that come with them. Google keeps no voice from one
  clip to the next, so this is for short scenes and videos without much talking.

You can change it later on the page of the job. It counts from the next time the team starts. EverLoop
remembers your last choice for the next job.

| Voices | What you need | What it costs |
|---|---|---|
| 30 from Google | nothing more than Google AI Studio | about 3 cents a minute, from the amount of the job |
| Yours from ElevenLabs | a key, under "Google AI Studio", "Voices for a narrator" | credits of your plan |

If you use ElevenLabs for calls already, one click takes the same key. It then goes into the vault of your
Anthropic account too. Each time the team starts, a narrator may read up to 10,000 letters there, about ten
minutes. EverLoop counts that itself. What really stops it is the credit limit of the key, so set one at
ElevenLabs. Its free plan does not allow commercial videos.

```bash
npm run everloop -- media voices                 # all voices, and how they sound
npm run everloop -- media voices connect         # asks for the key from ElevenLabs
npm run everloop -- build voice my-video Kore    # a narrator with this voice
npm run everloop -- build voice my-video clips   # no narrator
```

## How a video is made

A floor with somebody for videos, such as Production, makes every video in eight steps. Each one costs more
than the one before, so nothing goes on before its step has passed:

1. **Idea.** The Manager looks for one idea that not everybody else has.
2. **Script.** What is said, and a list of all shots: how near each one is, and how it goes over into the next.
   The first two seconds have to work without sound.
3. **Sound.** The narrator, if there is one, and the music come first. Their length decides how long each shot is.
4. **Pictures.** The style is written down once and used for every shot. A place that is seen more than once is drawn
   from nine sides first, so that it stays the same place. Then every shot is a still picture, the most important
   ones in two versions, and somebody else checks them side by side.
5. **Clips.** Only approved pictures are set in motion. A few tries for a shot, and the best one stays.
6. **Cut.** To the voice and the music, from one movement into the next, with sound that runs on over the cuts,
   the same light in the same place, captions and a little film grain.
7. **Two checks** by two who did not make it. A program measures the finished file: is it broken, too quiet, too
   short, black or frozen somewhere, and does the movement stop before a cut. And a fresh agent that knows neither the idea nor the script looks at it and says at which second it would
   stop watching. Weak parts go back, twice at most.
8. **You** watch it and decide.

Good to know:

- **Stories are fine.** Nobody checks whether a video is true. If you want that, add a Researcher to the floor and
  ask for it in the job.
- **Agents cannot watch or hear a video.** They look at single pictures and measure the rest, so your eyes and ears
  are the last check.
- **One long take.** A finished clip can go on by 3 to 10 seconds at a time, up to 30 together. The team uses it only
  for a moment that needs it, because good videos are told in cuts. Google does not say whether the seconds
  from before are paid again, so EverLoop sets that money aside first and then counts what came back.
- What you write in the job counts more than these steps. If you ask only for a script, the team stops there.
- Steps 1 to 7 run at Anthropic, also while the office is closed. Uploading needs it open.

## How a game is made

Say in a job what the player does and how one wins or loses. A floor with a Game Developer, such as Games, then
works in this order, and nothing is drawn for a game that does not work yet:

1. **Idea.** The Manager plans the smallest version that is a whole game.
2. **Looks.** The Generative Artist draws the same moment of the game in four styles. The team stops there and you
   pick one. If you chose "From start to finish", the Manager picks.
3. **Rough version.** The Game Developer builds the whole game with plain boxes: start, play, win, lose, play again.
4. **Played until it works.** The Beta Tester plays it in a real browser with real keys, wins it, loses it, and then
   presses everything at once.
5. **Art and sound** go in part by part.
6. **Played again,** this time the files that you get.
7. **You play it.** "Play the game" on the page of the result puts it online at Vercel and opens it. Anyone who has
   the link can play it. Then say how it felt: "Ask for changes" is on the same page.

Good to know:

- **Start small.** One idea, seen from the side or from above, a few minutes long. Large 3D worlds and playing
  against others online are too much for one session.
- **Agents cannot tell whether a game is fun.** They see single pictures and numbers, and hear nothing. They play with
  a stopped clock, so they also cannot say how smoothly it runs on your phone. That part is yours.
- **You get** the game for the browser as a zip file, which sites for games take as it is, and the project for
  [Godot](https://godotengine.org), a free program for making games. Open it there and change what you like.
- **Pictures and music** come from Google if [AI media](#ai-media) is connected, with an amount of their own. Without
  it, the artist draws with code and uses free sounds.
- **The first time a game is opened**, a browser loads about 32 MB.
- It needs Vercel and the [results repository](#results-repository) for "Play the game". Without them, save the zip
  file under "All files".

## Scripts, ideas and the calendar

Three apps of the office, on every floor under "All apps". They cost nothing themselves.

**Scripts.** On a floor with a Script Writer, such as Production, you read what will be said and seen before
a video is made, because making one costs many times more than writing.

1. Give the team a job. "Show me the script first" is chosen already: the team writes and plans, for a small
   amount, and stops.
2. "Scripts" shows a number. Read it, approve it, ask for changes or leave it out. Approving costs nothing
   and starts nothing.
3. "Let the team make the video" asks what it may cost at most. The team gets exactly the text you approved.

With "From start to finish" nobody waits for you, and the scripts are under "Approved" to read.

**Ideas.** Write one down whenever you have it. "Make it" turns it into a job, and on the research floor
"Look into it" turns it into a topic. "Let the team look for ideas" fills in a job that finds some; you still
choose what it may cost. What you take off the list does not come back.

**Calendar.** What goes out and when, scripts with a date, and sessions with what they cost. On the
research floor also the automatic sessions to come. Orange waits for you.

Scripts and ideas are kept in `.everloop/`, only on your computer.

## Videos for YouTube

A team can hand in videos for your YouTube channel. You watch each one in the office and decide.
Nothing goes out before your yes, and no agent ever gets your sign-in.

Connect the channel once, in the office: "Posts" on the floor that makes your videos, or "Settings",
"Accounts", "YouTube" on any floor. On a website that has a key for everybody, that is one click: choose your
channel at Google, also a brand channel, and say how many videos may go out in a day. "Connect manually"
is below the button. That is also the way on your own computer.

Manually, it goes through four steps like
[GPU time](#gpu-time): get a key from Google, sign in, turn on "YouTube Data API v3" for the key,
and say how many videos may go out in a day and which floors hand them in. Make a key of its own for
it: Google wants one for agents (GPU time) and another for the app itself.

If you switch to the channel under your own account on YouTube, it is a **brand channel**. Google's
quick key does not let it in ("Access blocked", `client_user_mismatch`). Choose "Brand channel" in the
first step, which shows how to make an ordinary key. The names are always the same, so that you find them
again: the project `ever-loop`, the app `ever-loop-app` and the client `ever-loop-client`. Google also
wants a home page and a [privacy policy](../PRIVACY.md); use EverLoop's, which the step shows. Google may
warn that the app is not verified: it is the one you just made yourself.

"Posts" is for floors that make videos: those with a team for it, such as Production, and those you
chose to hand them in. On the others it shows the way there. If a team does not hand in its videos yet,
"Let this team hand in videos" changes that, and so does "Videos for YouTube" under "Team". The
manager of the floor hands them in and writes the texts.

1. Give the team a job, such as "Make a Short about our new feature for the channel".
2. When a video is there, "Posts" shows a number. Open the video and press play. It also plays on
   the wall screen of the office.
3. Change the time, the title, the description or who can see it. Ask for changes, which costs
   what you allow. Or leave it out.
4. "Post it tomorrow at 6:00 PM" uploads it. Keep the office open until that is done. From then on
   it waits on YouTube, hidden, and YouTube publishes it at that time, also when your computer is off.
   Until then you can take it back.

"Add a video of your own" does the same with a file from your computer.

- **At most one a day** goes out, unless you change it. YouTube does not pay for videos that look
  mass-produced.
- **Made with AI.** YouTube wants a label on videos that look or sound real but were made with AI. The
  team proposes it, and you decide.
- **Without asking you.** Under "Posts", your channel, "Before something goes out", you can choose
  "Nobody asks". What the team finishes is then planned by itself, within the limit for a day. Uploads
  happen only while the office is open.
- **Learning from the views.** Under "Posts", your channel, "Team sees the views", you can let the team read how its
  earlier videos did before it makes the next one: views, likes and comments, two days after they went out. It is
  off until you turn it on. The numbers are in the notes of the job, in your Anthropic account. EverLoop
  deletes them there when you turn it off or disconnect, or else after four weeks, while the office is open.
- **What the team can make.** Screen recordings, animations, cuts and captions, with free tools in
  its sandbox. With [AI media](#ai-media) also clips, pictures, music and a narrator. Nobody on it can watch
  or hear a video, so do that yourself.
- **What is kept.** The sign-in is in `.everloop/youtube.json` and the videos are in `.everloop/posts/`,
  only on your computer. "Disconnect" deletes both, except for videos that still wait for you, and ends
  the sign-in at Google too, unless GPU time uses the same key.
- YouTube allows up to 15 minutes for a video until your channel is
  [verified](https://www.youtube.com/verify).

## Results repository

One private repository for all topics and builds, for example `ever-loop-results`:

```
README.md                          one row per topic
topics/<topic>/README.md           where the topic stands, best results
topics/<topic>/experiments/<id>/   code, data and write-up of work worth keeping
topics/<topic>/dropped.md          what did not work, and why
topics/<topic>/reports/            one brief per session
ideas/                             shortlists from exploration
builds/<date>-<name>/              something the team built, with a README
```

To connect it:

1. Create a private GitHub repository **with a README** (an empty one has no
   branch to push to).
2. Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new?name=EverLoop+results&expires_in=90&contents=write)
   (the link fills in the permission "Contents: Read and write"). Under
   "Repository access" choose "Only select repositories" and pick **only that
   repository**.
3. Paste the token under "Settings", "Accounts", "GitHub". A repository called `ever-loop-results` is
   found by itself. For another name, set `results_repository` in `building/lab.yaml` before.
4. `npm run everloop -- doctor` checks it. The next session uses the repository.

The team commits there as "EverLoop", not under your name.

Without it, everything still works: results stay in memory and in the session
outputs, which `npm run everloop -- sync` downloads.

## Backup

In the office: "Settings", then "Backup". Your setup and your keys are kept apart on purpose:

- **Your setup** goes to a private repository of its own, `ever-loop-backup`: floors, agents, skills,
  rules, limits, topics, builds with their files, scripts, ideas, videos, and how the office looks. Every
  backup is a folder with its date and time, so you can go back to an older one. EverLoop reads each one
  back and compares it before it says that it is done. It refuses a repository that others can see.
- **Your keys** never go there. "Key file" downloads one file with every key and sign-in that you
  entered. You can protect it with a password. If you forget it, nobody can open the file, and you enter
  your keys again.

**On another computer,** or after a fresh start: choose "Bring back a backup" when EverLoop asks for the first
floor, and drop the key file there. It knows where your backups are and gets the rest by itself,
with the same agents and the same memory in your Anthropic account. If you signed in to Anthropic with your
browser, you do that once more, because such a sign-in cannot be in a file. Without the key
file, connect GitHub with a new key; then your setup comes back, and you enter the other keys again.

**Start fresh** empties the building on this computer, with all keys, as on the first day. It
opens only after a backup was read back and the key file has all your keys. Nothing at
Anthropic is deleted, and what you spent today and this month still counts.

Not in a backup, because it can be loaded again: copies of finished sessions and the free voices.

Setting it up takes two steps, and "Backup" opens both pages filled in: create the repository, then make a
key that reaches only that one. Do not give your team's key access to it, or an agent could change your backups.

## Teams in your account

"Settings", "Tools", "Teams in your account" shows the agents EverLoop made at Anthropic, on
which floor they are, and what is left over. Agents cost nothing while they rest. Until December
2026 every job got a copy of the team, so there may be old ones: "Remove" takes them away for good.
Your team, your jobs and their results stay, and so does a copy that is still at work.

## Commands

| | |
|---|---|
| `run`, `explore` | Start a session (`--cap`, `--ignore-daily`, `--dry-run`, `--no-watch`, `--no-repo`) |
| `continue` | Finish up a stopped session, or give it more money |
| `watch`, `tell`, `stop` | Follow a running session, send it a message, or stop it |
| `topic`, `steer`, `ideas` | Choose what is researched |
| `build` | Have something built: `new`, `plan`, `change`, `continue`, `approve`, `voice` |
| `preview` | See a build's website in the browser |
| `floors`, `floor` | All floors; one floor and its team: `new`, `set`, `hire`, `change`, `dismiss`, `close`, `open` |
| `models`, `limits` | What each model costs; how much all floors together may spend |
| `rules` | Your own rules for each role |
| `skills` | All skills, and who has them |
| `media` | Clips, pictures and music with your account at Google: `connect`, `limit`, `agents`, `voices`, `try`, `disconnect` |
| `gpu` | GPU time from your Google plan: `connect`, `plan`, `floors`, `try`, `stop`, `disconnect` |
| `brief` | What one session did |
| `report`, `status` | The whole topic; team, budget and recent sessions |
| `experiments`, `results`, `memory` | Look at records and notes |
| `sync` | Copy memory and session outputs to this computer |
| `costs`, `schedule`, `pause`, `resume` | Spending and automatic sessions |
| `init`, `login`, `doctor`, `prompt` | Setup |
| `agents`, `provision` | The teams in your account, and removing old copies; setting up a team without starting anything |
| `demo`, `providers`, `schema` | Offline demo, GPU catalog, record schema |

Commands use the active topic unless you name one. `npm run everloop -- <command> --help`
shows the details.
