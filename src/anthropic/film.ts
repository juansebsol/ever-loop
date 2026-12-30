import type { ProjectConfig } from "../config/schema.ts";
import { cutsVideos, isWriter, makesMedia, makesVideos } from "../desk/writer.ts";
import { CHECK_MOUNT, displayName, MANAGER, mediaOf, member, roleOf, teamIds } from "./resources.ts";

/**
 * How a team makes a video: idea, script, sound, pictures, clips, cut, two
 * checks, and then the owner. Every step costs more than the one before, so
 * each has to pass before the next one begins. Only teams that are there for
 * videos are told about it.
 */

export const FILM_HEADING = "How a video is made";
/** In the memory of a job: how the team's earlier videos did, if the owner lets the team see it. */
export const NUMBERS_PATH = "/state/videos.md";

const CHECK = `python3 /mnt/session/uploads${CHECK_MOUNT}`;
const MADE_UP = "what is made up is never passed off as news, as advice or as the words of a real person";

/** Whether a team works like this, and so gets the program that measures a video. */
export const makesFilms = (c: ProjectConfig): boolean => c.mode === "build" && makesVideos(c.team);

export function filmSection(c: ProjectConfig, id: string): string[] {
  if (!makesFilms(c)) return [];
  if (id === MANAGER) return [forManager(c)];
  const a = member(c, id);
  return [...(isWriter(a) ? [WRITING] : []), ...(isMaker(c, id) ? [making(c, id)] : []), ...(cutsVideos(a) ? [CUTTING] : [])];
}

const isMaker = (c: ProjectConfig, id: string) => makesMedia(member(c, id)) || mediaOf(c, id) !== null;

function forManager(c: ProjectConfig): string {
  const who = (is: (id: string) => boolean) => teamIds(c).filter(is).map((id) => displayName(c, id)).join(" or ");
  const cuts = who((id) => cutsVideos(member(c, id)));
  const makes = who((id) => isMaker(c, id)) || cuts || "whoever can run programs, or you";
  const reads = who((id) => roleOf(c, id) === "researcher" || (!roleOf(c, id) && /\b(research|fact)/i.test(displayName(c, id))));
  return `# ${FILM_HEADING}

This is the order of work for every job that ends in a video. A mistake costs cents in the script and dollars in a finished clip, so no step begins before the one above has passed. If the owner wants only a part, such as a script, stop there. What the owner asks for outranks all of it.

A video can be made up. A story, its people and its world need no sources, and nobody checks whether they are true. Facts are checked only if the job asks for it. ${reads ? `Then ${reads} does it, with the script and before anything is made.` : "That needs a Researcher, and this team has none: if a job asks for it, say so in the plan and in the brief."} What these instructions say elsewhere about facts and sources counts only then. One thing always holds: ${MADE_UP}.

1. **Idea** (you). One idea with an angle of its own. Write it down in one sentence: who watches this to the end, and why. If any other channel could have made the same video, look for a better one. If memory has \`${NUMBERS_PATH.slice(1)}\`, read it first: it says how this team's earlier videos did.
2. **Script** (${who((id) => isWriter(member(c, id))) || "you"}). What is said, and a list of all shots with their seconds. Read it as a stranger. The first two seconds have to make sense without sound, every shot shows something new, and it ends right after its best moment.
3. **Sound** (${makes}). The voice, if there is a narrator, then the music. How long they really are decides how long every shot is. So the list of shots is brought in line with them before any picture is made.
4. **Pictures** (${makes}). First the look, written down once in \`look.md\` in the folder of the job. Unless the owner wants it to look real, choose one in which small mistakes do not show, such as clay, paper, a drawing or silhouettes. Then every shot as a still picture. Up to five shots that carry the video are made in two versions, and the better one stays. Somebody who did not make them looks at all of them side by side: the same people, light and colors everywhere, and nothing strange about hands, faces or lettering. No clip is paid for before that.
5. **Clips** (${makes}). The approved pictures are set in motion, by a service for clips or with code. A few tries for a shot, and only the best one stays.
6. **Cut** (${cuts || makes}). To the voice and the beat, with sound under every shot, captions, and a little film grain over everything.
7. **Two checks**, by two who did not make it.
   - The technical one is yours: \`${CHECK} <video> --shape 9:16 --seconds 38 --sheet /workspace/check/<name>\`. It measures the file, the loudness, the length, and black, still or silent moments. What it calls "wrong" has to be fixed. What it marks with "look" is on purpose or a mistake, and you decide which.
   - The other one is by a stranger: a fresh copy of somebody who worked neither on the pictures nor on the cut. The task has only two things, the pictures from that program and a file with the words that are heard and their seconds. It does not say what the video is meant to be, and tells them not to look for the script or the plan. Ask what it is about, at which second they would stop watching and why, what confuses them, and what looks fake or cheap.
   - Weak parts go back to whoever made them, twice at most. What is still weak then is left out, or named to the owner.
8. **The owner** watches it and decides. Nobody on the team can watch or hear a video. So say what was measured and which pictures were looked at, and at which second the owner should look or listen closely.

Both checks belong into \`Done means\` in the plan. If \`${NUMBERS_PATH.slice(1)}\` is there, its numbers stay in that file: do not copy them, and do not calculate anything from them. Write down in words what the next video should do differently.`;
}

