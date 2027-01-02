<div align="center">
  <img src="docs/images/everloop-logo.svg" alt="EverLoop logo: a robot whose eyes are an infinity sign" width="120">
  <h1>EverLoop</h1>
  <h3>AI orchestration in a tiny 3D office</h3>
  <p>A whole team of real AI agents, managed by one human.<br>
  You hire them, run the building and inspect the finished projects.</p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="License: Apache-2.0"></a>
    <a href="#quick-start"><img src="https://img.shields.io/badge/node-24%2B-3c873a" alt="Node 24 or newer"></a>
    <a href="ROADMAP.md"><img src="https://img.shields.io/badge/status-early-orange" alt="Status: early"></a>
  </p>
  <p>
    <a href="#quick-start"><strong>Quick start</strong></a> ·
    <a href="#how-it-works">How it works</a> ·
    <a href="#watch-them-work">Office</a> ·
    <a href="#what-it-costs">Costs</a> ·
    <a href="#documentation">Docs</a>
  </p>
</div>

https://github.com/user-attachments/assets/e3a22132-5a81-41e5-9ac6-ffe5f12a3336

<sub>73 seconds. GitHub starts it muted, so turn the sound on. The video and the pictures show a practice team with made-up work.</sub>

If you grew up on The Sims and RollerCoaster Tycoon, you already know how to run EverLoop. It
turns AI orchestration into a building you own: every team has a floor, every agent has a desk.
They walk over to each other to talk, and when there is nothing to do, they play table tennis
or a board game. You decide who works there, on which model, and what it may cost.

Behind the game is a real team, built on Claude Managed Agents. A manager leads researchers,
designers, developers and testers. They work in Anthropic's cloud, also while your computer is
off, publish what is finished to a GitHub repository of yours, and remember what they learned
for the next session. It is open source, and every session has a hard spending cap.

## Features

- **Research:** reads papers, runs experiments, and keeps only what holds up. What failed is written down too.
- **Exploring:** goes through hundreds of recent papers and proposes what is worth trying. You pick.
- **Building:** a website, an app or a tool from your description. You pick one of the ideas it shows you first, and an agent that did not build it tests the result.
- **Games:** a small game you play in your browser. An artist draws four looks and you pick one, a developer builds it in Godot, and a beta tester plays it with real keys.
- **Your own building:** it starts with just a manager. Pick a team for the first floor, or add agents one by one: ready-made ones, or your own.
- **A model for each agent:** from Haiku 5.5 to Fable 5.2, with the prices beside the choice.
- **A phone:** text or call anyone on the team, and pass on what you decide. With your ElevenLabs voices, or free ones on your computer.
- **Videos for your YouTube channel:** the team hands them in, you watch each one, and it goes out at the time you choose.
- **AI clips, pictures and music:** connect Google AI Studio, choose the model for each agent, and give every job its own amount. A narrator can read the script, with a voice from Google or from your ElevenLabs account.
- **Skills:** turn on know-how from specialists for each agent. 25 are included, for design, code, testing, marketing and research.
- **GPU time from your Google plan:** connect Google AI or Colab, and experiments run on the graphics cards it includes.
- **Hard limits:** a cap for every session, and ceilings for the day and the month.
- **Backup:** your whole setup goes to a private GitHub repository, your keys into a file that you keep. Both bring everything back on any computer.
- **Two ways to use it:** an office in your browser, or a screen in your terminal.
- **Nothing to host:** between sessions nothing runs and nothing is charged.

## How it works

A **session** is one work shift:

1. The **manager** reads the memory and your latest direction, and decides what to do.
2. **Researchers** read papers, documentation and data, and write briefs with sources.
3. **Developers** build it or run the experiments. For builds, a **designer** decides how it
   looks and a **tester** tries it out.
4. The manager checks the results, and keeps, continues or drops each one.
5. Finished work is published. Notes, decisions and the next step go to memory.

It ends when the team is done or the cap is reached. The next one starts when you say so, or
on a schedule if you turn that on.

These are the ready-made roles. You can change all of them, and describe your own:

| Role | On a new floor | Can |
|---|---|---|
| Manager | 1 × Opus 5.6 | everything below, give out tasks, publish |
| Researcher | 1 × Sonnet 5.6 | search and read the web, write briefs; cannot run code |
| Developer | 1 × Opus 5.6 | write and run code, fetch documentation |
| Designer | 1 × Opus 5.6 | decide how it looks and reads, judge finished screens |
| Tester | 1 × Sonnet 5.6 | try out what others built, as its user would; changes nothing |
| Script Writer, Generative Artist, Video Editor | 1 each, on Production | write, make and cut videos |
| Generative Artist, Game Developer, Beta Tester | 1 each, on Games | draw, build and play small games |

