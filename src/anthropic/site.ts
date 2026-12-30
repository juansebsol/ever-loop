import type { ProjectConfig } from "../config/schema.ts";
import { TASTE } from "../people.ts";
import { displayName, MANAGER, roleOf, skillsOf, teamIds } from "./resources.ts";

/**
 * How a website gets its look. A designer makes three first screens, one is
 * chosen, and the product grows out of it: that part is in the instructions of
 * the roles. Here is what depends on the team, which is the main design skill
 * with its check of a finished page.
 */

export const SITE_HEADING = "The check of a page";

/** Where the platform puts the skills of an agent. */
const LOOK = `node /workspace/skills/${TASTE}/scripts/look.mjs`;

const isDesigner = (c: ProjectConfig, id: string): boolean => roleOf(c, id) === "designer";

/** Whether somebody on the team makes pages and pictures, and so gets the program that finds free photos. */
export const hasDesigner = (c: ProjectConfig): boolean => c.mode === "build" && teamIds(c).some((id) => isDesigner(c, id));

/** One of the designs that the owner could choose from, with the names of its pictures. */
export interface Picked {
  name: string;
  pictures: string[];
}

/** What the team is told when the owner approves a plan and picks one of the designs that came with it. */
export function pickedText({ name, pictures }: Picked, work: ProjectConfig["work"]): string {
  const shown = pictures.length ? ` (${pictures.map((f) => `\`${f}\``).join(", ")})` : "";
  return work === "software"
    ? `I choose the first screen "${name}"${shown}. The product grows out of it: go on from its files in \`first-screens/\`, and leave the other ones out.`
    : `I choose the design "${name}"${shown}. Go on with it, and leave the other ones out.`;
}

export function siteSection(c: ProjectConfig, id: string): string[] {
  if (c.mode !== "build") return [];
  const checks = (who: string) => isDesigner(c, who) && skillsOf(c, who).includes(TASTE);
  if (id === MANAGER) {
    const who = teamIds(c).filter(checks);
    return who.length ? [forManager(who.map((d) => displayName(c, d)).join(" or "))] : [];
  }
  return checks(id) ? [forDesigner(skillsOf(c, id).length > 1)] : [];
}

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
