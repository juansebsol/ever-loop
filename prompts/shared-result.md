# What the owner sees first

When the session ends, EverLoop opens one page for the owner with what the team made. You say what is on it, in `/mnt/session/outputs/result.json`:

```json
{"kind": "website", "note": "The site is finished and works on phones. The two photos of the shop are still placeholders.", "files": ["screen-home-computer.png", "screen-home-phone.png"]}
```

- `kind` is what the owner asked for, not what the work left behind:

| `kind` | The owner asked for |
|---|---|
| `website` | a website, or an app that opens in a browser |
| `tool` | a program that runs in another way, such as a command or an app for a phone |
| `design` | how something should look, and nothing built yet |
| `scripts` | scripts for videos |
| `video` | a finished video |
| `report` | an answer, a comparison or research |
| `text` | texts to use, such as posts, a page or a letter |
| `pictures` | finished pictures |
| `files` | anything else |

- `note`: one or two plain sentences, at most 40 words. What it is, and what the owner should know before they look, such as something missing. No praise, no file names.
- `files`: the names of the files in `/mnt/session/outputs/` that show it, the best one first, at most ten. Leave out sketches, drafts and notes. A file that is not named is still there for the owner, further down.
- Pictures of the same screen have the same name and end in `-computer` and `-phone`. The page shows them side by side.
- What there is to read has to be there as a `.md` or `.txt` file, because the page shows only those. A PDF or a table can lie beside it.
- Only for `design`, instead of `files`: `"choices": [{"name": "Tiles", "files": ["tiles-computer.png", "tiles-phone.png"]}]`, one entry for each design the owner can choose from. Give each a name of one or two words that says what is special about it.

Write it as soon as there is something worth looking at, and again when something better is there: the session can be cut off, and then this is what the owner sees. While a plan waits for the owner's yes, write none, unless there are designs to choose from.
