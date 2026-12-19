# Configuration

The server reads a few environment variables at start. Everything else is set in the app, under Settings, and stored in the database; each change saves as it is made and reaches every open tab. A few choices are kept in each browser instead and apply to that browser only: the widths of the navigation columns, whether the navigation is full, a rail or hidden, which pages have their subpages folded away, and the page last opened in each section.

- [Environment variables](#environment-variables)
- [Time zone](#time-zone)
- [Reaching Daedalus from other devices](#reaching-daedalus-from-other-devices)
- [Host names](#host-names)
- [HTTPS](#https)
- [Passcode and sessions](#passcode-and-sessions)
- [Settings](#settings)

## Environment variables

| Variable | Default with `npm start` | Default in the image | Description |
|---|---|---|---|
| `PORT` | `4790` | `4790` | TCP port, 1 to 65535. A value that isn't a number in that range stops the server at start. |
| `HOST` | `127.0.0.1` | `0.0.0.0` | Address to listen on. Anything other than `127.0.0.1`, `::1` or `localhost` counts as reachable from other devices (see [below](#reaching-daedalus-from-other-devices)). |
| `DATA_DIR` | `./data` | `/data` | Directory for the database, `assets/` and `backups/`, created if missing. A relative path is relative to the working directory. |
| `DAEDALUS_PASSCODE` | unset | unset | Passcode to set at start when none is stored yet, 4 to 128 characters. A value outside that range stops the server at start. See [Passcode and sessions](#passcode-and-sessions). |
| `DAEDALUS_HOSTS` | unset | unset | More host names to answer while no passcode is set, comma-separated, such as `notes.lan,notes.example.com`. Case-insensitive; a port in an entry is ignored. Read only when `HOST` is not a loopback address. An entry that isn't a host name (a scheme, a path, a `*`) stops the server at start. See [Host names](#host-names). |
| `TZ` | the system time zone | unset (UTC) | IANA time zone name, such as `Europe/Amsterdam`, for the times scheduled backups and the daily cleanup run at. An unknown name logs a warning, and the scheduler uses the host's zone, else UTC. See [Time zone](#time-zone). |
| `TRUST_PROXY` | unset (off) | unset (off) | Which reverse proxies' `X-Forwarded-For` and `X-Forwarded-Proto` headers to trust. A value it doesn't accept stops the server at start. See [`TRUST_PROXY`](#trust_proxy). |

`deploy/compose.yaml` lists `DAEDALUS_PASSCODE`, `DAEDALUS_HOSTS`, `TZ`, `TRUST_PROXY` and `PORT` as commented entries.

### `TRUST_PROXY`

Off by default. The server then uses the address of the TCP connection as the client's address. That address keys the [sign-in back-off](#sign-in-back-off); behind a reverse proxy every client has the proxy's address, so they share one back-off.

| Value | Effect |
|---|---|
| unset, empty, `false`, `off` or `0` | Off. |
| a whole number N, such as `1` | Trust N proxy hops, counted from the TCP connection. The client's address is the Nth `X-Forwarded-For` entry from the right: with `1`, the entry the proxy added. |
| a comma-separated list of IP addresses, CIDR ranges and the names `loopback`, `linklocal` and `uniquelocal`, such as `10.0.0.0/8` or `loopback, 10.0.0.0/8` | Trust the proxies at those addresses. The client's address is the right-most `X-Forwarded-For` entry that is not in the list. |
| `true` | Trust every hop. The client's address is the left-most `X-Forwarded-For` entry. |

Any other value stops the server at start with a one-line message that names `TRUST_PROXY`. `true`, `false`, `off` and the address names are case-insensitive.

A proxy adds the address it received the request from at the right of `X-Forwarded-For`, after any entries the client sent. A hop count and an address list read the entry the proxy added, so a client can't choose its own address. With `true`, a client chooses the left-most entry by sending the header itself, so use `true` only behind a proxy that replaces `X-Forwarded-For` instead of appending to it. A hop count trusts the TCP connection's peer whatever its address: use one only when clients can reach Daedalus through the proxy alone, and otherwise list the proxy's addresses.

`X-Forwarded-Proto` is read when the TCP connection's peer is trusted. A request that a trusted proxy forwards with `X-Forwarded-Proto: https` gets a `Secure` session cookie (see [Passcode and sessions](#passcode-and-sessions)).

## Time zone

Dates and times in the browser (a page's date under its title, Trash, the backups list) are shown in the browser's time zone, on a 24-hour clock.

The server runs two jobs at fixed clock times: scheduled backups at the time set in Settings → Backup & restore (03:00 by default), and the daily cleanup at 03:30. Both use `TZ` when it is set, else the host's zone. The image has no zone configured, so a container uses UTC unless `TZ` is set. Settings → Backup & restore says "server time" next to the backup time for this reason.

Each job runs once per period. A job missed while the server was down runs once when it starts again.

## Reaching Daedalus from other devices

`npm start` listens on `127.0.0.1` only. To accept connections from other devices, set `HOST=0.0.0.0` (or a specific address), and set a passcode.

While `HOST` is not a loopback address and no passcode is set, Settings → Security opens with a warning: "Daedalus listens beyond this machine and has no passcode. If other devices can reach its port, anyone on your network can open it and change anything. Set a passcode below, or make the port reachable from this machine only." The server knows its own `HOST`, not where a container's port is published, so in a container (`HOST=0.0.0.0`) the warning shows whatever the publish address. With the port published on `127.0.0.1`, as in the Quick start and `deploy/compose.yaml`, other devices can't reach it and the [Host check](#host-names) refuses pages on other sites; the warning applies as soon as the port is published more widely.

Set `DAEDALUS_PASSCODE` (or a passcode in Settings → Security) before the port is reachable from beyond this machine: without one, anyone who can reach the port can open Daedalus by its IP address and read and change every note.

## Host names

The server checks the `Host` header of every request before any route runs. This keeps a web page on another site from reaching the API through DNS rebinding: the page's own name is made to resolve to the Daedalus address, and the browser sends that name as the `Host`.

| `HOST` | Passcode | Host names answered, on any port |
|---|---|---|
| `127.0.0.1`, `::1` or `localhost` (the `npm start` default) | set or not | `localhost`, `127.0.0.1` and `[::1]` |
| any other address (the image sets `0.0.0.0`) | not set | `localhost`, `127.0.0.1`, `[::1]`, any IP address (IPv4, or IPv6 in brackets), and the names in `DAEDALUS_HOSTS` |
| any other address | set | every name |

An IP address involves no name lookup, so there is no name to rebind. With a passcode set, a rebinding page's requests carry no session (the cookie is `SameSite=Strict`) and get status 401, so every name is answered. Setting or removing the passcode in Settings → Security changes the check from the next request on.

A refused name gets status 403. Under `/api` the body is `{"error":"invalid_host","message":"…"}`; elsewhere (the app's pages, `/drawio/`) it is the same message as plain text, which the browser shows. The message is "This server does not answer to that host name.", followed by "To use it under this name, list the name in DAEDALUS_HOSTS or set a passcode (DAEDALUS_PASSCODE, or Settings → Security)." or, on a loopback `HOST`, "Listening on a loopback address, it answers localhost, 127.0.0.1 and [::1] only."

`DAEDALUS_HOSTS` is for the names you open Daedalus by without a passcode: a LAN name, say, or a reverse proxy's name, as in `DAEDALUS_HOSTS=notes.lan,notes.example.com`. Names are compared case-insensitively, and a port in an entry is ignored. There are no wildcards. On a loopback `HOST` the variable has no effect.

A reverse proxy in front of a server listening on `127.0.0.1` must send a loopback `Host`, such as `127.0.0.1:4790`, or every request gets 403. nginx does by default (`proxy_pass http://127.0.0.1:4790;` sends the upstream's address); Caddy and Traefik pass the original `Host` unless told otherwise (Caddy: `header_up Host {upstream_hostport}`, below). In front of a container, a proxy that sends the upstream's address is answered too, since that is an IP address; one that passes the original `Host` needs the name in `DAEDALUS_HOSTS`, or a passcode set.

## HTTPS

Daedalus serves plain HTTP. For HTTPS, put it behind a reverse proxy that terminates TLS (Caddy, nginx, Traefik) and forward all paths to port 4790. Then set [`TRUST_PROXY`](#trust_proxy) so the sign-in back-off sees each client and the session cookie is marked `Secure`.

Over plain HTTP on an address other than `localhost`, the browser doesn't give the page the asynchronous Clipboard API. Copy on a code block still puts both the plain text and the HTML on the clipboard, through the copy command; see [Copy](usage.md#copy).

The app's pages and API responses carry `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'`, so no other page can show Daedalus in a frame. The draw.io files under `/drawio/` carry `X-Frame-Options: SAMEORIGIN` and this policy instead:

```text
default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'self' 'unsafe-inline' data: blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'
```

The app can frame its own editor, and the editor can load from the app's origin only, so the browser refuses any request it would make to another host. A proxy that sets a Content-Security-Policy of its own on `/drawio/` must keep `frame-ancestors 'self'` and allow what this policy allows.

The proxy must not buffer `/api/events`, the server-sent event stream that keeps tabs up to date. The stream sends `X-Accel-Buffering: no`, which nginx honours by default. It also sends a keep-alive comment every 25 s.

A minimal Caddy site, for example:

```text
notes.example.com {
	reverse_proxy 127.0.0.1:4790
}
```

Caddy passes the browser's `Host`, `notes.example.com`. A container answers it once a passcode is set, or with `DAEDALUS_HOSTS=notes.example.com`. A server on `127.0.0.1` (the `npm start` default) answers loopback names only, so there Caddy must send the upstream's address as the host name, as described under [Host names](#host-names); this works in front of a container too:

```text
notes.example.com {
	reverse_proxy 127.0.0.1:4790 {
		header_up Host {upstream_hostport}
	}
}
```

## Passcode and sessions

With no passcode, there is no sign-in: anyone who can reach the server can use it. With a passcode, every API route except the health check and the sign-in routes needs a session, and the app shows a sign-in screen.

A passcode is 4 to 128 characters and is stored as a scrypt hash. Set it in one of two ways:

- **`DAEDALUS_PASSCODE`:** at start, if no passcode is stored yet, the server stores this one. When a passcode is already stored, the variable has no effect, so later changes in Settings stick. If you remove the passcode in Settings while the variable is still set, the next start sets it again.
- **Settings → Security:** **Set passcode** (type it twice), **Change passcode** (needs the current one), or **Remove passcode** (asks first). Setting or changing it signs every other browser out and keeps this one signed in. Removing it opens the app to anyone who can reach it.

| Setting | Default | Choices |
|---|---|---|
| Session length | 30 days | 7, 30 or 90 days (the API takes 1 to 365) |

A sign-in expires that many days after it was made, using the length currently set, so shortening or lengthening it applies to existing sign-ins as well. **Sign out everywhere** (only with a passcode set) ends every sign-in in every browser, this one included. While a passcode is set, the account button in the top bar has **Sign out** and **Sign out everywhere**.

The session cookie is `daedalus_session`: `HttpOnly`, `SameSite=Strict`, path `/`, and a `Max-Age` of 365 days, the longest a sign-in can last, so the server's check alone ends a sign-in. It is `Secure` when a proxy trusted by [`TRUST_PROXY`](#trust_proxy) forwards the request with `X-Forwarded-Proto: https`. Over plain HTTP it is not, so signing in works on `localhost` and on a LAN address.

### Sign-in back-off

Failed sign-ins are counted per client address (see [`TRUST_PROXY`](#trust_proxy) behind a proxy). The first five attempts are checked straight away. After the fifth failure, each further attempt waits: 1 s, then 2, 4, 8 and 16 s, then 30 s for every attempt after that. Until then the server answers status 429 with a `Retry-After` header. A successful sign-in clears the count; so do 15 minutes without a failure.

## Settings

Settings opens from the Settings button (the gear) in the top bar, as a sheet from the right. It loads on first use; if that fails (the server unreachable, say), the snackbar says "Couldn’t open Settings. Reload the page to try again." with **Reload**, since the browser does not fetch a part of the app that failed to load again until the page reloads. Each change saves as it is made; there is no Save button. Escape, the close button or a click outside closes it.

### Appearance

| Setting | Default | Choices |
|---|---|---|
| Theme | Communication | the presets Communication, Teal, Sunset and Berry, or Custom (from a key colour you pick) |
| Mode | Auto | Light, Dark, Auto (follows the system) |
| High contrast | off | Darker text and stronger outlines in light mode, brighter ones in dark. |
| Motion | Same as the system | Same as the system (follows the system's reduce-motion setting: reduce means Reduced), Full, Reduced (brief fades of 150 ms at most; nothing moves or scales), Off (every change is instant) |
| Page background | Plain | Plain, Dots, Ruled. Dots and lines sit on the 8 px snap grid. With Ruled and snapping on, boxes made or moved snap so their text sits on the rules. |
| Code text size | 14 px | 12 to 18 px, with the Smaller and Larger buttons. Applies to every code block. |

### Editor

| Setting | Default | Notes |
|---|---|---|
| Snap to grid | on | Boxes snap to an 8 px grid. Hold Alt to place one freely. |
| Indent width | 4 spaces | 2, 4 or 8 spaces. Used when a code block has no indentation yet. JSON and YAML use 2. |
| Line numbers by default | off | Each code block can still turn them on or off from its language menu. |
| Spell-check in text | on | Never inside code blocks. |

### Security

The passcode and sessions: see [Passcode and sessions](#passcode-and-sessions).

### Backup & restore

| Setting | Default | Notes |
|---|---|---|
| Schedule | Daily | Off, Daily, Weekly (Mondays). |
| At | 03:00 | 24-hour time, in the server's [time zone](#time-zone). |
| Backups kept | 14 | 1 to 365. After each scheduled backup, the newest N files in `backups/` are kept and the rest deleted, counting every backup there, those from **Back up now** and safety backups included. At least one is kept. |

**Back up now**, **Restore from a file** and the list of backups are described in [Backups and restore](usage.md#backups-and-restore).

### Trash

| Setting | Default | Choices |
|---|---|---|
| Keep items for | 30 days | 7, 14, 30, 60 or 90 days. Then the daily cleanup deletes them for good. |

**Open Trash** opens the Trash view; **Empty Trash** deletes everything in Trash for good, after asking. See [Trash](usage.md#trash).

### About

The version, the draw.io version, the data directory (with Copy), the size of the database and of the image files, the number of notebooks, sections, pages, diagrams and images, and the licences of everything the app bundles, with their texts, and a link to `THIRD-PARTY-LICENSES.txt`: every npm package in the web app's build, with its version and the licence files it ships. If the server's details can't be loaded, the version still shows (the one the app loaded with), with "Couldn’t load the data directory, sizes and contents. Open About again to retry."; the licences are bundled with the app and always show.
