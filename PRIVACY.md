# Privacy

Last changed: December 28, 2026

EverLoop is a program that you run on your own computer, with your own accounts and keys. The people
who make EverLoop have no server that it talks to. They get no data from you, and there are no
statistics, no ads and no cookies.

This also holds if you see an app called `ever-loop-app` or `personal-mode-app` when you sign in at
Google: that is your own copy of EverLoop, with a key that you made yourself.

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

One thing is different. Anthropic does not let websites start sessions directly, so requests about your team,
its sessions, notes, files and sign-ins go through the website's own address, together with your Anthropic key. That relay passes them
on and stores nothing. The company that hosts the website, Vercel, sees them pass, and keeps its usual records of requests, such as
the time, the address that was asked and your IP address. Everything else goes from your browser directly to the services below.
If you do not want that, run EverLoop on your own computer.

## Who gets what

EverLoop sends data only to services that you connect yourself, and only what they need for their part:

| Service | What it gets |
|---|---|
| Anthropic | your jobs, messages and files for the team, and what the team works on |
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
  what your team hands in.
- **What it keeps:** the sign-in, the name and id of the channel, and which videos it uploaded and when, in
  `.everloop/` on your computer. Which videos it uploaded and when is also in your backups, and the sign-in with
  the channel is in your key file, if you use them. The numbers are not saved. They are gone when you close the office.
- **Who else gets it:** nobody. The AI agents never get your sign-in or anything that EverLoop reads from
  YouTube. They only make the videos and hand them in.
- **How to end it:** choose "Disconnect" in the office, under "Posts" and your channel. That deletes the
  sign-in and what came from YouTube on your computer at once, and tells Google to end the access, unless GPU time uses
  the same key. You can always end it yourself in
  [Google's security settings](https://security.google.com/settings/security/permissions). Your videos
  stay on YouTube until you delete them there.

## Graphics cards from Google

If you connect Google Colab, the sign-in is also kept in a vault of your own Anthropic account, because your
team works there. "Disconnect Google" deletes it in both places.

## Clips, pictures and music from Google

If you connect Google AI Studio, its key is also kept in a vault of your own Anthropic account, because your
team works there. The agents never see it. "Disconnect" deletes it in both places. You can also delete the key
itself, in Google AI Studio.

## Questions

Ask on [GitHub](https://github.com/juansebsol/ever-loop/issues). Please do not post anything private there.
