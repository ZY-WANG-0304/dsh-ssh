# `@looooong/dsh-ssh-files`

Optional file capability package of the dsh-ssh monorepo. It has one DSH bundle row, `@looooong/dsh-ssh-files`, and can be enabled or disabled independently from the other capability packages. It consumes the frozen `@looooong/dsh-ssh-core` service (`docs/core-service-contract.md` §18); it never imports the legacy `@looooong/dsh-ssh` aggregate entry.

## What it provides

File work on a device: remote browsing, preview and download, a resumable transfer queue, and a bridge that opens a remote file in the local editor and syncs the edited copy back.

| Half | Files | Owns |
| --- | --- | --- |
| Host | `index.js`, `editor.js`, `transfer.js`, `routes.js` | Edit sessions, the transfer queue, the 21 `/ssh-remote/{remote,local,files,transfer}` routes and their lifetime |
| Client | `client/` (18 shards), `client.js` | The only Loader module id `@looooong/dsh-ssh-files`: 2 tab types (`ssh-remote-files`/`ssh-remote-file`), 4 sidebar slots (`sidebar.right.pane.tab` and `sidebar.right.pane.tab.title`), a file-tab close handler, and the `sshRemoteFiles` client service (`open`/`parseAddress`/`address`); the bundle also exports `open` |

Both halves are migrated. The Client bundle is a self-contained classic script (191,438 bytes / 4,341 non-empty lines; 4,610 lines including empty ones) generated from `client/` by `node scripts/build-client.mjs`; never edit `client.js` by hand. The build filters the two copied aggregate stylesheets by class-name evidence (the source shards stay byte-identical to the aggregate, only the generated CSS is trimmed); since Wave 4B the trim decides whole CSS rules — a selector list may span lines, so a rule and its prelude are kept or dropped as a unit instead of line by line — which fixes multi-line selectors being split apart. That trim is why the bundle is smaller than the old verbatim copy; its hard cap is 196,608 bytes, leaving just 5,170 bytes (2.63%) of headroom. Known limits: split mode still has no UI entry point — the aggregate sidebar buttons that call `openWorkspaceFiles` live in `lib/client/50-panel-store.js` and `86-row-decoration.js`, which split mode does not load — `useBackendPlatform()` is always empty so `supportsWsl()` falls back to browser UA, the W9-2 global unhandled-rejection listener was not moved, and no real profile activation has been verified.

## Activation

`apply(ctx)` resolves the core service with `ctx.get('@looooong/dsh-ssh-core')` and requires all of:

- `core.contract.name === '@looooong/dsh-ssh-core'` and `core.contract.version === 1`;
- `core.capabilities.files === true`.

Only then does it construct `EditorManager` and `TransferManager` and call `core.routes.register('@looooong/dsh-ssh-files', routes)` with that frozen owner id. The returned disposer releases the routes, then the transfer queue, then the editor's temp files, isolates each step so a failure in one cannot skip the others, and is idempotent.

Every other path reports one diagnostic through `ctx.logger`/`ctx.log` and returns a no-op disposer instead of throwing:

| Condition | `reason` |
| --- | --- |
| The `ctx.get()` lookup itself throws | `core-service-lookup-failed` |
| No core service is registered | `core-service-unavailable` |
| Contract name or version differs | `core-contract-incompatible` |
| The core does not advertise `files` | `files-capability-unavailable` |
| Manager construction or route registration throws | `files-wiring-failed` (partially built resources are rolled back) |

Do not enable this package together with the aggregate `@looooong/dsh-ssh` package's file UI: both register the same `/ssh-remote/{remote,local,files,transfer}` routes and both would run an editor bridge and a transfer queue.

## Host half

Both managers take `{ core, log }` and reach the remote only through `service.files`. Between them and the route table they consume all 13 frozen methods of §18 — the editor seven, the transfer queue five, the route table seven, with `stat`, `readBytes`, `openReadStream`, `moveIntoPlace` and `unlink` shared — plus `core.state.getHost`/`getSettings`. They never see the store, the SSH pool, a `TargetPool`, a host record or an SFTP handle: a device is addressed by `hostId`, and core re-resolves it per call.

`editor.js` is a port of the legacy `EditorManager`. Per open file it keeps one edit session: the remote bytes downloaded into `<localScratchRoot>/<editId>/<basename>`, the local editor launched on that path, a watcher plus a 1.5 s poll fallback, and a four-state sync machine — `clean`, `saved`, `conflict`, `error`. A push writes a temp file and then renames it into place, so the remote never sees a half-written file; a concurrent remote change is reported as `conflict` and only a forced upload overwrites it. A failed rename is reported as `unknown` rather than retried, because the bytes may already have landed. Conflicts carry a bounded line diff (`available:false` with `reason` `binary`/`too-large`/`no-baseline` instead of an HTTP failure). Limits: 10 MiB per edited file, 256 KiB preview window, 512 KiB and 5000 lines for the diff, 7-day temp-file TTL.