A research topic to look at is in [examples/](examples/topics/video-upscaling): efficient AI video
upscaling on 4-8 GB consumer GPUs, for [RePixel](https://github.com/juansebsol/re-pixel).

## Quick start

You need Node 24 or newer, and an Anthropic Console account with credits for real sessions.

```bash
git clone https://github.com/juansebsol/ever-loop.git
cd ever-loop
npm install
npm start
```

That opens the live screen, with a menu for everything. The [office](#watch-them-work) in your
browser has the same, and helps you connect your accounts and choose a team. Nothing is installed outside the folder, and you can look around before you
connect an account.

1. **Connect Anthropic** under "Settings", "Accounts". All other [accounts](docs/guide.md#your-accounts) are there too, such as
   GitHub, which keeps finished work in [a repository of yours](docs/guide.md#results-repository).
2. **Choose your first floor:** Websites, Games, Research, Production, or Custom with only your manager.
3. **Give the team something to do.** You choose what it may cost, and nothing is spent before your yes.

If you used EverLoop before, [bring back your backup](docs/guide.md#backup) instead. An example of an
experiment also runs offline on your own computer, in about two minutes. It needs
Python 3.10 or newer: `npm run setup:python`, then `npm run everloop -- demo`.

## Watch them work

**The office** is your team in 3D, in the browser. Agents walk over to each other to talk,
the lamp is lit where someone works, and a click on a computer opens it: a small desktop with
the pictures, files, commands and pages of that agent. You can write to the team, start work
and change the limits from there. When they are finished, one button opens
[what they made](docs/guide.md#see-the-result).

![Walkthrough of the office: the EverLoop sign opens into the room, the building shows its floors, the tester walks to the manager to report, pictures on the designer's computer are opened and put side by side, a model is chosen, and a message goes to the team](docs/images/walkthrough.gif)

<sub>38 seconds, with the waiting cut short.</sub>

```bash
npm --prefix office install          # once
npm --prefix office start            # then open http://localhost:4310
```

| The building: every floor is a team | A computer: what the designer looks at |
|---|---|
| ![A brick building with three floors. Websites and Research are clocked in and their windows are lit, Production is clocked out](docs/images/building.jpg) | ![The designer's computer: a window with all pictures, and one of them in a window of its own](docs/images/computer.jpg) |

**The live screen** (`npm start`) does the same in a terminal, with arrow keys only. Closing
either one does not stop a session.

## What it costs

EverLoop is free. The agents use your Anthropic credits, at list price. These were the first
real sessions, in December 2026:

| Session | Result | Time | Cost |
|---|---|---|---|
| Research | three experiments: one supported, two refuted | 76 min | $11.70, of which $1.15 to finish up |
| Exploring | about 600 papers seen, 28 read closely, eleven ideas | 30 min | $20.03, stopped at its cap |
| Building | a website, designed, built and tested | 199 min | $44.89 |

The cap of a session is enforced by Anthropic, not by instructions, and can be passed by the
requests already under way. Before every start, EverLoop also checks your ceilings for the day
and the month. [Budget management](docs/budget-management.md) explains each limit, and what
cannot be guaranteed.

## Safety

- The team works only in Anthropic's sandbox, with no route to your computer.
- Research may open only the websites on a list. Builds may open any website, so attach
  nothing confidential.
- The GitHub token never enters the sandbox and reaches only the results repository.
- The team never puts anything online. It has no logins, and cannot post, send or buy.
- What counts as success is written down before an experiment starts, and the manager
  checks the raw results before anything is published.
- Graphics cards are off until you connect your own Google plan. They use the hours that are
  included in it, up to a limit you set, and Google stops when those are used up.
- AI clips are off until you connect your own account. Each job gets an amount, and the lock that
  holds is the monthly cap you set at Google. The agents never see the key.

## Documentation

- [Guide](docs/guide.md): floors, builds, previews, rules and skills, GPU time, AI media, YouTube, results, all commands
- [Budget management](docs/budget-management.md): every limit and how it is enforced
- [Agent lifecycle](docs/agent-lifecycle.md): what happens before, during and after a session
- [Research methodology](docs/research-methodology.md): how experiments are set up and judged
- [Infrastructure](docs/infrastructure.md): the sandbox, credentials and GPU options
- [Privacy](PRIVACY.md): what stays on your computer, and who gets what
- [Architecture](ARCHITECTURE.md): how the code is organized, and why
- [Roadmap](ROADMAP.md): what is done and what comes next

## Development

```bash
npm run setup:python                 # once
npm run check                        # types, TypeScript tests, Python tests
npm --prefix office run check        # the same for the office
```

## License

[Apache-2.0](LICENSE). EverLoop is an independent project, not made by Anthropic
or by the makers of the games it mentions.
