import type { ProjectConfig } from "../config/schema.ts";
import { offerOf, priceText } from "../media/offers.ts";
import { TASTE, type First } from "../people.ts";
import { drawsGames, forGames } from "./game.ts";
import { displayName, MANAGER, MEDIA_MOUNT, mediaOf, PICTURES_MOUNT, roleOf, skillsOf, teamIds } from "./resources.ts";

/**
 * How a website gets its look. A designer makes three first screens, one is
 * chosen, and the product grows out of it: that part is in the instructions of
 * the roles. Here is what depends on the team: with a service for pictures,
 * four ideas are drawn first, which costs cents and dares more than code
 * written straight away. And the main design skill has a check of a page.
 */

export const SITE_HEADING = "The check of a page";
export const IDEAS_HEADING = "Ideas are drawn first";

/** Where the platform puts the skills of an agent. */
const LOOK = `node /workspace/skills/${TASTE}/scripts/look.mjs`;

const isDesigner = (c: ProjectConfig, id: string): boolean => roleOf(c, id) === "designer";

/** Whether somebody on the team makes pages and pictures, and so gets the program that finds free photos. */
export const hasDesigner = (c: ProjectConfig): boolean => c.mode === "build" && teamIds(c).some((id) => isDesigner(c, id));

/** Who draws whole pages with a service. */
const draws = (c: ProjectConfig, id: string): boolean => c.work === "software" && isDesigner(c, id) && mediaOf(c, id)?.pictures !== undefined;

/** What this team shows before it builds. `left`: for pictures this month. A session without money for them builds three screens instead, and looks for a game can be drawn with code. */
export const firstOf = (c: ProjectConfig, left = Infinity): First => (forGames(c) ? (drawsGames(c) ? "looks" : "plan") : c.work !== "software" || !hasDesigner(c) ? "plan" : left >= 1 && teamIds(c).some((id) => draws(c, id)) ? "ideas" : "screens");

/** One of the designs that the owner could choose from, with the names of its pictures. */
export interface Picked {
  name: string;
  pictures: string[];
  /** It is only a picture: nothing of it is built yet. */
  drawn?: boolean;
}

/** What the team is told when the owner approves a plan and picks one of the designs that came with it. */
export function pickedText({ name, pictures, drawn }: Picked, work: ProjectConfig["work"], game = false): string {
  const shown = pictures.length ? ` (${pictures.map((f) => `\`${f}\``).join(", ")})` : "";
  if (game) return `I choose the look "${name}"${shown}. Everything that is drawn for the game belongs to it. How the game plays stays as the plan says. Leave the other ones out.`;
  if (drawn) return `I choose the idea "${name}"${shown}. Make it real: first the pictures it needs, then the page, until the two look the same side by side. Leave the other ones out.`;
  return work === "software"
    ? `I choose the first screen "${name}"${shown}. The product grows out of it: go on from its files in \`first-screens/\`, and leave the other ones out.`
    : `I choose the design "${name}"${shown}. Go on with it, and leave the other ones out.`;
}

export function siteSection(c: ProjectConfig, id: string): string[] {
  // A game is no page: its look is chosen in the way of `game.ts`.
  if (c.mode !== "build" || forGames(c)) return [];
  const checks = (who: string) => isDesigner(c, who) && skillsOf(c, who).includes(TASTE);
  if (id === MANAGER) {
    const names = (is: (who: string) => boolean) => teamIds(c).filter(is).map((d) => displayName(c, d)).join(" or ");
    const [draw, check] = [names((x) => draws(c, x)), names(checks)];
    return [...(draw ? [ideasForManager(draw)] : []), ...(check ? [forManager(check)] : [])];
  }
  return [...(draws(c, id) ? [ideasForDesigner(mediaOf(c, id)!.pictures!)] : []), ...(checks(id) ? [forDesigner(skillsOf(c, id).length > 1)] : [])];
}

