# Daedalus

Daedalus is a self-hosted notes app for one person, laid out like OneNote: notebooks, sections and pages in columns on the left, and free-form pages where a click anywhere starts a box of text. Code blocks keep pasted code byte for byte, highlight it, and have a Copy button that gives it back unchanged. draw.io diagrams sit in the page as pictures and open in the full draw.io editor, which the app serves itself. It is a Svelte 5 web app served by a Node.js server that keeps the notes in one SQLite file and the images in a folder beside it, and it runs with `npm start`, Docker or Docker Compose.

## Quick start

With Docker, from the published image ([`rjaadi001/daedalus`](https://hub.docker.com/r/rjaadi001/daedalus) on Docker Hub, linux/amd64):

```bash
docker run -d --name daedalus \
  -p 127.0.0.1:4790:4790 \
  -v daedalus-data:/data \
  rjaadi001/daedalus:alpha-1.0
```

Open <http://localhost:4790>. The data is kept in the named volume `daedalus-data`.

With Docker Compose, from a clone of this repository, the same image:

```bash
docker compose -f deploy/compose.yaml up -d
```

This starts `rjaadi001/daedalus:alpha-1.0` with port 4790 published on `127.0.0.1`, and stores the data in a named volume.

In a container the server listens on `0.0.0.0`. While no passcode is set, it answers only `localhost`, `127.0.0.1`, `[::1]` and IP addresses as the host name, so a page on another site can't reach it by making its own name resolve to this machine (DNS rebinding). To open it under a name such as `notes.lan`, list the name in `DAEDALUS_HOSTS` (`-e DAEDALUS_HOSTS=notes.lan`) or set a passcode. Before you publish the port beyond `127.0.0.1`, set a passcode (`DAEDALUS_PASSCODE`, or Settings → Security): without one, anyone who can reach the port can read and change every note. See [Reaching Daedalus from other devices](docs/configuration.md#reaching-daedalus-from-other-devices) and [Host names](docs/configuration.md#host-names).

From a clone, with Node.js 22.13 or later:

```bash
npm ci && npm run build && npm start
```

The server listens on `127.0.0.1:4790` and keeps its data in `./data`. `npm run build` downloads the pinned draw.io release from GitHub and checks its SHA-256.

To build the image yourself, see [Install](docs/install.md).

## Features

- Notebooks, sections and pages, with subpages two levels deep, in three resizable columns. Reorder and nest by dragging or from the keyboard; move a page to another section with **Move to…**.
- Free-form pages: click an empty spot to start a box, drag boxes by their grip, set a width from the right edge. Boxes snap to an 8 px grid; the page grows right and down.
- Rich text in boxes: headings, bold, italic, underline, strikethrough, inline code, highlight, links, bulleted, numbered and check lists, quotes and dividers, with Markdown-style shortcuts.
- Code blocks edited with CodeMirror 6: text kept exactly as pasted (only line endings become LF), no wrapping, Tab and Shift+Tab with the block's own indentation, language detection with a language you can fix, and Copy as plain text plus preformatted HTML.
- draw.io diagrams: inserted from the toolbar or dropped and pasted as `.drawio`, `.drawio.svg`, `.drawio.png` or `.xml`, shown as an SVG preview, edited in the full editor, downloaded as `.drawio`, `.svg` or `.png`.
- Images (PNG, JPEG, GIF, WebP) pasted, dropped or picked, resized from a corner, opened full size.
- Search across all notes, code and diagram labels included (`Ctrl+E`), and find on the page (`Ctrl+F`), which reaches code lines that are not drawn yet.
- Autosave, with unsaved changes kept in the browser until the server has them. A text edit that meets a newer copy from another tab becomes a conflicting copy beside the box; text is never discarded.
- Trash for notebooks, sections and pages; backups as zip files, on demand or on a schedule; a restore takes a safety backup first.
- An optional passcode, live updates across tabs, themes from Fluent 2 colours on Material 3 (light, dark or automatic, high contrast).
- Fonts, icons and the draw.io editor are bundled, and the app makes no requests to other hosts. The draw.io files are served with a Content-Security-Policy that lets the editor load from the app's own origin only, whatever draw.io feature is used.

## Documentation

- [Install](docs/install.md): requirements, npm, Docker, Compose, the health check, upgrading, where the data lives.
- [Configuration](docs/configuration.md): environment variables, reaching it from other devices, HTTPS, the passcode, Settings.
- [Usage](docs/usage.md): notebooks, sections and pages, boxes, text, code blocks, diagrams, images, search, Trash, backups and restore, keyboard shortcuts.

## Development

The repository is an npm workspaces monorepo: `shared/` (types, the document schema, validation), `server/` (Fastify, `node:sqlite`, backups, the scheduler), `web/` (Svelte 5 and Vite), `e2e/` (Playwright), `scripts/` (the draw.io fetch) and `deploy/`.

```bash
npm ci
npm run build       # draw.io into server/vendor, web into server/public, server bundle into server/dist
npm test            # Vitest: shared, server and web
npm run typecheck   # tsc over the sources and the tests, and svelte-check
npm run e2e         # build, then Playwright (Chromium) against the built app
npm run dev         # server on :4790 (data in ./data-dev) and the Vite dev server
```

`npm run e2e` builds first, then runs the suite, then the performance checks on one worker. Each Playwright worker starts its own server on a free port with a temporary data directory. The suite needs Playwright's Chromium: `npx playwright install chromium` downloads it.

`scripts/fetch-drawio.mjs` downloads the draw.io release pinned in `scripts/drawio.json`, checks its SHA-256 and unpacks it into `server/vendor/drawio/<version>/` (git-ignored). It leaves out the files the embedded editor never loads (source maps, unminified sources, pages for other hosts); the list is `TRIM` in the script.

## Licence

MIT; see [LICENSE](LICENSE). Third-party components and their licences are listed in [NOTICE](NOTICE) and in Settings → About, and the full Apache License 2.0 is in [LICENSES/Apache-2.0.txt](LICENSES/Apache-2.0.txt). The web build also writes `THIRD-PARTY-LICENSES.txt` beside the app: every npm package bundled into the web app, with its version and the licence files it ships. The Docker image has all of these in `/app/licenses/`.

draw.io is under the Apache License 2.0. Its icon sets and stencil libraries carry an extra term, in their `LICENSE` files: they "may not be used as software assets in, distributed for use with, or incorporated into Atlassian products or products distributed through the Atlassian marketplace or plugin ecosystem, without explicit written permission". The term does not apply to diagrams made with the software (exported images or documents).
