# `@looooong/dsh-ssh-terminal`

Optional terminal capability package of the dsh-ssh monorepo. It has one DSH bundle row, `@looooong/dsh-ssh-terminal`, and can be enabled or disabled independently from the other capability packages. It consumes the frozen `@looooong/dsh-ssh-core` service; it never imports the legacy `@looooong/dsh-ssh` aggregate entry.

## What it provides

A remote shell over SSH: one PTY per session, opened on a device that core resolves, plus a right-sidebar terminal tab rendered by this package's own xterm bundle.

| Half | Files | Owns |
| --- | --- | --- |
| Host | `index.js`, `manager.js`, `routes.js` | PTY sessions, byte ring, snapshots, the seven `/ssh-remote/terminal` routes and their lifetime |
| Client | `client/*.js` → `client.js` | The `dsh-ssh-remote-terminal` tab type, its xterm view, poll scheduler, clipboard, stylesheet and an optional `sshRemoteTerminal` client service |

## Activation

`apply(ctx)` resolves the core service with `ctx.get('@looooong/dsh-ssh-core')` and requires all of:

- `core.contract.name === '@looooong/dsh-ssh-core'` and `core.contract.version === 1`;
- `core.capabilities.terminal === true`.

Only then does it construct `TerminalManager` and call `core.routes.register('@looooong/dsh-ssh-terminal', routes)` with that frozen owner id. The returned disposer releases the routes before the manager, isolates each step so a failure in one cannot skip the other, and is idempotent.

Every other path reports one diagnostic through `ctx.logger`/`ctx.log` and returns a no-op disposer instead of throwing:

| Condition | `reason` |
| --- | --- |
| The `ctx.get()` lookup itself throws | `core-service-lookup-failed` |
| No core service is registered | `core-service-unavailable` |
| Contract name or version differs | `core-contract-incompatible` |
| The core does not advertise `terminal` | `terminal-capability-unavailable` |
| Manager construction or route registration throws | `terminal-wiring-failed` (partially built resources are rolled back) |

Do not enable this package together with the aggregate `@looooong/dsh-ssh` package's terminal UI: both register the same `/ssh-remote/terminal` routes and both would open PTYs.

## Host half

`manager.js` is a port of the legacy `TerminalManager` with the transport seam replaced by three core calls — `core.terminal.resolveContext({ hostId, cwd })`, `core.terminal.openPty({ hostId, cwd, cols, rows, term })` and `core.events.onHostRemoved(listener)` — and no access to the legacy store or SSH pool. It imports only `node:crypto`, `@xterm/headless` and `@xterm/addon-serialize`.

Per session it keeps one PTY channel, a headless xterm shadow plus the serialize addon for snapshots, and a bounded byte ring that the client pulls with a monotonic byte cursor. One read returns the pending output in chunks of at most 16 KiB, up to 64 KiB per response; a cursor that fell behind the ring receives `reset: { snapshot, cursor }` so the client can clear, repaint and continue. Limits (overridable per manager): 256 KiB retained output, 8 live+dead sessions per device, 30 min idle before a live session becomes `closed` (snapshot kept 5 min), 30 s sweeper. Logs record lifecycle events only, never terminal input or output.

A channel that drops without a remote exit leaves the session `live` with `reconnecting: true`; the manager re-opens the PTY for the same session and geometry, queues input typed meanwhile, and after four failed attempts (500/1000/2000/4000 ms) marks the session `dead`. A remote exit, a user close or disposal never retries.

`routes.js` defines seven exact routes under `/ssh-remote/terminal`:

```text
GET  /ssh-remote/terminal/list?hostId=
POST /ssh-remote/terminal/open      { hostId, cwd, cols, rows }
GET  /ssh-remote/terminal/read?id=&cursor=&waitMs=
POST /ssh-remote/terminal/input     { id, data }
POST /ssh-remote/terminal/resize    { id, cols, rows }
GET  /ssh-remote/terminal/snapshot?id=
POST /ssh-remote/terminal/close     { id }
```

`read` is a long poll: it holds the response until there is output, the session ends, `waitMs` (max 15 s) expires, or the client disconnects — a disconnected request aborts the waiter and clears its timer. Status codes are limited to 400/404/405; a missing or recycled session on `read`/`snapshot` is 404 `terminal-closed`, every other terminal failure is 400, a wrong verb is 405. HTTP helpers come from the neutral `lib/http-routes.js`, not from `lib/routes/support.js`.

## Client half

`client/` holds ten ordered text parts that `scripts/build-client.mjs` concatenates into `client.js`:

