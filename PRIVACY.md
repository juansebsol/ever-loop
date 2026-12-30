# Privacy

Last changed: December 29, 2026

EverLoop is a program that you run on your own computer, with your own accounts and keys. The people
who make EverLoop have no server that it talks to. They get no data from you, and there are no
statistics, no ads and no cookies. As a website it works a little differently, which is explained
[below](#if-you-use-everloop-as-a-website).

This also holds if you see an app called `ever-loop-app` or `personal-mode-app` when you sign in at
Google: that is your own copy of EverLoop, with a key that you made yourself. If the app is called `EverLoop`, you
are connecting your YouTube channel with one click [on the website](#one-click-for-youtube).

## What stays on your computer

- Your keys and sign-ins, in `.env` and in the folder `.everloop/`. They are never shown again and
  never part of the project's files on GitHub.
- Your settings, your chats with the team, and the videos and notes that EverLoop keeps for you, in
  `building/` and `.everloop/`.
- How the office looks, in the storage of your browser.

## If you use EverLoop as a website

EverLoop can also run as a website. Then the program runs in your browser, and "your computer" on this page
means the storage of your browser for that website: keys, settings, chats and videos are there, and not with the people
who made it. Clear that storage, and they are gone.

Two things go through the website's own address: your requests to Anthropic, and the one-click sign-in for YouTube. Everything
else goes from your browser directly to the services below. The company that hosts the website, Vercel, sees those two pass, and
keeps its usual records of requests, such as the time, the address that was asked and your IP address. If you do not want that,
run EverLoop on your own computer.

### Your requests to Anthropic

Anthropic does not let websites start sessions directly, so requests about your team, its sessions, notes, files and sign-ins
take that way, together with your Anthropic key. The relay passes them on and stores nothing.

### One click for YouTube

On the website, you can connect your YouTube channel and Google Colab with one click each. Then you do not make a key at Google, but use one of
the website. A part of that key is secret and must not be in your browser. So when you sign in, and about once an hour while
EverLoop uses YouTube or Colab, your browser asks Google for access through the website's own address. A small program there adds the secret part,
passes the question and Google's answer on, and stores neither of them. For Colab, Anthropic asks the same way while your team works, also when
the website is closed. Your sign-in stays in your browser, and in your key file
if you make one; the one for Colab is also in [your Anthropic account](#graphics-cards-from-google). Your videos, and everything else that EverLoop reads or changes on YouTube, go directly between your browser and Google.

## Who gets what

EverLoop sends data only to services that you connect yourself, and only what they need for their part:

| Service | What it gets |
|---|---|
| Anthropic | your jobs, messages and files for the team, and what the team works on; if you turn it on, how many views, likes and comments the videos of your team have |
| GitHub | finished work, in your own repository; and your backups, in a private one, if you turn them on |
| Vercel | a website that you want to preview |
| ElevenLabs | what is said in a call, and the script of a video, if you use its voices for them |
| Google AI Studio | what your team wants to have made: descriptions of clips, pictures and music, pictures that belong to them, and the script of a video if one of its voices reads it |
| Google Colab | the programs that your team runs on its graphics cards |
| YouTube | the videos you post, with their texts |

What they do with it is in their own privacy policies. Your team also opens websites for its work, from
Anthropic's cloud and not from your computer. The free voices are downloaded once and then run on
your computer.

## Backups

If you connect GitHub under "Backup", EverLoop saves your settings, your jobs with their files, your chats with the
team, and the videos and notes it keeps for you in a private repository of yours, each time you choose "Back up now".
It refuses a repository that is public. Your keys and sign-ins are not in it. They go into the key file, and
only onto your computer, when you download it. A backup stays until you delete it on GitHub.

## Your YouTube channel

If you connect a channel, EverLoop uses YouTube API Services. You then also agree to the
[YouTube Terms of Service](https://www.youtube.com/t/terms), and the
[Google Privacy Policy](http://www.google.com/policies/privacy) applies.

- **What EverLoop reads:** the name and the id of your channel, and for the videos that it uploaded
  their texts and settings, whether YouTube accepted them, and their views, likes and comments as numbers.
- **What it does with that:** it uploads the videos you said yes to, changes them or takes them back
  when you ask for it, and shows you how they are doing. If you choose "Nobody asks", it also uploads
  what your team hands in. If you turn on "Team sees the views", which is off at first, your team can read the numbers of
  its own videos before it makes the next one.
- **What it keeps:** the sign-in, the name and id of the channel, and which videos it uploaded and when, in
  `.everloop/` on your computer. Which videos it uploaded and when is also in your backups, and the sign-in with
  the channel is in your key file, if you use them. The numbers are not saved on your computer. They are gone when you close the office.
- **Who else gets it:** nobody, unless you turn on "Team sees the views". Then EverLoop writes the views, likes and comments of the videos that
  a team made into the notes of its next job, which are in your own Anthropic account. It deletes them there when you turn this off
  or disconnect, or else after four weeks; if the office is closed then, as soon as you open it again. What an agent has read also stays in the record of
  that session in your Anthropic account until you delete the session there. The agents never get your sign-in.
- **Google's rules for it:** EverLoop's use and transfer of information received from Google APIs follows the
  [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the
  Limited Use requirements. Nothing from YouTube is sold, used for ads, or used to train AI models.
- **How to end it:** choose "Disconnect" in the office, under "Posts" and your channel. That deletes the
  sign-in and what came from YouTube on your computer at once, and tells Google to end the access, unless Google Colab
  is connected through the same app at Google and would end with it. You can always end it yourself in
  [Google's security settings](https://security.google.com/settings/security/permissions). Your videos
  stay on YouTube until you delete them there.

## Graphics cards from Google

If you connect Google Colab, the sign-in is also kept in a vault of your own Anthropic account, because your
team works there. "Disconnect Google" deletes it in both places, and tells Google to end the access, unless your YouTube channel
is connected through the same app at Google and would end with it. You can always end it yourself in
[Google's security settings](https://security.google.com/settings/security/permissions).

## Clips, pictures and music from Google

If you connect Google AI Studio, its key is also kept in a vault of your own Anthropic account, because your
team works there. The agents never see it. "Disconnect" deletes it in both places. You can also delete the key
itself, in Google AI Studio.

## Questions

Ask on [GitHub](https://github.com/juansebsol/ever-loop/issues). Please do not post anything private there.
