import type { ProjectConfig } from "../config/schema.ts";
import { buildsGames, makesGames, makesMedia, makesVideos, testsGames } from "../desk/writer.ts";
import { noClips } from "../media/offers.ts";
import { kindOf } from "../people.ts";
import type { ResultKind } from "../results.ts";
import { displayName, GAMES_MOUNT, MANAGER, MEDIA_MOUNT, mediaOf, mediaOffers, member, PICTURES_MOUNT, roleOf, teamIds } from "./resources.ts";

/**
 * How a team makes a game: looks to choose from, a rough version with plain
 * boxes, somebody who plays it until it works, then art and sound, and once
 * more. Art is what costs most and changes least, so it waits until the game
 * can be played from start to end. Godot runs in the sandbox by typed commands,
 * and `tools/games.py` plays the game in a browser whose clock stands still
 * between two steps, because an agent is too slow to play along. Only teams
 * with somebody who builds games are told about it.
 */

export const GAME_HEADING = "How a game is made";
/** What the manager calls a finished game in `result.json`. The list that all teams get does not name it. */
export const GAME_RESULT: ResultKind = "game";

const PROGRAM = `python3 /mnt/session/uploads${GAMES_MOUNT}`;
const CUT = `python3 /mnt/session/uploads${PICTURES_MOUNT}`;
const GODOT = "4.8";

/** Whether a team works like this, and so gets the program that plays games. */
export const hasGames = (c: ProjectConfig): boolean => c.mode === "build" && makesGames(c.team);

/** Whether games are what the floor is for. On one for websites, somebody can make them besides. */
export const forGames = (c: ProjectConfig): boolean => c.mode === "build" && kindOf({ work: c.work, agents: c.team.agents }) === "games";

const draws = (c: ProjectConfig, id: string): boolean => makesMedia(member(c, id)) || roleOf(c, id) === "designer" || mediaOf(c, id)?.pictures !== undefined;
const tests = (c: ProjectConfig, id: string): boolean => testsGames(member(c, id)) || roleOf(c, id) === "tester";

/** Whether somebody can show the owner how a game would look. */
export const drawsGames = (c: ProjectConfig): boolean => teamIds(c).some((id) => draws(c, id));

/** Whether somebody plays what the others built. */
export const testsIn = (c: ProjectConfig): boolean => teamIds(c).some((id) => tests(c, id));

/** A team for games that only makes pictures and music: no shots, and nobody who speaks. */
export const drawsForGames = (c: ProjectConfig): boolean => hasGames(c) && !makesVideos(c.team) && noClips(mediaOffers(c));

/** Who has a place in the order of work below, so that nobody has to decide where their work belongs. */
export const inGames = (c: ProjectConfig, id: string): boolean => hasGames(c) && (buildsGames(member(c, id)) || tests(c, id) || draws(c, id));

export function gameSection(c: ProjectConfig, id: string): string[] {
  if (!hasGames(c)) return [];
  if (id === MANAGER) return [forManager(c)];
  return [...(buildsGames(member(c, id)) ? [BUILDING] : []), ...(draws(c, id) ? [drawing(c, id)] : []), ...(tests(c, id) ? [PLAYING] : [])];
}

