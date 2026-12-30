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
2. **Script** (${who((id) => isWriter(member(c, id))) || "you"}). What is said, and a list of all shots with their seconds, how near each one is, and how it goes over into the next. Read it as a stranger. The first two seconds have to make sense without sound, every shot shows something new, and it ends right after its best moment.
3. **Sound** (${makes}). The voice, if there is a narrator, then the music. How long they really are decides how long every shot is. So the list of shots is brought in line with them before any picture is made.
4. **Pictures** (${makes}). First the look, written down once in \`look.md\` in the folder of the job. Unless the owner wants it to look real, choose one in which small mistakes do not show, such as clay, paper, a drawing or silhouettes. A place with two or more shots gets a sheet of views, so that it stays the same place. Then every shot as a still picture. Up to five shots that carry the video are made in two versions, and the better one stays. Somebody who did not make them looks at all of them side by side: the same people, light and colors everywhere, and nothing strange about hands, faces or lettering. No clip is paid for before that.
5. **Clips** (${makes}). The approved pictures are set in motion, by a service for clips or with code. A few tries for a shot, and only the best one stays. It is measured where each clip begins and stops to be good.
6. **Cut** (${cuts || makes}). To the voice and the beat, from one movement into the next, with sound under every shot, captions, and a little film grain over everything.
7. **Two checks**, by two who did not make it.
   - The technical one is yours: \`${CHECK} <video> --shape 9:16 --seconds 38 --sheet /workspace/check/<name>\`. It measures the file, the loudness, the length, black, still or silent moments, and whether the movement stops before a cut. What it calls "wrong" has to be fixed. What it marks with "look" is on purpose or a mistake, and you decide which.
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
- Say for every shot how near we are, and change it clearly from one shot to the next: wide to see where we are, close for what matters. Two shots in a row from nearly the same place look like a mistake. Not all shots are equally long either, because that looks as if a machine had cut it.
- Plan every cut where you say what is seen: what is still moving when the shot ends, and what is heard across the cut. "Close: the knife goes into the crust. Cut while it moves, and the crunch comes a moment before the picture."
- A story is told in cuts. One long take without any is for a moment that needs it. It has 30 seconds at most, and costs more tries.
- Who or what comes back in several shots is described with the same words every time, because every picture is made by itself.
- Avoid what AI pictures get wrong: crowds, many hands, lettering, several things that happen at once.
- End right after the best moment, without a summary.
- A video can be made up: a story, its people and its world need no sources. Wherever your instructions say that you never invent facts, they mean that ${MADE_UP}. Look for sources only if your task asks for facts.`;

/** One picture with many views of a place, so that all shots there have the same walls, light and clothes. */
const SHEET = `
- A place with two or more shots gets a sheet of views before its first shot: one picture in the shape of the video with nine fields, three by three, that shows the place with the people in it from nine sides, three wide, three medium, three close. It costs as much as one picture. Look at every field, and make the sheet again if a person or a wall is not the same in all of them. For each shot, cut out the field that suits it, such as \`crop=iw/3:ih/3:iw/3*2:0\` in ffmpeg for the one at the top right. Show it as the first \`--like\`, with the person and the place after it, and ask for exactly this view as one full picture.`;

const TAKES = `
- Make a clip about a second longer than its shot. Movement often dies away at the end of a clip, and that part is cut off.
- Shots are joined by cuts. \`--go-on\` is only for one long take, and \`--last\` for a movement that has to arrive somewhere, such as the first picture of the next shot.
- For the clips that stay, run \`${CHECK} --clips shots/01.mp4 shots/02.mp4\`, in the order of the video. It says from where to where each one can be used, whether it cuts by itself, and its colors at both ends. Write that into \`takes.md\` for whoever cuts. A clip that cuts by itself, or that hardly moves although it should, is a try that did not work.`;

function making(c: ProjectConfig, id: string): string {
  const media = mediaOf(c, id);
  return `# From the script to the clips

Every step costs more than the one before, so work in this order, and stop where your task stops.

1. **Sound.** The voice, if there is a narrator, then the music. Write how long every file really is into the list of shots, and change the seconds of the shots to fit.
2. **The look**, in \`look.md\` in the folder of the job, on one page: the colors as codes, the light, the camera, the material, and what never appears. It goes word for word into the description of every picture and clip.
3. **A still picture of every shot.** ${media?.pictures ? "People and places that come back are made alone first, and shown with `--like` in every picture they are in. Then comes the sheet for each place, see below. " : ""}Make two versions of up to five shots that carry the video, and keep the better one. Then put all of them side by side into one picture, in the order of the video, for somebody else to check.
4. **Clips**, only from pictures that were approved${media?.clips && media.pictures ? ", each beginning with its picture (`--first`)" : ""}. A few tries for a shot, and the best one stays. Note in \`takes.md\` which one it is, and what was wrong with the others.

- One movement in each shot, and one movement of the camera at most. That looks better than two, and fails less often.${media?.pictures ? SHEET : ""}${media?.clips ? TAKES : ""}
- Leave lettering, captions and film grain to the cut. Do not enlarge anything with an AI upscaler: it makes skin and surfaces look like plastic.`;
}

const CUTTING = `# The cut

- Cut to the voice, and to the beat where nobody speaks. In a Short, something changes about every two seconds: a cut, a movement, a word on the screen. Longer videos can breathe.
- First run \`${CHECK} --clips\` with all shots in the order of the video. It says from where to where each one can be used. Cut off the rest: many clips begin or end nearly still, and there a cut shows.
- Cut while something moves, and go on with a shot that moves the same way or answers it. Never on a still moment, unless that is the point.
- Every shot has sound under it, such as steps, wind or a room. It is quiet only on purpose.
- Sound crosses the cuts. The next shot is heard a quarter to half a second before it is seen, or the last one runs on, and one quiet sound of the room lies under all shots of a place. Picture and sound that change at the same moment every time sound chopped.
- Neighboring shots of the same place have the same light. Compare what the program says about their colors, and move one of them, such as \`lutyuv=y=val+4:u=val-2:v=val+1\` for one that is 4 darker. A few steps are enough: a close view is a little different by itself.
- Give the video as many pictures a second as the clips have. If a clip goes on in a second file, leave out the first picture of that one if it is the same as the last one before.
- Captions have at most two short lines and stay away from the edges. In an upright video, the lowest fifth and the right edge belong to YouTube's buttons.
- At the end, a little film grain goes over everything, so that all shots seem to come from one camera, such as \`noise=alls=6:allf=t+u\` in ffmpeg. Do not enlarge anything with an AI upscaler.
- Write down what is heard, with its seconds, in a text file beside the video. Whoever checks it as a stranger gets that and not the script.
- Before you report, run \`${CHECK} <video> --shape 9:16 --seconds 38 --sheet /workspace/check/<name>\`, with the shape and the length from your task. Fix everything it calls "wrong". Say in your report for every "look" whether it is on purpose. Then look at the pictures that end in \`-cuts-01.jpg\`, with the last picture before every cut beside the first one after it: the same light and clothes in the same place, and a clear change of how near we are.
- If a shot is too weak to save, say which second it is and what is wrong with it, instead of hiding it.`;