const ideasForManager = (who: string) => `# ${IDEAS_HEADING}

${who} can draw a whole page as one picture. That costs cents, takes minutes, and shows more daring than code that is written straight away. So whatever has screens begins with a picture, if \`state/session-context.md\` gives this session money for pictures. Then this section takes the place of the three first screens in the protocol, and the idea that was chosen counts wherever these instructions speak of the chosen first screen. Without that money, leave this section out and have three first screens made.

1. **Four ideas.** ${who} works in \`/workspace/ideas/\`. Give them what the owner said about looks, word for word, and what there is to show: the owner's files, facts with their sources, places and things. Name a share of the money, about a third. They write the words of the page first, and then draw four very different pictures of the whole page with them. Look at all four side by side. One goes back if it would fit another company with the name changed, if it is another one in other colors, or if it claims something that nobody knows.
2. **One is chosen.** Copy \`<name>.jpg\` of each idea and \`words.md\` to \`ideas/\` in the folder of this build, commit and push, also before the owner's yes. Smaller copies go to \`/mnt/session/outputs/\` as \`<name>-computer.jpg\`.
   - If the owner chooses: write \`result.json\` with the kind \`design\`, \`"drawn": true\` and one entry in \`choices\` for each, finish the plan, and stop.
   - If the plan is left to you, you pick, in the way the protocol says for first screens.
3. **What it needs.** Before any page is built, ${who} lists every photo, background and drawing in the chosen picture in \`assets.md\`, and says for each whether it has to be real. Read the list. The owner's products, places, people and logo are always real. Then ${who} makes or finds all of them in one style, for about another third of the money.
4. **The page.** ${who} builds the page from the picture, with the real words, and compares the two side by side until they look the same. Developers go on from the files of that page.
5. **The last look.** When all screens exist, ${who} goes through the finished pages once more. They have the service draw a section that still looks cheap once more, from a picture of the page, and build what is better in it. Twice at most, with the money that is left. Then remove \`ideas/\` from the folder.

What stands in a picture is never a source. Prices, names, numbers and logos that came out of the service and are not in \`words.md\` are mistakes, and none of them gets into the product.`;

