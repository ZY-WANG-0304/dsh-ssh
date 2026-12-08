# `@looooong/dsh-ssh-client`

This package is the first, reversible extraction step for the browser UI of `@looooong/dsh-ssh`. It provides the Client module and its own DSH bundle entry. The legacy package remains the Host service provider.

## Runtime requirements

Keep the legacy `@looooong/dsh-ssh` Host plugin enabled whenever this Client plugin is enabled. The UI calls `/ssh-remote/*` endpoints served by the legacy Host plugin. This package does not include an independent Host endpoint provider, SSH transport, storage, or remote runtime manager.

This package declares only DSH runtime primitives as Client injections. It does not install its own React copy; the DSH Client module table provides `react` and `react-dom/client`.

Do not enable the legacy package's Client together with this Client package: both source the same UI, and only one Client module should be active. This first stage does not yet finish splitting the overall plugin into packages; the legacy package still owns all Host behavior and remains the supported complete installation.

## Build

From this directory, run:

```sh
npm run build
```

The package-local script reads the ordered text slices from `../../lib/client/*.js`, applies the repository's existing comment/indent transforms and vendored xterm substitutions, changes the loader module ID from `@looooong/dsh-ssh` to `@looooong/dsh-ssh-client`, and writes `client.js` here. Do not edit the generated bundle by hand.

The root package's exact xterm pins and installed `node_modules` are used for deterministic vendoring. Build requires those pinned dependencies to already be installed at the repository root; this package build does not install dependencies.

`client.js` is a committed build artifact: `npm run verify` rebuilds it into a temp directory, byte-compares it with the committed file and enforces its own 1,258,291-byte cap (`scripts/verify-package-budgets.mjs`; the committed copy is 1,197,341 bytes). That cap is deliberately larger than the root `lib/client.js` cap (1,000,000 bytes): this aggregate copy still inlines the xterm vendor that the root bundle loads on demand from `lib/client.xterm.js`.

## Suggested static verification

After building, run `node --check client.js` and inspect that the bundle registers exactly `@looooong/dsh-ssh-client`, contains no `@looooong/dsh-ssh` loader registration, and retains the expected `react` and `react-dom/client` requires. These checks do not test UI rendering or Host endpoint availability.
