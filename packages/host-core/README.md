# `@looooong/dsh-ssh-core`

This workspace migration package provides a core-only Host service with terminal and files capabilities. Its entry composes the shared runtime, optional carrier hub and lifecycle provider instead of invoking the complete legacy Host implementation.

## Implemented surface

The canonical service is `@looooong/dsh-ssh-core`, contract version 1. It exposes frozen read-only settings and host identity DTOs, the owned route registry, and **both** feature capabilities: `terminal` (backed by the package-private `terminal-access.js` PTY adapter) and `files` (backed by the package-private `files-access.js` adapter plus `sftp-primitives.js`, surfacing the thirteen frozen `service.files` methods of `docs/core-service-contract.md` §18). `capabilities` reports what was actually wired in: the entry passes both adapters, so it advertises `{"terminal":true,"files":true}`; a facade built without the files adapter degrades to `{"terminal":true,"files":false}` instead of half-working, and a partially implemented files adapter is a construction error. The entry also registers core's single own route, `/ssh-remote/jobs` (`jobs-route.js`), which `docs/core-service-contract.md` §18 decision 1 assigns to core rather than to the files package. This package starts no other legacy feature routes, bridge, polling, native workspace projection or feature UI. The shared runtime constructs one Store, SSH pool, Target pool, RemoteManager and JobManager, but starts no network or domain work.

At module evaluation Electron requires only `connection`; other Node Hosts require only `webServer`. Electron can attach an optional Web carrier through a separate waiting child injection, so its absence does not prevent the primary provider from starting. The bundle row has no isolate override and retains the default Host realm. Consumers must use the same realm; the user's actual Loader configuration is not verified by repository tests.

Cleanup is owned by Cordis effects: consumers release before the facade/route registry, carrier hub and shared runtime. The entry returns no early resource disposer. Setup failure closes local resources; state load and pending known-host writes follow the shared runtime's readiness and disposal gates.

## Compatibility and activation

Enable exactly one Host owner: legacy `@looooong/dsh-ssh` or a split composition built on this package. This core does not replace the legacy feature set and must not be enabled alongside the legacy Host, which would create duplicate state owners. The existing monolith remains the functional compatibility path.

There is no Client module here; this package is Host-only. The Client package still builds the aggregate monolith UI and is not evidence that split features work with this core. No profile change, installation, activation, reload or restart is performed by the package check.

## Self-contained packaging

This package is self-contained at the source level. The runtime modules that used to import repository `../../lib` files (`shared-runtime.js`, `route-carriers.js`, `files-access.js`, `jobs-route.js`) now import package-local `./vendor/*` copies. `scripts/vendor-packages.mjs` resolves the transitive closure from each package's explicit entry list and writes `vendor/` in the same relative layout, each file being one ASCII banner line plus the byte-identical source. Run `npm run vendor` in this directory after changing root `lib/`; `test/vendor-freshness.test.mjs` checks bytes, file sets and banners. The closure is 30 vendored files and relies on `ssh2 ^1.16.0`, declared here. The files adapter does not keep its own SFTP transport: `sftp-primitives.js` is a thin wrapper over the vendored `vendor/sftp-io.js` (shared per-connection channel with a windowed pipeline), so it follows the aggregate implementation without a third copy. A packed copy is therefore self-contained, but it is not published or verified as a standalone npm installation: there is no profile install or activation evidence, the remaining feature packages are not finished, and the Client halves of terminal/files live in their own packages rather than here.

The unique `cordis.patch.yml` row is unchanged. This package itself ships no locale, icon or detail resources: core has no Plugin Manager row of its own to decorate, so only the feature packages carry display metadata. The installed visual metadata and the split profile activation have not been verified by this work, and this migration artifact is not being installed.

## Local check

```sh
npm run check
node --check index.js
```

Focused tests validate isolated setup and cleanup with carrier/context substitutes. They do not prove live profile realm, live Desktop/Web carrier behavior, split activation, remote operations or the original compact/icon issues.