const ideasForDesigner = (offer: Parameters<typeof offerOf>[0]) => {
  const make = `python3 /mnt/session/uploads${MEDIA_MOUNT} picture --with ${offer}`;
  const tool = `python3 /mnt/session/uploads${PICTURES_MOUNT}`;
  return `# ${IDEAS_HEADING}

You can draw a whole page as one picture, for ${priceText(offerOf(offer).usd)}. When your task asks for ideas, you draw them, and write no page yet. When it asks for first screens, this section does not count. You work in \`/workspace/ideas/\`. If it is empty, copy \`ideas/\` there from the folder of the product. If that is gone too, draw the chosen idea again from the words and the request in \`design.md\`, and say in your report that it is not the same picture.

## Four ideas

1. **The words.** Write \`words.md\`: the real text of the page from top to bottom, section by section, and short. Only what the owner gave or a source says. A picture is made for these words, not the other way round.
2. **The material.** Do the first two steps under "First screens": see what is good today, and collect what the subject is made of.
3. **Four ideas**, one sentence each: what fills the screen when the page opens, how it goes on below, what the photographs are like, what mood it has. They differ in what is seen first, in the layout, in the typefaces and in the kind of pictures. In at least one, the subject itself is the opening. Drop every idea that would fit another company.
4. **Draw each one from the top of the page to its end**: \`${make} --shape 1:4 --out /workspace/ideas/market.jpg - < /workspace/ideas/market.txt\`. That is a page 1440 wide and 5760 high, about six sections. Show it the owner's logo, products and places with \`--like\`. Write the request the way an art director speaks:

   > One tall image: the complete website of [who, what, where] as a realistic desktop screenshot, seen straight on, without a device around it and without a background. Act as the art director of a leading brand in this trade. The mood is [mood]. From top to bottom: [for every section, what is seen there and its exact words in quotation marks]. All photographs come from one shoot: [light, time of day, lens, ground, colors]. Typefaces: [what kind, how large the headlines are]. A strict grid, few sizes of type, generous space, [background, ink and one accent color]. The words are spelled exactly as given, and there are no others. Avoid neon, glow, purple gradients, glass cards, badges, icons in circles, rows of identical cards and small labels above headlines.

5. **Look at each one closely.** A long picture shrinks when you open it, so cut it into columns first: \`${tool} columns market.jpg --out /workspace/shots/market.jpg\`. Would the owner show this around? Draw one that is dull, crowded or like a template once more with a better request, not with the same one. Two tries for an idea, three at most.
6. **Hand them over** small enough for a browser: \`${tool} fit market.jpg --width 1440 --out /mnt/session/outputs/market-computer.jpg\`. Write \`words.md\` and the request of each idea into \`design.md\` in memory. In your report, say for each what is special about it and which words came out wrong.

A large picture can take some minutes, and a bash call ends after about five. So start up to four at once in the background, \`nohup ... > market.log 2>&1 &\`, and look at the logs every minute or two. One that is not finished yet is never started again: both would be paid.

## From the picture to the page

1. **List what it needs** in \`assets.md\`: every photo, background, texture and drawing in the picture, with its place, its size and shape on the page, what it shows, and whether it has to be real.
2. **What is real stays real.** The owner's products and places, and everything else a visitor could buy, visit or recognize, begin with a real photo: the owner's, or a free one from \`pictures.py\`. To make a thing belong to the other pictures, show its photo with \`--like\` and write: "Keep the [thing] exactly as it is, with its shape, parts, colors and lettering. Change only the light, the ground and the background." Then compare the two at full size. If anything about the thing itself is different, take the real photo as it was, and match only its crop and its colors. That is also all you do with photos of real people. A logo is the owner's file, and never drawn anew.
3. **Make the rest in one style.** Make the most important picture first. It sets the light, the lens and the colors, so show it with \`--like\` for every other one, and describe the light with the same words. Take the nearest \`--shape\` and crop. There is no lettering in them: words are always text on the page. Nobody made this way is passed off as staff, customer or shop of the owner.
4. **Make them light**: WebP with \`fit\`, no wider than twice their place on the page, a few hundred KB each. \`CREDITS.md\` says which ones are made with AI, and which were changed with it.
5. **Build the page** with real text, and compare it with the picture: take one of the whole page at 1440, then \`${tool} beside market.jpg page.png --out /workspace/shots/beside.jpg\`. List the differences, the largest first: proportions, sizes of type, space, crops, colors. Repair them and compare again, until a stranger would call it the same page.
6. **Where the picture is wrong, the page is right**: words, letters, pale text, things that cannot be clicked. The picture knows no phone, no movement and no states. Design those yourself, with the same idea.

## The last look

When your task asks for it, take a picture of every finished page from top to bottom and look at it in columns. For the weakest section: \`${make} --shape 4:3 --like page-columns.jpg --like section.jpg --out better.jpg - < request.txt\`

> Image 1 is my finished website: read its columns from left to right as one long page. Image 2 is the section that looks weakest. Act as the art director of a leading brand in this trade and redesign that section, so that it looks as good as the best part of the page. Keep its words, the typefaces, the colors and the real things in the photos. Change [what looks cheap about it, in your words].

Build what is better in the picture. If it is not clearly better, leave the section as it is. Twice at most for a page.`;
};

const forManager = (who: string) => `# ${SITE_HEADING}

${who} has a program that opens a page in a real browser at five sizes and finds what is broken, such as a page wider than the screen or a missing picture, and what may be, such as text that is small, pale or covered. Ask for its result in every report about a first screen or a finished page. A page that has not passed is not finished, and one that could not be checked is named as such in the brief. The program does not say whether a page is good. That is for you to judge from the pictures.`;

const forDesigner = (others: boolean) => `# ${SITE_HEADING}

\`${TASTE}\` leads the design of every page you make: open its \`SKILL.md\` before the first idea and work by it.${others ? " Your other design skills only help with a detail that it leaves open. Do not mix their looks into it." : ""} Where it wants less than your task does, such as one direction or a still page, your task counts.

It has a program that opens a page in a real browser at five sizes. Run it on every first screen and on every finished page, from \`/workspace/sketches\`:

\`${LOOK} <index.html or http://localhost:3000/page> --kind site\`

- \`--kind\` is \`site\`, \`product\`, \`software\`, \`portfolio\`, \`place\` or \`dashboard\`. Add \`--full\` for a page that is complete down to its end.
- A line with FIX is broken: repair it and run it again. A line with REVIEW may be: look at that place in the picture, then repair it or have a reason not to. If it ends with 2, it could not look at the page: find out why.
- A page has passed when it ends with 0 and you have looked at every REVIEW.
- It finds what is broken, not what is dull. So look at its pictures yourself, at full size, before you call a page done.
- Say in your report which pages passed, which REVIEW you left as it is and why, and which pages you could not check.`;