| Part | Concern |
| --- | --- |
| `00-header` | Loader registration, `require`, React and primitives prelude |
| `05-vendor-xterm` | Vendored xterm UMD core and fit addon (bodies injected by the build) |
| `10-locale` | Terminal-only dictionary and `t()` |
| `20-api` | `apiPath` and the long-poll-capable JSON fetch |
| `25-clipboard` | Clipboard write with the DOM fallback |
| `30-styles` | Terminal stylesheet and its local `addTerminalCss` writer |
| `40-tab` | Tab type, address codec, titles, open entry, close handler |
| `60-view` | xterm view, poll scheduler, theme, clipboard read, context menu |
| `90-apply` | `apply(ctx)`: stylesheet, tab registration, optional client service |
| `99-footer` | Loader epilogue and module exports |

The bundle registers one module through `window.__ModuleLoader__` with the package id and `inject: ['slots']`. On `apply` it installs three things, each guarded so a missing registry only warns: the package's own stylesheet; the tab type `dsh-ssh-remote-terminal` for `dsh-resource://ssh-terminal/…` addresses, with `sidebar.right.pane.tab` and `sidebar.right.pane.tab.title` slots, a `keepMounted` registration and a close handler that kills the PTY; and — when the host provides `ctx.provide` — an optional `sshRemoteTerminal` client service (`open`, `parseAddress`, `address`) so another package can open a terminal without importing this bundle. `ctx.effect` owns the install and its teardown; a plugin unload releases the service, the slots, the retry chain and the stylesheet in reverse order. Both the tab registry and the sidebar-right registry may arrive after `apply`, so the lookups retry on timers that the uninstall closure clears.

The view creates one xterm instance per tab body and feeds it from a shared poll scheduler: one read in flight per session, at most four long polls in flight globally, a visible tab long-polling with `waitMs: 15000`, a hidden but mounted tab short-polling with `waitMs: 1000` roughly every 2 s, and `visibilitychange` pausing every poll with a snapshot reconcile before long polling resumes. Input is batched (16 ms, 48 KiB per request) with a bounded retry backlog, resize is debounced, and colours come from the host theme tokens, with xterm's default ANSI palette used for the 16 slots.

## Display resources

Plugin Manager reads these without activating the package, so they describe the capability rather than the aggregate plugin:

- `locale/en.json`, `locale/zh.json` — `meta.title`, `meta.description`, `meta.detail: "docs/DETAIL.md"`.
- `icon.svg` — 36×36 terminal glyph on a transparent background; Plugin Manager paints the surface behind it, so the artwork carries no tile of its own.
- `docs/DETAIL.md` — a single image line; `docs/preview.svg` — a schematic of the right-sidebar terminal tab.

`package.json` exports `./locale/*.json` and `./icon`, and lists `locale/*.json`, `docs` and `icon.svg` in `files`.

## Dependencies

```text
@looooong/dsh-ssh-terminal -> @looooong/dsh-ssh-core
@looooong/dsh-ssh (compatibility aggregate) -> core + optional feature packages
```

`@looooong/dsh-ssh-core` is declared as an optional peer dependency (`>=0.1.0 <0.2.0`), so the row can be installed and inspected before a compatible provider exists; it then stays dormant with a diagnostic. The dependency direction is one way: this package never depends on the compatibility aggregate.

## Packaging

This package is self-contained at the source level: `routes.js` imports the package-local `./vendor/http-routes.js` instead of the repository-level `lib/http-routes.js`. `vendor/` is generated by `scripts/vendor-packages.mjs` (3 files: `errors.js`, `http-constants.js`, `http-routes.js`); run `npm run vendor` in this directory after changing root `lib/`, and `test/vendor-freshness.test.mjs` checks it byte-for-byte. The manager and the client bundle are self-contained too.

`client.js` is a committed build artifact (358,597 bytes): `npm run verify` rebuilds it into a temp directory, byte-compares it with the committed file and enforces a 376,832-byte cap (`scripts/verify-package-budgets.mjs`). The remaining limitation is that a packed copy has not been installed or activated in a real profile as a standalone package; no such acceptance evidence exists in this repository.

## Verification

Repository tests cover the manager, the routes, the client bundle and the scaffold metadata:

```sh
node --test test/core-terminal-manager.test.mjs test/core-terminal-routes.test.mjs
node --test test/core-terminal-client.test.mjs test/split-package-scaffold.test.mjs
node --check packages/terminal/index.js
```

`client.js` is a build artifact: regenerate it with `node packages/terminal/scripts/build-client.mjs` after editing `client/*.js`, never by hand. The build reads the vendored xterm version from the repository root `package.json`, so this package adds no xterm dependency of its own.

These tests do not prove the installed profile: rendered icon, localized metadata, detail page and image decoding are only verifiable by installing the bundle and opening Plugin Manager, and a live split profile has not been verified in this repository.
