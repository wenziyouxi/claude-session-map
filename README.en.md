# Claude Session Map

> See which folders on your computer have Claude Code conversations.

Claude Code keeps every session transcript under `~/.claude/projects/`, in folders named after the encoded project path. Over time it becomes hard to answer: **Where did I leave off on this project? Does that renamed folder still have history? Which directories no longer exist?**

This local tool maps transcripts back to real folders and shows them in a dashboard.

[简体中文](README.md) · **English**

![Claude Session Map](docs/screenshot-project.png)

## Features

- **Folder map**: browse every folder that has conversations, grouped by drive and directory, with session count, recent activity, and whether the folder still exists
- **Session list**: preview, message count, token usage, file size, model, and git branch for each session
- **Full transcript**: user / assistant messages, tool calls, timestamps, and model; system notifications and tool-result noise are filtered out
- **Global search**: search every session body, including tool results; results are labeled by source and message hits come first
- **One-click resume**: copy a `claude --resume` command for `cmd` or `PowerShell`
- **Rename / move handling**: map an old transcript path to the folder's new location; parent-directory mappings apply to children, and mappings can be removed
- **Filters**: hide system folders, show only missing folders, or include projects with no sessions
- **Local-first**: read-only transcripts, server bound to `127.0.0.1`, no telemetry, no external requests

## Requirements

- Node.js **22+**
- Claude Code has used the default data directory (`~/.claude/projects`)
- Runs on Windows, macOS, and Linux; the desktop-shortcut installer is Windows-only

## Quick start

```bash
git clone https://github.com/wenziyouxi/claude-session-map.git
cd claude-session-map

# Make the session-map command available globally (no npm install needed; zero dependencies)
npm link

session-map
```

Your browser opens `http://127.0.0.1:8788`.

Without `npm link`, run it directly:

```bash
node bin/session-map.mjs
```

### Windows desktop shortcut

```bash
npm run shortcut
```

This creates a **Claude Session Map** shortcut on your desktop. Double-clicking it starts the server silently and opens the browser. The first run generates `icon.ico` and `launcher.vbs`.

### CLI options

```bash
session-map                # default port 8788; moves to the next port if busy
session-map --port 9000    # custom port
session-map --no-open      # start the server without opening a browser
session-map --refresh      # ignore the file cache and re-parse every transcript
```

## Where the data comes from

```
~/.claude/projects/<encoded-path>/<session-id>.jsonl
~/.claude.json  →  projects
```

- Encoded folder names are lossy (non-ASCII characters become `-`), so the real path is read from the `cwd` field of each message
- A session may switch between multiple `cwd` values; it is attributed to the **most frequent** one, and the UI marks it as multi-directory
- Transcripts under `subagents/` are not counted as sessions, avoiding duplicate counts and invalid resume commands
- Scan results are cached in `~/.claude-session-map/cache.json` and invalidated by file mtime + size
- Rename mappings live in `~/.claude-session-map/aliases.json`

## Renamed or moved folders

The `cwd` in a transcript is a **historical path**. Renaming a folder in Explorer/Finder does not rewrite existing transcripts. After a rename:

1. The old path is shown as “folder missing”
2. Click **Re-link…** and enter the new path
3. Historical sessions are grouped under the new path; a parent-directory mapping applies to its children
4. Use **Unlink** to undo the mapping

> Whether `claude --resume` can resume an old session from the new path depends on Claude Code's own project index. Very old sessions may still require the original path.

## Search scope

- Scans every direct session file (excluding `subagents/`)
- Searches both message text and tool results; tool-result hits are labeled
- A single session contributes at most 5 results, so one huge session cannot flood the list
- Returns at most 200 results within a 20-second budget; the UI reports how many files were actually scanned

## Privacy and security

- **Read-only**: never modifies, moves, or deletes transcripts
- **Local**: binds to `127.0.0.1` only and sends no data to any server
- Validates the `Host` header and requires a custom header for write operations, preventing cross-site calls from other pages
- Sets CSP, `X-Frame-Options: DENY`, and `nosniff`
- Rejects transcript paths that escape the projects directory; “open folder” only accepts paths found during the scan
- Search results and transcript content are HTML-escaped

## Known limitations

- Claude Code's JSONL format is internal and may change; unparsable lines are skipped and reported in the UI
- Subagent transcripts are excluded rather than shown as a nested tree
- Sessions spanning multiple directories are attributed to one directory
- `resume` commands are shell-specific: Windows offers `cmd` and `PowerShell`; other platforms offer a POSIX shell command
- The desktop-shortcut installer is Windows-only; macOS/Linux use the terminal command
- Search is a linear scan (roughly a few seconds per GB), not a full-text index yet

## Development

```bash
npm test        # node:test, no dependencies to install
```

Layout:

```
bin/session-map.mjs   CLI entry point
src/scan.mjs          scanning, parsing, cache, aliases, search
src/server.mjs        local HTTP server and API
public/               vanilla frontend
scripts/              icon and Windows shortcut helpers
test/                 node:test suite
```

Issues and PRs are welcome. If you change scanning behavior or data semantics, please add tests.

### Publishing to GitHub

```bash
git init
git add .
git commit -m "Initial commit"
gh repo create claude-session-map --public --source=. --remote=origin --push
```

The `repository` field in `package.json` currently points to `wenziyouxi/claude-session-map`; update it if your account or repo name differs.

## License

[MIT](LICENSE)