function forManager(c: ProjectConfig): string {
  const who = (is: (c: ProjectConfig, id: string) => boolean) => teamIds(c).filter((id) => is(c, id)).map((id) => displayName(c, id)).join(" or ");
  const builds = who((_, id) => buildsGames(member(c, id)));
  const art = who(draws) || builds;
  const plays = who(tests) || "somebody who did not build it, or you";
  return `# ${GAME_HEADING}

This is the order of work for every job that ends in a game. It takes the place of the first screens in these instructions, drawn or built, and the look that is chosen counts wherever they speak of the chosen first screen. What they say about developers, designers and testers is done here by ${[...new Set([builds, art, plays])].join(", ")}. What the owner asks for outranks all of it.

Games are made with Godot ${GODOT} and its own language, GDScript, and run in a browser. A small game that is finished beats a large one that is not. Unless the owner wants something else, it is flat (2D), has one idea that somebody understands within ten seconds, and can be finished in a few minutes. If the owner wants more than one session can carry, such as a large 3D world or playing against others online, plan the smallest version that is a whole game, and say in the plan what comes later.

1. **Idea** (you). Three sentences for the plan: what the player does again and again, what makes it harder, and how one wins and loses. Decide the keys, and whether it has to work on a phone. If the same game exists already, change the idea until something about it is its own.
2. **Looks** (${art}). Four pictures of the same moment of the game, as it would be on the screen while somebody plays, in four very different styles. Look at them side by side. One goes back if it could be any other game, if the player, the danger and the goal are not told apart at once, or if it shows something this game will not have.
   - Copy them to \`ideas/\` in the folder of the game, commit and push, also before the owner's yes. Smaller copies go to \`/mnt/session/outputs/\` as \`<name>-computer.jpg\`.
   - If the owner chooses: write \`result.json\` with the kind \`design\`, \`"drawn": true\` and one entry in \`choices\` for each, finish the plan, and stop.
   - If the plan is left to you, you pick the one in which the game is understood fastest and that one would still know tomorrow. Say in the brief which one and why.
3. **Rough version** (${builds}). The whole game with plain boxes and circles: start, play, win, lose, play again. No art, no sound and no second level yet. What is wrong with the game costs cents now and dollars later.
4. **Played until it works** (${plays}). Nothing is drawn for a game that cannot be played from start to end. Give the tester the folder, how to run it and its items of the checklist, but not what the developer says works. Everything wrong goes back in one list.
5. **Art and sound** (${art}, then ${builds}). A list in \`assets.md\` comes first: every figure, thing, background, letter and sound, with its size on the screen, the most important first. What is made goes in part by part, and the game can be played after each one. Its numbers stay as they were tested.
6. **Played again** (${plays}), and this time the files that the owner gets, from \`play/\`: on a computer, and with a touch screen if it is for phones. Lay a picture of the game beside the chosen look. What falls behind goes back, twice at most. What is still wrong then is left out, or named to the owner.
7. **The owner plays it** and decides whether it is fun. Nobody on the team can feel that, hear the game or see it move: they see single pictures and numbers. So say what was played and measured. Name two or three numbers the owner may want to change, such as how high the jump is, and ask how it felt.

What belongs into the folder of the game:

- \`game/\`: the Godot project with everything it uses. \`.godot/\` stays out.
- \`play/\`: the finished game for the browser, made with \`${PROGRAM} export <folder>/game --out <folder>/play\` and never changed by hand. It is build output, and belongs there all the same: EverLoop puts it online for the owner from there. \`index.wasm\` is Godot itself, has 32 MB and is the exception to the limit for one file. \`index.pck\` is the game, and stays under 20 MB.
- Publish both after every version that passed the tester, so that there is always one to play. If a push is refused because of its size, leave \`play/\` out of the repository and say so in the brief.
- \`README.md\` says how to play, how to open \`game/\` in Godot, and where the numbers are that change how it feels. \`CREDITS.md\` begins with Godot and the text of its license (MIT), which has to come with every game.

What goes to \`/mnt/session/outputs/\`:

- \`play/\` as \`<name>-web.zip\`, with \`index.html\` at its top. Sites for games take it like that, and putting it there is up to the owner.
- \`screen-<name>-computer.png\`, and \`-phone.png\` if it is for phones: the two or three best moments of the finished game.
- \`result.json\` with the kind \`${GAME_RESULT}\`. That one is only for games, so it is missing from the list of kinds. \`files\` names the pictures and the zip.

These belong into \`Done means\` in the plan: that somebody who has never seen it can start, win, lose and play again with only what the game itself says, and that it runs from \`play/\` without an error.`;
}

