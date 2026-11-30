# Tokenbar

A tiny always-on-top bar for the bottom of your screen that shows how many tokens you've burned through **Claude Code**: in the last hour, today, this week, and all time.

![Tokenbar](docs/screenshot.png)

- **No login, no API key.** It reads the usage logs Claude Code already writes on your machine. Install it and it picks up your account's usage on that machine.
- **Nothing leaves your computer.** No network calls, no telemetry.
- **Live.** Updates every 5 seconds, with a 24-hour activity strip right in the bar.
- **Fits in.** Uses your system font and follows your light or dark theme.
- **Cheap to run.** Log files are read incrementally, so even gigabytes of history only get parsed once.
- **Mac, Windows, and Linux.**

## Install

Grab the latest build for your OS from [Releases](https://github.com/eliamsd/tokenbar/releases):

| OS | File |
| --- | --- |
| macOS | `Tokenbar-x.y.z.dmg` (or `-mac.zip`) |
| Windows | `Tokenbar Setup x.y.z.exe` (or the portable `.exe`) |
| Linux | `.AppImage` or `.deb` |

> **macOS:** the build isn't notarized yet, so the first time, right-click the app → **Open** → **Open**.
> **Windows:** SmartScreen may warn about an unknown publisher → **More info** → **Run anyway**.

Or run it from source:

```bash
git clone https://github.com/eliamsd/tokenbar.git
cd tokenbar
npm install
npm start
```

## Using it

| Action | What happens |
| --- | --- |
| Click `⌃` | Open the details: pick a period, see input / output / cache figures and a 24-hour or 7-day chart |
| Drag the bar | Move it anywhere. It remembers where you put it |
| Right-click the bar / tray icon | Options: count cache reads, week start day, launch at login, reset position, quit |
| `Ctrl/Cmd + Shift + U` | Show / hide |

There's also a terminal version:

```bash
npx tokenbar            # or: npm run cli
npx tokenbar --no-cache # totals without cache reads
```

## What counts as a "token"

Every Claude response logs four numbers. Tokenbar shows all four in the detail panel:

- **Input**: new prompt tokens
- **Output**: tokens Claude generated
- **Cache write**: context written to the prompt cache
- **Cache read**: context re-read from the cache (usually by far the biggest number, since every turn re-reads the conversation)

The headline totals include all four by default. Turn off **Count cache reads** if you'd rather see "fresh" tokens only.

Periods: **1H** is a rolling 60 minutes, **Today** starts at your local midnight, **Week** starts Monday (switchable to Sunday), **All time** is everything in your logs.

## Where the data comes from

Claude Code writes session logs as JSONL to:

- `~/.claude/projects/`
- `~/.config/claude/projects/` (newer versions / `XDG_CONFIG_HOME`)
- anything in `CLAUDE_CONFIG_DIR` (comma-separated for multiple)

Tokenbar reads the `usage` field on each assistant response and dedupes responses that get split across several log lines.

**Limits worth knowing:**

- It counts **Claude Code** usage only. Chats on claude.ai or in the desktop/mobile apps don't write local logs, and Anthropic doesn't offer a public API for that usage.
- It counts usage **on this machine**. If you use Claude Code on two computers, each one shows its own numbers.
- "All time" means as far back as your logs go. Claude Code cleans up old sessions after a while (`cleanupPeriodDays` in its settings), so set that higher if you want a longer history.

## Development

```bash
npm test          # parser tests
npm start         # run the widget
npm run dist      # build installers for your current OS into dist/
```

Open `src/renderer/index.html` straight in a browser to work on the UI with demo data (`?expanded=1&period=week`).

Push a tag like `v0.1.0` and GitHub Actions builds macOS, Windows, and Linux installers and attaches them to a release.

```
src/
  usage.js      log discovery, incremental JSONL reader, aggregation
  main.js       window, tray, shortcuts, polling
  preload.js    safe bridge to the UI
  renderer/     the bar + detail panel
bin/cli.js      terminal version
test/           node:test suite
```

## License

MIT © Eliam Udani

Not affiliated with or endorsed by Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic.
