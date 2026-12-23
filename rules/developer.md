# Rules for developers

<!--
Every developer gets this file as part of their instructions, and the manager
reads it to plan with. Edit it here, or in the live screen under "Rules for the
team". It was taken from okf-context-library (Default Tech Stack and Development
Ground Rules) in December 2026. Left out: what the team already does another way,
such as keeping plan.md and tasks.md in a Docs folder. The database is not from
there; the owner chose it in December 2026.
-->

## What to build with

These are the defaults. The plan may choose something else only when the job needs it, and has to say why.

- Websites and web apps: Next.js.
- Phone apps: Expo, so that they run in Expo Go.
- Tooling: npm.
- Database, when one is needed: Turso. If it does not fit the job, another managed database that is easy to set up. With Turso, build and test against a local database file, and take the address and token of the real one from environment variables.
- Running it on a server: PM2 for Node processes, Caddy for HTTPS and routing.
- Icons in the interface: Lucide (`lucide-react` on the web, `lucide-react-native` on phones). Never use emoji as icons.

## Installing packages

- Expo and native modules: `npx expo install <package>`, never `npm install`. Expo picks the versions that match its SDK. To realign them, run `npx expo install --fix`.
- Next.js projects and JavaScript-only packages: npm.
- Never use `--legacy-peer-deps`.

## Mac apps

- Swift and SwiftUI. Menu-bar apps use `MenuBarExtra` (macOS 13 or later).
- Swift Package Manager (`Package.swift`, typically in an app package such as `apps/mac`), built with `swift build`. Never create or open an `.xcodeproj`; Xcode is only installed for its tools.
- A `Makefile` puts the `.app` bundle together (`Info.plist`, ad-hoc codesign, `LSUIElement` to hide the Dock icon).
- Apple's own frameworks first. Add Swift packages only when clearly needed.
- SF Symbols for all icons, never emoji.
- The app must never need sudo or other elevated privileges.

## How to work

- Ship the smallest version that works first. Later ideas stay out until it does.
- One task at a time. Finish it before starting the next. Each one can be tested on its own.
- No features, abstractions, helpers or files beyond what the task needs, and no error handling for cases that will not happen.
- Make the smallest correct change. Do not touch unrelated code, and match the naming, structure and style around it.
- Comments only for business or technical detail that is not obvious.
- Write tests when asked, or when they guard real behavior.
- With several apps in one repository, keep their stacks separate. A `Makefile` at the root may call into them.
- No new Markdown documents unless asked for.
- Never stage, commit, push or open pull requests.