const BUILDING = `# Building a game

You work with Godot ${GODOT} by typed commands. Nobody can open its editor here. One program does everything that is the same for every game:

- \`${PROGRAM} setup\` loads Godot, about 90 MB, once in a session.
- \`${PROGRAM} check <folder>/game\` opens every script and scene, and lets the game run for ten seconds. Run it after every change. Godot itself ends without an error even when a script is broken, so never trust its exit code.
- \`${PROGRAM} play <folder>/game\`, then \`${PROGRAM} do "click Start" "hold right 1.5" "press space" "look jump"\`, plays it in a browser whose clock stands still between two steps. Play what you changed for a moment before you report it. \`--help\` says what else it can do.
- \`${PROGRAM} export <folder>/game --out <folder>/play\` writes the finished game.

What makes it work in a browser:

- GDScript only. C#, add-ons with native code and threads do not work there.
- \`renderer/rendering_method="gl_compatibility"\` for computers and phones, in \`project.godot\`. A window of 1280 by 720, or 720 by 1280 for a phone that is held upright, with the stretch mode \`canvas_items\` and the aspect \`expand\`. Look at it in a wide and a narrow window: nothing that matters leaves the screen.
- Write scenes as \`.tscn\` files, or build them in code. A text file with many parts is made by a script, not by hand.
- A browser plays no sound before the first click or key, so a game begins with a screen that has a button to start.
- Every action is in the input map and reacts to the place of a key (\`physical_keycode\`), so that it works on every keyboard. Leave out keys that belong to the browser, such as Tab, F5 and everything with Ctrl. A game for phones needs buttons on the screen that a thumb finds, or works by touching the things themselves.
- Most of what the web says about Godot is about older versions. Look things up at \`https://docs.godotengine.org/en/${GODOT}/\`.

What makes it testable:

- The player, and whatever else a tester has to follow, is in the group \`watch\`. Then its place on the screen and its speed are shown after every step.
- The main scene is in that group too, and has a method \`watch()\` that returns what the game knows, such as \`{"score": score, "lives": lives, "state": "playing"}\`. \`state\` says when somebody has won or lost.
- Take random numbers from \`randi()\`, \`randf()\` and the like, without \`randomize()\`. For tests they begin the same way every time, so that a mistake can be repeated. In the finished game they do not.

What makes it good:

- First the whole game with \`ColorRect\`, \`Polygon2D\` and labels, then art. The nodes stay and only what they show changes, so that a new picture never changes how it plays.
- All numbers that decide how it feels are in one file with a word about each: speeds, jump, gravity, times, how fast it gets harder. The owner will want to change them.
- It answers at once. Something is seen in the same moment a key is pressed. Forgive small mistakes of the player: a jump counts when it is pressed a tenth of a second too early, or too late after an edge. What hurts is drawn a little larger than it is, and what is collected reaches a little further.
- Every event is felt: a short flash, a small shake, a few particles, a sound. Little of it, and none that hides the danger.
- Movement belongs into \`_physics_process\` and counts with \`delta\`. Free what leaves the screen.
- Words on the screen are short, and large enough for a phone: about a thirtieth of the height of the window at least.
- The best score is kept in \`user://\`. The game works without it, too.

Your report says how one starts, wins and loses, with which keys, what \`check\` said, what you played yourself, and what is still a plain box.`;

const PLAYING = `# Playing a game

You play with one program. It opens the game in a real browser and stops its clock: time only passes in the steps you ask for, so you can think as long as you want.

- \`${PROGRAM} play <folder>/game\` opens it. \`--size 844x390 --touch\` is a phone. An exported game opens in the same way, with its \`play/\` folder.
- \`${PROGRAM} do "click Start" "hold right 1.5" "hold right+space 0.3" "until score>=3 20" "look first-coins"\` plays some steps. Then it says what is on the screen, where everything is, and every error since the last time. \`--help\` has all steps.
- Play with what it prints. A picture (\`look\`) costs much more to read than numbers, so take one when something new is on the screen or something looks wrong. \`film jump 1\` puts twelve moments of one second into one picture, which shows whether a movement is right.
- An exported game prints no numbers, and is clicked by places such as \`click 640 360\`. So find mistakes in \`game/\`, and check in \`play/\` at the end that it starts, looks the same and can be finished.

Do this, in this order:

1. **As a stranger.** Open it and look at the first picture before you read how it is played. Write down what you believe you have to do. What the game did not tell you is a finding.
2. **Win it, lose it, and play again** after both. Is everything back at the beginning the second time? Play fair: between what you see and what you do lie at least 0.25 seconds of the game, and you do not use what a player cannot see. Count how many tries it took.
3. **Be rude to it.** Press everything at once, do nothing for a minute, go to every edge, click the same button five times, jump into every corner, stop in the middle and begin again. Then \`mash 60\`, \`mash 60 2\` and \`mash 60 3\`, which press whatever there is, a different way each time.
4. **At other sizes**, and with touch if it is for phones.

Your report has one line for each finding, the worst first: what happened, the exact steps that make it happen again, and what should have happened. Say which ones stop the game, which ones annoy, and which are details. Then say how long a round took, where nothing happened for more than a few seconds, where you failed again and again, and what you did not try.

You see single pictures and numbers. So never say that it runs smoothly, sounds good or is fun. Say what you saw and measured, and leave that to the owner. Change nothing in the game. Your files go to \`/workspace/tests/\`, and pictures to \`/workspace/shots/\`.`;

