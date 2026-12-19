# Install

Daedalus runs as one Node.js process that serves the web app, the JSON API under `/api`, a server-sent event stream at `/api/events`, the uploaded images and the draw.io editor under `/drawio/`. The notes are in one SQLite file, the images in a folder beside it. Run one instance per data directory; several processes on one database are not supported.

- [Requirements](#requirements)
- [Run with npm](#run-with-npm)
- [Docker](#docker)
- [Docker Compose](#docker-compose)
- [Health check](#health-check)
- [Upgrading](#upgrading)
- [Data location](#data-location)

Environment variables are listed in [Configuration](configuration.md#environment-variables).

## Requirements

- **npm install:** Node.js 22.13 or later (the version that provides `node:sqlite` without a flag; search uses its FTS5) and npm. There are no native modules, so `npm ci` needs no compiler. `npm run build` downloads draw.io from GitHub, so the build needs access to `github.com`; running the app needs no network.
- **Docker and Compose:** Docker with the `docker compose` plugin. The image is based on `node:24-alpine`. Building the image downloads draw.io from GitHub in the same way.
- **Browser:** a desktop browser. The end-to-end tests run in Chromium. The alpha has no tablet or phone layout.

Release images are published on Docker Hub as [`rjaadi001/daedalus`](https://hub.docker.com/r/rjaadi001/daedalus), built for linux/amd64; `alpha-1.0` is the first. The image can also be built from this repository, for another architecture or from changes of your own.

## Run with npm

```bash
npm ci
npm run build
npm start
```

`npm run build` does three things:

1. `npm run fetch:drawio`: downloads the draw.io release pinned in `scripts/drawio.json`, checks its SHA-256, and unpacks it into `server/vendor/drawio/<version>/`, leaving out the files the embedded editor never loads. Once the folder is there, later builds use it.
2. Builds the web app into `server/public/`.
3. Bundles the server into `server/dist/main.js`.

`npm start` runs `node server/dist/main.js` from the repository root, so the defaults are:

| | Default |
|---|---|
| Address | `127.0.0.1:4790` |
| Data directory | `./data` (relative to the working directory, the repository root under `npm start`) |

Open <http://localhost:4790>. On first start Daedalus creates the data directory and the database, with one notebook (My notebook), one section (Quick notes) and a page, Welcome to Daedalus, holding a text box, a code block and a diagram.

Override the defaults with environment variables:

```bash
PORT=8080 DATA_DIR=/var/lib/daedalus npm start
```

### Reaching it from other devices

The default `HOST=127.0.0.1` accepts connections from the same machine only. To listen on every interface:

```bash
HOST=0.0.0.0 DAEDALUS_PASSCODE='choose-a-passcode' npm start
```

With any `HOST` other than a loopback address and no passcode set, the server answers `localhost`, `127.0.0.1`, `[::1]`, IP addresses and the names in `DAEDALUS_HOSTS`; with a passcode set, it answers any host name (see [Host names](configuration.md#host-names)). Set the passcode before the port is reachable from other machines: without one, anyone who can reach the port can read and change every note. See [Reaching Daedalus from other devices](configuration.md#reaching-daedalus-from-other-devices).

`SIGTERM` and `SIGINT` (Ctrl+C) stop the scheduler, close the server and close the database.

## Docker

Run the published image:

```bash
docker run -d --name daedalus \
  -p 127.0.0.1:4790:4790 \
  -v daedalus-data:/data \
  rjaadi001/daedalus:alpha-1.0
```

It is built for linux/amd64. On Apple silicon, Docker Desktop runs it under emulation. For an image native to your machine, build it from the repository root:

```bash
docker build -f deploy/Dockerfile -t daedalus:local .
```

Then run it as above, with `daedalus:local` in place of `rjaadi001/daedalus:alpha-1.0`.

The build downloads draw.io in its first stage and checks its SHA-256; the build context leaves out `server/vendor/`, so a copy in your checkout never goes into the image.

The image:

- runs as the `node` user (uid 1000, gid 1000), which can write to `/data` only: the app's files in `/app` are root's;
- sets `HOST=0.0.0.0`, `PORT=4790` and `DATA_DIR=/data`, and declares `/data` as a volume;
- has a `HEALTHCHECK` on `/api/health` every 10 s, on the port `PORT` names;
- has the licences in `/app/licenses/`: `LICENSE`, `NOTICE`, the full Apache License 2.0, the fonts' and the icons' licences, guesslang's, and `THIRD-PARTY-LICENSES.txt`, every npm package in the web app with its version and licence files (the server also serves it at `/THIRD-PARTY-LICENSES.txt`). The server's own npm packages keep their licence files in `/app/node_modules/`.

`-p 127.0.0.1:4790:4790` publishes the port on the host's loopback address only. In the container the server listens on `0.0.0.0`. While no passcode is set it answers `localhost`, `127.0.0.1`, `[::1]` and IP addresses as the `Host`, and the names in `DAEDALUS_HOSTS` (`-e DAEDALUS_HOSTS=notes.lan`); any other name gets status 403, which keeps pages on other sites out (see [Host names](configuration.md#host-names)). To reach it from other devices, set a passcode first (`-e DAEDALUS_PASSCODE=…`), then publish the port with `-p 4790:4790`. A bind mount in place of the named volume must be writable by uid 1000.

The image has no time zone set, so the server's clock times (scheduled backups, the daily cleanup) are UTC unless you pass `-e TZ=Europe/Amsterdam` or another IANA name. See [Time zone](configuration.md#time-zone).

Logs: `docker logs daedalus`. Health: `docker inspect --format '{{.State.Health.Status}}' daedalus`.

## Docker Compose

`deploy/compose.yaml` defines one service, `daedalus`, running the published image `rjaadi001/daedalus:alpha-1.0`:

- port `127.0.0.1:4790:4790`;
- the named volume `daedalus-data` on `/data`. Compose prefixes volume names with the project name, which defaults to the compose file's directory, so `docker volume ls` lists it as `deploy_daedalus-data`;
- `restart: unless-stopped`;
- a commented `environment:` block with `DAEDALUS_PASSCODE`, `DAEDALUS_HOSTS`, `TZ`, `TRUST_PROXY` and `PORT`.

```bash
docker compose -f deploy/compose.yaml up -d      # pull if needed, then start
docker compose -f deploy/compose.yaml logs -f    # follow the logs
docker compose -f deploy/compose.yaml down       # stop and remove the container; the volume stays
```

To build the image from this checkout instead, add `deploy/compose.build.yaml`, which builds `deploy/Dockerfile` and tags the result `daedalus:local`:

```bash
docker compose -f deploy/compose.yaml -f deploy/compose.build.yaml up -d --build
```

To set a variable, uncomment the `environment:` line and the entries you need, and run `up -d` again. To reach the instance from other devices, set `DAEDALUS_PASSCODE` first, then change the port entry to `"4790:4790"`. If you change `PORT`, change both sides of the port entry to match.

## Health check

`GET /api/health` returns status 200 and `{"ok":true,"version":"1.0.0-alpha"}`, with the running version. It needs no session, even with a passcode set. The Docker `HEALTHCHECK` uses it.

## Upgrading

Take a backup first (Settings → Backup & restore → **Back up now**), and download it. The server runs any new database migrations when it starts.

npm:

```bash
git pull
npm ci && npm run build
# then restart the server
```

A new draw.io pin in `scripts/drawio.json` is downloaded by `npm run build`; the old version's folder can be deleted from `server/vendor/drawio/`.

Docker, with the published image: run the newer tag in place of the old one.

```bash
docker pull rjaadi001/daedalus:<new-tag>
docker rm -f daedalus
docker run -d --name daedalus -p 127.0.0.1:4790:4790 -v daedalus-data:/data rjaadi001/daedalus:<new-tag>
```

Docker, with your own build:

```bash
git pull
docker build -f deploy/Dockerfile -t daedalus:local .
docker rm -f daedalus
docker run -d --name daedalus -p 127.0.0.1:4790:4790 -v daedalus-data:/data daedalus:local
```

Compose: `git pull` brings `deploy/compose.yaml` with the newest tag (or set the tag under `image:` yourself), then:

```bash
docker compose -f deploy/compose.yaml up -d
# your own build: docker compose -f deploy/compose.yaml -f deploy/compose.build.yaml up -d --build
```

The data volume is kept across all of these. A backup made by a newer version than the one running cannot be restored; one made by an older version is upgraded as it is restored.

Going back to an older version is not supported once a newer one has migrated the database. The older server then stops at start with "The database is at schema version N; this version of Daedalus knows up to M" and leaves the database as it is.

## Data location

Everything is in the data directory (`DATA_DIR`):

```text
$DATA_DIR/
  daedalus.db       the SQLite database: notebooks, sections, pages, boxes, diagrams, settings
  daedalus.db-wal   its write-ahead log
  daedalus.db-shm   the write-ahead log's index
  assets/           images, one file each, named by the SHA-256 of its bytes
  backups/          backups, one zip each: daedalus-YYYYMMDD-HHMMSS.zip (UTC)
  tmp/              uploads and restores while they are written
```

| Install | Data directory |
|---|---|
| `npm start` | `./data` under the working directory |
| Docker | `/data` in the container, on the volume `daedalus-data` |
| Compose | `/data` in the container, on the volume `deploy_daedalus-data` |

Settings → About shows the data directory as an absolute path, the size of the database and of the assets, the number of notebooks, sections, pages, diagrams and images, the version and the draw.io version.

The database runs in WAL mode, so recent writes may sit in `daedalus.db-wal`. To copy the data by hand, stop the server first, or copy a file from `backups/` instead. The backups share the volume with the database; download them from Settings, or copy `backups/` elsewhere, to keep a copy off the host. See [Backups and restore](usage.md#backups-and-restore).

To move the data, stop the server, move the directory and start the server with `DATA_DIR` set to the new path.