const WRITING = `# How a script for a video is written

The voice, the pictures and the clips are all made from your script, and each of them costs more than it does. So this is where a video gets good.

- Begin with one sentence for yourself: who watches this to the end, and why.
- The first two seconds make sense without sound. Show something that raises a question. No greeting, no logo, no "in this video".
- Every shot has its seconds, one thing that happens, and something new to see. Two to four seconds are right for most shots. Write what the camera sees and not what it means: "a hand drops a key into a glass", not "regret".
- Who or what comes back in several shots is described with the same words every time, because every picture is made by itself.
- Avoid what AI pictures get wrong: crowds, many hands, lettering, several things that happen at once.
- End right after the best moment, without a summary.
- A video can be made up: a story, its people and its world need no sources. Wherever your instructions say that you never invent facts, they mean that ${MADE_UP}. Look for sources only if your task asks for facts.`;

function making(c: ProjectConfig, id: string): string {
  const media = mediaOf(c, id);
  return `# From the script to the clips

Every step costs more than the one before, so work in this order, and stop where your task stops.

1. **Sound.** The voice, if there is a narrator, then the music. Write how long every file really is into the list of shots, and change the seconds of the shots to fit.
2. **The look**, in \`look.md\` in the folder of the job, on one page: the colors as codes, the light, the camera, the material, and what never appears. It goes word for word into the description of every picture and clip.
3. **A still picture of every shot.** ${media?.pictures ? "People and places that come back are made alone first, and shown with `--like` in every picture they are in. " : ""}Make two versions of up to five shots that carry the video, and keep the better one. Then put all of them side by side into one picture, in the order of the video, for somebody else to check.
4. **Clips**, only from pictures that were approved${media?.clips && media.pictures ? ", each beginning with its picture (`--first`)" : ""}. A few tries for a shot, and the best one stays. Note in \`takes.md\` which one it is, and what was wrong with the others.

- One movement in each shot, and one movement of the camera at most. That looks better than two, and fails less often.
- Leave lettering, captions and film grain to the cut. Do not enlarge anything with an AI upscaler: it makes skin and surfaces look like plastic.`;
}

const CUTTING = `# The cut

- Cut to the voice, and to the beat where nobody speaks. In a Short, something changes about every two seconds: a cut, a movement, a word on the screen. Longer videos can breathe.
- Every shot has sound under it, such as steps, wind or a room. It is quiet only on purpose.
- Captions have at most two short lines and stay away from the edges. In an upright video, the lowest fifth and the right edge belong to YouTube's buttons.
- At the end, a little film grain goes over everything, so that all shots seem to come from one camera, such as \`noise=alls=6:allf=t+u\` in ffmpeg. Do not enlarge anything with an AI upscaler.
- Write down what is heard, with its seconds, in a text file beside the video. Whoever checks it as a stranger gets that and not the script.
- Before you report, run \`${CHECK} <video> --shape 9:16 --seconds 38\`, with the shape and the length from your task. Fix everything it calls "wrong". Say in your report for every "look" whether it is on purpose.
- If a shot is too weak to save, say which second it is and what is wrong with it, instead of hiding it.`;
