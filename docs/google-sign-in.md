# One click for YouTube and Google Colab on your website

On the website, people can connect their YouTube channel and Google Colab with one click each. For that, whoever runs the
website makes **two keys at Google for everybody**, once: one for YouTube and one for Colab. Google wants them
[apart](https://support.google.com/cloud/answer/15549257), because agents use Colab, and only EverLoop itself uses YouTube. You can make just one of them.
Without a key nothing is broken: the page then shows only the manual way, where everybody makes a key of their own.

There is no server to run. Each key is two settings at Vercel, and a small program
([`api/sign-in.ts`](../api/sign-in.ts)) uses it when somebody signs in, and when a sign-in is renewed. It keeps nothing.

The steps are in this order for a reason. Take about half an hour, then wait for Google.

## 1. A domain of your own

Google checks who owns the address, and nobody can prove that for `vercel.app`.

1. In your project at Vercel, open "Settings", "Domains", and add your domain. A part of it is fine too, such as
   `office.example.com`.
2. Open the website at that address. From now on this is **the** address: a browser keeps everything for one
   address, so whoever used the old one has to bring a backup over.
3. Look at `https://YOUR-DOMAIN/about` and `https://YOUR-DOMAIN/privacy`. Google will read both.

If the browser ends up at `www.`, use the address with `www.` in all steps below.

## 2. The app at Google

Use the Google account that should own this for good, and stay in it for all steps.

1. [Create a project](https://console.cloud.google.com/projectcreate). The name is `EverLoop`. Do not use the
   project of a key you made for yourself.
2. Turn on ["YouTube Data API v3"](https://console.cloud.google.com/apis/library/youtube.googleapis.com) and the
   ["Colab API"](https://console.cloud.google.com/apis/library/colaboratory.googleapis.com) for it.
3. [Set up the app](https://console.cloud.google.com/auth/overview): the name is `EverLoop`, the audience is "External".
4. ["Branding"](https://console.cloud.google.com/auth/branding): add the logo if you like, and enter

   | Field | What to enter |
   |---|---|
   | Application home page | `https://YOUR-DOMAIN/about` |
   | Privacy policy link | `https://YOUR-DOMAIN/privacy` |
   | Authorized domains | your domain without the part in front, such as `example.com` |

5. ["Data Access"](https://console.cloud.google.com/auth/scopes): "Add or remove scopes", and add
   `https://www.googleapis.com/auth/youtube` and `https://www.googleapis.com/auth/colaboratory`. Nothing else.
6. ["Audience"](https://console.cloud.google.com/auth/audience): "Publish app". Otherwise every sign-in ends after 7 days.
7. ["Clients"](https://console.cloud.google.com/auth/clients/create): make two. The type of both is "Web application", and under
   "Authorized redirect URIs" both have `https://YOUR-DOMAIN/google`.

   | Name | For | "Use this client for an AI-powered agent" |
   |---|---|---|
   | `ever-loop-website` | YouTube | leave it empty |
   | `ever-loop-agents` | Colab | tick it |

Google shows the client ID and the client secret of each. The secret is shown only once.

## 3. The settings at Vercel

In your project at Vercel, open "Settings", "Environment Variables", and add these for "Production". Mark the
secrets as "Sensitive".

| Name | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | the client ID of `ever-loop-website`, which ends in `.apps.googleusercontent.com` |
| `GOOGLE_CLIENT_SECRET` | its client secret |
| `GOOGLE_AGENT_CLIENT_ID` | the client ID of `ever-loop-agents` |
| `GOOGLE_AGENT_CLIENT_SECRET` | its client secret |

They count from the next deployment on, so choose "Redeploy" for the newest one. Open the office, "Settings",
"Accounts", and "YouTube" or "Google Colab": there is now one button, and the manual way below it. Connect your own to try it.

Until Google has checked the app, it warns that the app is not verified, and lets in **100 people in total** for YouTube. That
number never starts again, so do not share the website widely before. Google does not count the permission for Colab
as sensitive, so that one needs no check.

## 4. Google's check

1. Prove that the domain is yours in [Search Console](https://search.google.com/search-console): "Add property", "Domain", and copy the
   text it shows into the DNS settings of your domain. Use the same Google account as above.
2. "Branding": "Verify Branding", which usually takes a few minutes, and then "Publish branding".
3. ["Verification Center"](https://console.cloud.google.com/auth/verification): ask for the check of "Data access". It wants the
   text and the video below. Google says that it takes up to 10 days. It asks questions by email, so
   look at the inbox of the addresses you entered.

### The text: why EverLoop needs this permission

> EverLoop is an office in the browser where a person manages a team of AI agents. The team can make videos.
> EverLoop uses https://www.googleapis.com/auth/youtube only after the person connects their channel, and only to:
>
> 1. show the name of the connected channel (channels.list), so that they see it is the right one;
> 2. upload a video, with the title, description, thumbnail, visibility and publishing time that they approved
>    (videos.insert, thumbnails.set);
> 3. change or delete a video that was uploaded through EverLoop, when they ask for it (videos.update, videos.delete);
> 4. show whether YouTube accepted these videos, and how many views, likes and comments they have (videos.list);
> 5. if the person turns on "Team sees the views", which is off at first: put these numbers into the notes that their
>    own AI team reads before it makes the next video, in the person's own account at Anthropic. EverLoop deletes them there when the
>    person turns this off or disconnects, or else after four weeks.
>
> Every upload needs the person's approval, unless they turn that off for their own team. Narrower scopes are not enough:
> youtube.upload does not allow reading the channel or changing and deleting a video, and youtube.readonly does not
> allow uploading. The sign-in is stored only in the person's browser. The AI agents never receive it. Our server adds
> the client secret when a token is requested and stores nothing.

### The video: what to show

Record the screen in one go, in English, with the address bar in view. Upload it to YouTube as "Unlisted". Two to three minutes are enough.

1. Open `https://YOUR-DOMAIN/about`, then "Open the office".
2. "Settings", "Accounts", "YouTube", "Connect YouTube".
3. Google's page: click into the **address bar** and show the part with `client_id=`. Google looks for it. Then show the app name
   "EverLoop", what it asks for, and allow it.
4. Back in the office: the name of the channel, and "Connect".
5. "Posts": "Add a video of your own", change the title, and choose a time. Say yes to it.
6. The video in YouTube Studio, planned for that time.
7. Back in the office: change its title, then take it back. Show in YouTube Studio that it is gone.
8. "Posts", the channel, "Team sees the views": turn it on, and off again.
9. "Disconnect".

## Good to know

- **Anthropic renews the sign-in for Colab** through your website, about once an hour while a team works, because the
  secret is only there. If the website is gone, teams go on without graphics cards.
- **Everybody shares one allowance.** YouTube counts per project: 100 uploads a day, for all visitors together, unless Google
  raises it. Whoever connects manually has an allowance of their own.
- **It works only at your domain.** Previews and the old `vercel.app` address show the manual way, because Google
  brings nobody back there.
- **If the secret gets out,** make a new one for the same client, put it into Vercel and redeploy. Nobody has to sign in again.
  With a new client, everybody has to.
- **To turn it off,** remove the settings and redeploy. Channels that were connected with one click then
  stop posting until their owners connect manually, and teams have no graphics cards. What is planned on YouTube still goes out.