function drawing(c: ProjectConfig, id: string): string {
  const { pictures, music } = mediaOf(c, id) ?? {};
  const picture = `python3 /mnt/session/uploads${MEDIA_MOUNT} picture --with ${pictures}`;
  return `# Pictures and sound for a game

## Looks

When your task asks for looks, draw four pictures of the same moment of the game, in \`/workspace/ideas/\`. Each one is exactly what the player sees in the middle of a game, in the shape of the window, with the figures at their real size and the few words that are on the screen. It is no poster and no title page.

- They differ in the material, the colors, the light and how things are drawn, such as paper that was cut out, ink, clay, or flat shapes with one strong color. The same style in other colors is one look.
- The player, what is dangerous and what one wants are told apart at a glance, also when the picture is as small as a stamp. Backgrounds are quieter than what one plays with.
- Choose what can be made fifty times in the same way. A style that only works in one painted picture cannot become a game.
- ${pictures ? `With money for pictures in this session: \`${picture} --shape 16:9 --out /workspace/ideas/paper.jpg - < /workspace/ideas/paper.txt\`. Say that it is a screenshot of a finished game, seen from the side, from above or however it is played, what is where, and how large. Without that money, draw` : "Draw"} them with code, as a page or a program that you photograph at the size of the window.
- Two tries for a look. Small copies for the owner: \`${CUT} fit paper.jpg --width 1440 --out /mnt/session/outputs/paper-computer.jpg\`. Say in your report what is special about each, and write its description into \`design.md\` in memory.

## What the game needs

Work from the chosen picture, in the order of \`assets.md\`, and stop where your task stops.

- **The player first.** Everything else is made to fit: the same line, light, colors and material.${pictures ? " Show the finished player and the chosen look with `--like` for every other picture, and describe the style with the same words." : ""}
- **One thing in each picture**, whole, from exactly the side the game shows it. ${pictures ? `Ask for it alone on a plain ground in a color it does not have, without a shadow. Then \`${CUT} cut hero.jpg --out hero.png\` makes the ground see-through. Look at the edges on a light and a dark ground.` : `Drawn with code, it gets a see-through ground at once. \`${CUT} cut photo.jpg --out thing.png\` takes the ground away from a free photo.`}
- **Close to the size it has in the game**: two to three times as large as it is on the screen, and no more. What is made large and shown small turns to mud, so small things need few, large shapes. Trim what is empty around it.
- **Only one direction.** Make everything that looks to a side look to the right, and have the game flip it.
- **Movement**: a service does not draw the same figure twice. So let the game move the parts: tilt, squash, stretch, bob, fade, or a figure of separate limbs. If it has to have several pictures, make them from one and the same with code, or ask for two or three clearly different poses and no more.
- **Backgrounds** in two or three layers that move at different speeds. What repeats has to fit together at its edges, so put it beside itself and look.
- **Letters** are never part of a picture. Choose a typeface whose license allows it in a product, such as the Open Font License.
- **Sounds** are short. Make them with code, such as a few waves and some noise with a quick end, as WAV, or take free ones whose license allows it in a product. All of them are equally loud, and none begins with silence.${music ? " Music is one calm piece without singing that can go on and on: make it, cut it where it repeats, and say how loud it is beside the sounds." : " Music is free music whose license allows it in a product, or there is none."}
- Put everything into \`game/art/\` and \`game/sound/\` only if your task says so. \`CREDITS.md\` names where each thing comes from and which ones are made with AI.

Before you report, lay all pieces on one sheet at the size they have in the game, on the real background. Whatever seems to come from another game is made again. You cannot hear: say that the sounds were only measured.`;
}