`transfer.js` is a port of the legacy `TransferManager`: an in-memory queue with per-host and global concurrency caps, a task cap, per-task timeouts and a rate limit. Uploads stream through `openWriteStream` into a `.part` file and are then renamed into place, so a dropped connection resumes from the recorded byte offset instead of restarting — the resumed `.part` is reopened with `flags:'a'`, a fresh one with `'w'`. Downloads stream through `openReadStream` with `start` set to the resume offset. Progress is throttled, cancellation and retry are per task, and a failed task keeps its error in the frozen five-field shape (`code`, `message`, `hint`, `hintEn`, `retryable`).

`routes.js` defines 21 exact routes:

```text
GET  /ssh-remote/remote/list?hostId=&path=
GET  /ssh-remote/remote/read?hostId=&path=&maxBytes=
POST /ssh-remote/remote/mkdir        { hostId, path, name }
POST /ssh-remote/local/pick
GET  /ssh-remote/local/list?path=
GET  /ssh-remote/local/list-files?path=
POST /ssh-remote/local/mkdir         { path, name }
GET  /ssh-remote/files/stat?hostId=&path=
GET  /ssh-remote/files/preview?hostId=&path=&maxBytes=
GET  /ssh-remote/files/download?hostId=&path=
POST /ssh-remote/files/open-local    { hostId, path }
GET  /ssh-remote/files/edit-status?editId=
GET  /ssh-remote/files/conflict-diff?editId=
POST /ssh-remote/files/upload        { editId, force }
POST /ssh-remote/files/discard-local { editId }
POST /ssh-remote/files/stop-edit     { editId }
POST /ssh-remote/transfer/enqueue    { hostId, op, localPaths | remotePaths, remoteDir | localDir, conflict }
GET  /ssh-remote/transfer/status?id=
GET  /ssh-remote/transfer/list?hostId=
POST /ssh-remote/transfer/cancel     { id }
POST /ssh-remote/transfer/retry      { id }
```

Request bodies, status codes and response shapes are the legacy ones, field for field. The local four (`/local/*`) use `node:fs` directly — those paths are this machine's, not a remote's — and the remote ones go through core. HTTP helpers come from the package-local `./vendor/http-routes.js` (a generated copy of the neutral `lib/http-routes.js`), not from `lib/routes/support.js`. `/ssh-remote/jobs` is deliberately not part of this package: §18.10 decision 1 keeps the job snapshot in core.

## Display resources

Plugin Manager reads these without activating the package, so they describe the capability rather than the aggregate plugin:

- `locale/en.json`, `locale/zh.json` — `meta.title`, `meta.description`, `meta.detail: "docs/DETAIL.md"`.
- `icon.svg` — 36×36 folder-with-transfer-arrows glyph on a transparent background; Plugin Manager paints the surface behind it, so the artwork carries no tile of its own.
- `docs/DETAIL.md` — a single image line; `docs/preview.svg` — a schematic of the files pane: the file tree, an open file, and the transfer queue.

`package.json` exports `./locale/*.json` and `./icon`, and lists `locale/*.json`, `docs` and `icon.svg` in `files`.

## Dependencies

```text
@looooong/dsh-ssh-files -> @looooong/dsh-ssh-core
@looooong/dsh-ssh (compatibility aggregate) -> core + optional feature packages
```

`@looooong/dsh-ssh-core` is declared as an optional peer dependency (`0.1.0`), so the row can be installed and inspected before a compatible provider exists; it then stays dormant with a diagnostic. The dependency direction is one way: this package never depends on the compatibility aggregate.

## Packaging

This package is self-contained at the source level: `routes.js`, `editor.js` and `transfer.js` import the package-local `./vendor/errors.js` and `./vendor/http-routes.js` instead of the repository-level `lib/` modules. `vendor/` is generated by `scripts/vendor-packages.mjs` (3 files: `errors.js`, `http-constants.js`, `http-routes.js`); run `npm run vendor` in this directory after changing root `lib/`, and `test/vendor-freshness.test.mjs` checks it byte-for-byte. `client.js` is a committed build artifact: `npm run verify` rebuilds it into a temp directory, byte-compares it with the committed file and enforces a 196,608-byte cap (`scripts/verify-package-budgets.mjs`). The remaining limitation is that a packed copy has not been installed or activated in a real profile as a standalone package.

## Verification

Repository tests cover both managers, the route table and the scaffold metadata:

```sh
node --test test/files-editor-port.test.mjs test/files-transfer-port.test.mjs
node --test test/files-routes-port.test.mjs test/split-package-scaffold.test.mjs
node --test test/files-client-static.test.mjs test/files-client.test.mjs
node --check packages/files/index.js
```

These tests do not prove the installed profile: rendered icon, localized metadata, detail page and image decoding are only verifiable by installing the bundle and opening Plugin Manager, and a live split profile has not been verified in this repository.
