# dsh-ssh

[![npm](https://img.shields.io/npm/v/@looooong/dsh-ssh?style=flat-square&logo=npm&color=4D6BFE)](https://www.npmjs.com/package/@looooong/dsh-ssh)
[![CI](https://github.com/longguanhong0755/dsh-ssh/actions/workflows/ci.yml/badge.svg)](https://github.com/longguanhong0755/dsh-ssh/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-4D6BFE?style=flat-square)](LICENSE)
[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

**Bring remote machines into DeepSeek Harness: SSH, WSL and Docker are all devices, and a remote folder becomes a workspace.**

[简体中文](README.md) · [English](README.en.md)

A long-running dsh lives on the remote machine; the local app only picks folders, chats and shows state. Quit the local app and the remote agent keeps working — terminals, files and port forwards all stay inside the local dsh.

> **0.6.0-next.6 is publicly published on npm's `next` channel (confirmed by root on 2026-12-04)**: it updates remote workspace sidebar icons by device type (cloud for SSH, monitor for WSL, box for Docker) while leaving local folder icons unchanged, with regression coverage for isolation and cleanup. npm `next` is 0.6.0-next.6, installable with `npm i -g @looooong/dsh-ssh@next`; the default `latest` remains 0.4.1. 0.6.0-next.3 / next.4 / next.5 were never published. Real-host SSH disconnect/recovery and soak acceptance are still outstanding, so this remains a prerelease, not a GA release.
>
> For DeepSeek Harness Desktop 0.2.x (local Node ≥ 22). The remote dsh version follows the one installed locally; you do not pick a version per host.
> Repository `dsh-ssh`, npm package `@looooong/dsh-ssh` (the plugin ID matches the package name).

---

## What it solves

- **Heavy work on a stronger machine.** Long jobs that a laptop cannot carry run on a 32-core server while the interface stays next to you and answers still stream in word by word.
- **Closing the window is not stopping.** The remote side is a persistent service. Shut the laptop, quit dsh, and compilation and generation continue; open it later and pick up where you left.
- **One machine is not enough.** A home server, a work box, WSL distributions and containers all live in one device list, with the device name next to each workspace.

---

## Screenshots

Screenshots come from a real running dsh and real SSH hosts; device names and IPs are documentation addresses. They were taken on beta.1, so a few labels still use the old term (project); the current build uses device / workspace.

### Devices

![Remote device management](docs/demo-devices.png)

One row per device: kind icon, `root@host:22`, last seen, workspace count. The search box filters by device name, address or workspace. Offline, needs-update and installing each have their own state; a device with a problem shows up first in a "Needs attention" area at the top of the list with a single action (retry the connection, update the service, …).

### Device menu

![Device row menu](docs/demo-device-menu.png)

The `...` menu on a device row and the menu on the device detail page offer: edit, connect / disconnect, reinstall / restart / stop the remote service, copy the device ID and remove the device; the detail page also has "Run diagnostics". Disconnecting only drops the local connection; remote tasks keep running.

### New connection

![New connection](docs/demo-new-connection.png)

One entry point for SSH, WSL and Docker, with import from `~/.ssh/config`. The address is checked before it is saved: resolution, port, and login all get an answer up front. The first connection shows the host key fingerprint and remembers it once confirmed. No WSL entry on macOS.

### Create a workspace

![Create workspace](docs/demo-create-project.png)

Workspace name, device, folder. The first device in the list is "This computer", followed by saved remote devices; a new device can be added from the same form.

### Pick a remote folder

![Remote folder browser](docs/demo-folder-picker.png)

A remote host has no local paths to browse, so there is an embedded folder browser: type a path, show hidden directories, walk down level by level. SSH devices use SFTP; WSL and Docker use local commands.

### Remote workspaces in the native sidebar

![Remote workspace row](docs/demo-workspace-row.png)

Remote workspaces show up in the native sidebar: the title is "device · directory", followed by status — a green marker while online, and text such as connecting / stopped / disconnected otherwise. Hover and copy expose the remote path; the local anchor never appears.

![Remote workspace menu](docs/demo-workspace-menu.png)

The `...` menu opens a terminal, starts a task, browses files, opens device settings, copies the remote path, renames, pins, hides from the sidebar or deletes the local record. Terminal, new task and files appear only while the device is online; copying the remote path works offline. Deletion clears the local projection and the remote service only — **the remote folder stays** — and a deletion sticks: the projection only rebuilds workspaces that still exist. To tidy the sidebar without touching the remote service, use "Hide from sidebar"; "Show in sidebar" on the SSH Remote panel brings it back.

### Streaming conversation

![Streaming remote conversation](docs/demo-streaming.png)

The answer is generated remotely and appears locally word by word, as smooth as a local session. The agent process, tool calls and file access all happen on the remote device.

---

## What changed in 0.5.0

- **Remote terminal**: a terminal tab from the workspace row or sidebar, with vim support. An SSH blip keeps the screen and pending keystrokes, and the session resumes; a page refresh restores the screen.
- **Files page**: browse, preview, upload, download and edit text in place. A save reports either "not executed" or "unknown"; an unknown result is never retried blindly and asks you to check the remote side first.
- **Port forwarding**: `-L` / `-R` rules per device, loopback only; optional autostart restores only the rules that were really running.
- **Quick connect**: opened from the search icon in the sidebar title row; it searches devices, workspaces, forwards and common commands, and remembers recent picks. The command is `sshRemote.quickConnect` in the command palette and **ships with no default keybinding** (bind it in the DSH shortcut settings if you want one).
- **Import and multiple routes**: search, preview and multi-select from `~/.ssh/config`; one device can keep several address/account routes and fail over in order.
- **Native integration**: sidebar title, hover, copy and aria all carry the remote path; the workspace menu is a native menu, and native rename and delete still work.
- **Errors and diagnostics**: connection failures carry a stage and a next action; diagnostics read environment, runtime, service, host key fingerprint and the last 40 lines of the remote service log without writing anything; the device page can also expand **recent logs**, the on-host event ring the plugin keeps (up to 20 lines, redacted).
- **Stability (beta.2)**: the bridge has a single reader and a sequence watermark; a killed process settles an open turn within a second; a transport drop no longer fails the turn; polling stops while the page is hidden.

---

## Capabilities

| | |
|---|---|
| Targets | SSH (password / private key / ssh-agent), WSL distributions on Windows, local Docker containers |
| Add a device | Connection wizard: test before save, host key fingerprint confirmation, SSH config import |
| Create a workspace | One form: name, device, folder; native dialog locally, embedded browser remotely |
| Native integration | Remote workspaces projected into the native sidebar with "device · directory" title, native hover / copy / menu / rename |
| Conversations | Streaming from the remote side, thinking, tool calls, cancel; closing the local app does not stop it |
| Terminal | A real PTY inside the workspace, vim works; reconnects keep the screen, refresh restores it |
| Files | Browse, preview (256 KiB), upload and download, text edit (up to 10 MB); SSH devices can open in the local editor |
| Port forwarding | `-L` / `-R`, loopback only, autostart, remote listener re-confirmed after a reconnect |
| Status | Uptime, load, memory, disk, round-trip latency; service state (PID and HTTP code) on the diagnostics page |
| Diagnostics | One page per device: environment checks, runtime, service, host key fingerprint, last 40 log lines, copyable |
| Deployment | Installs Node and dsh, syncs model credentials, registers a systemd (or setsid) service |
| Platforms | No WSL entry on macOS |

---

## Install

**Option 1: clone and install (recommended, easy to update)**

```bash
git clone https://github.com/longguanhong0755/dsh-ssh
cd dsh-ssh
node bin/install.mjs --profile desktop
```

**Option 2: from npm**

```bash
npm i -g @looooong/dsh-ssh
dsh-ssh-install --profile desktop
```

> **Note**: the default npm command above still installs `latest` (0.4.1), not a prerelease. 0.6.0-next.6 is publicly published on `next` and includes the remote-device sidebar icon fix; next.3 / next.4 / next.5 were never published. To try the prerelease, explicitly select `next`:

```bash
npm i -g @looooong/dsh-ssh@next
dsh-ssh-install --profile desktop
```

> `next` remains a prerelease, not a GA release; real-host SSH disconnect/recovery and soak acceptance are still outstanding.

Then **fully quit and restart** DeepSeek Harness (quit the process, not the window). An "SSH Remote" panel in the sidebar means it loaded. The installer only edits the profile manifest and a node_modules link; it never touches a remote server.

If the installer says the profile is missing, start DeepSeek Harness once so it creates `~/.dsh/profiles/desktop`, then rerun the installer.

Update: for option 1, `git pull` and rerun install; for option 2, `npm i -g @looooong/dsh-ssh@latest` and rerun `dsh-ssh-install --profile desktop`.

Uninstall: `node bin/uninstall.mjs --profile desktop` (`dsh-ssh-uninstall` for the npm install). That removes the local plugin only; remote services are cleaned up by deleting workspaces in the UI.

---

## First five minutes

1. **Add a device**: Settings → Remote devices → New connection. Address, user, authentication, then "Test connection" — only a passing target is saved, and the host key fingerprint is confirmed once.
2. **Create a workspace**: New workspace on the main screen → device → folder → confirm trust. The first one installs dsh on that machine (Node download + npm install, usually a minute or two); later workspaces reuse it.
3. **Chat**: click the remote workspace in the sidebar. Answers stream from the remote side; closing the window does not stop them.
4. **When something is off**: open the device detail page → `...` → Run diagnostics. One page shows environment, service, host key fingerprint and logs, copyable as a report.

The "SSH Remote" panel manages devices only; workspaces are created in the main window. While the device list is still empty, a three-step card explains the flow and can be dismissed for good.

### SSH devices

- The remote target needs Linux and password, private-key or ssh-agent login. Windows is not supported as an SSH target; use its WSL distribution or a container instead.
- The remote Node must satisfy the local dsh's `engines` requirement (current dsh builds ask for 24.9+; when the local version cannot be read, 24.9 is used). If it is older, the plugin can install a portable Node; the host also needs npm registry access, or use "download locally and upload".
- The host key fingerprint is remembered after the first confirmation; a changed host key fingerprint refuses to connect.

### WSL devices (Windows only)

- Needs Windows 10/11 with WSL2 enabled and at least one distribution. No WSL entry on macOS.
- Runs through `wsl.exe`: no sshd and no port needed.
- "Run as root" makes the remote host, agent and terminal all run as root; avoid it unless you need it.
- The distribution still needs Node and dsh; the first deployment prepares the runtime.

### Docker devices (local containers)

- The container must be running; the plugin enters it with `docker exec` and needs no published port.
- It needs a POSIX shell and Node; the first deployment prepares the runtime.

---

## Diagnostics, logs and troubleshooting

**Diagnostics page**: Settings → Remote devices → open a device → `...` → Run diagnostics. The report is read-only: it runs the same environment checks as the wizard and lists the runtime version, service state (with PID and HTTP code), host key fingerprint and the last 40 service log lines, with a next action and a copy button. Those log lines come from the remote service; check them for tokens or internal addresses before pasting into a public issue.

**Error codes**: failure responses normally carry `code`, `error`, `hint` and `retryable` (connection failures also carry `stage` and `action`); the few plain-text 404s required by spec E.2 (missing file, expired edit session) deliberately carry no `code`. The full table is [docs/errors.md](docs/errors.md) (generated from `lib/errors.js`; refresh with `npm run docs:errors`). Common ones:

| Code | Meaning | Next step |
|---|---|---|
| `remote-authentication-failed` | Wrong user, password or key | Re-enter it; check that sshd allows this login method |
| `remote-host-key-changed` | Host key fingerprint differs from the recorded one | Confirm the machine was reinstalled, then update the host key fingerprint |
| `remote-host-not-found` | The hostname cannot be resolved | Check the spelling, or use the IP address directly |
| `preflight-failed` | The remote preflight did not pass (system, disk, home directory or npm registry) | Work through the failed checks in diagnostics; for the registry, switch to "download locally and upload" |
| `terminal-offline` | The terminal could not open a remote channel | Confirm the device is online and reconnect |

The old `runtime-*` deployment codes are superseded by the structured checks behind `preflight-failed`; [docs/errors.md](docs/errors.md) remains the full list.

**Logs**:

- Local plugin logs go to the DSH process console with the `[ssh-remote]` prefix; bridge details start with `bridge:`.
- The remote service log lives on the host; the diagnostics page reads its last 40 lines. Reinstall, restart or stop the service from the device menu after investigating.
- When a local session file is broken (a session disappears from the sidebar or will not open), `node scripts/session-scan.mjs` scans local session logs read-only and reports the problem.

---

## FAQ

**Does the remote have to be Linux?**
Yes. The remote service runs persistently under systemd when available, otherwise setsid; both are Linux. For a Windows host use its WSL distribution, or run the environment in a container.

**Does the remote need Node installed first?**
Not necessarily, but it cannot be below the requirement. When the remote Node is too old (current dsh builds ask for 24.9+), the first deployment downloads a portable Node (about 30 MB, verified and unpacked, used only by dsh) without touching the system. The environment check tells you beforehand.

**Will remote sessions stop if I quit the local app?**
No. The remote side is an independent service and the local app only attaches to it. State converges when you reopen; if a device cannot be reached at startup, a banner explains it and offers a retry.

**Where is the password stored?**
Preferably in the system credential store (Windows Credential Manager / macOS Keychain / Linux libsecret), with only a backend marker in `state.json`. Without a usable store it falls back to a 0600 file and the self-check warns. Credentials follow the OS account, so a new machine needs them again.

**Does the remote dsh expose itself to the LAN?**
No. The remote dsh listens on `127.0.0.1`; cross-machine access goes through SSH, and the plugin's port forwards bind loopback addresses only, never an external interface.

**The SSH Remote panel returns nothing / 403 when the DSH panel is reached through a custom domain or reverse proxy?**
The plugin checks the Host of every request locally: `localhost`, `127.0.0.1`, `[::1]` and any IP literal (such as `192.168.1.5`) are accepted, other domain names get a 403 by default — reads included, because this is the DNS-rebinding fence. When you serve the panel through a domain or proxy, declare the trusted host explicitly: the `DSH_SSH_TRUSTED_HOSTS` environment variable (comma-separated bare `host` or `host:port`), or `dsh web --trusted-host <name>` when starting DSH; the plugin merges those two per request, and both the aggregate plugin and the split plugin packages honour them. The `trustedHosts` plugin option exists only for programmatic integrations and tests — it is not a user-facing setting (the plugin entry takes no plugin configuration). The desktop app and `127.0.0.1`/`localhost` access are unaffected.

**Does deleting a workspace delete remote code?**
No. Deletion clears the local projection and the remote service; the workspace folder stays untouched.

**What if the remote already runs another dsh version?**
The plugin manages versions: when the remote is behind, the device row shows "Update vX→vY" and the "needs attention" area at the top of the list offers "Remote service is outdated · Update service"; one click installs the new version and restarts the service. Reinstall, restart and stop are also in the device menu.

**Why does the first workspace take a minute or two?**
The first deployment uploads the dsh package, prepares the runtime, registers the service and starts the process. The progress bar shows a percentage and an estimate; later workspaces only start a process.

**npm blocked the `ssh2` install script — is that a problem?**
That is ssh2's optional native accelerator. Connections work without it over the pure-JS implementation. Allow the script and reinstall if you want it; doing nothing is fine.

**And the name `dsh-ssh-remote`?**
That npm package belongs to someone else. This project is `@looooong/dsh-ssh`, and the plugin ID matches it; upgrading from an old install, `bin/install.mjs` also removes the old ID entry.

---

## Data and security

- Devices and settings live in the local `$DSH_HOME/ssh-remote/state.json` (0600 on POSIX; the user profile ACL on Windows) and are never written to the remote;
- SSH passwords and key passphrases go to the system credential store first; `state.json` keeps only the `auth.secretBackend` marker. Without a usable store it falls back to a 0600 `state.json` and the self-check warns;
- The remote dsh listens on `127.0.0.1` only and is not exposed;
- The local panel API checks the Host of every request (loopback and IP literals are trusted by default, other domain names get 403 as a DNS-rebinding fence); custom-domain / reverse-proxy deployments must declare the trusted host with the `DSH_SSH_TRUSTED_HOSTS` environment variable or `dsh web --trusted-host` (see the FAQ);
- The first connection records the host key fingerprint; a later change refuses to connect;
- Local model credentials are synced to the remote workspace with 0600 permissions by default; this can be turned off in settings;
- The plugin itself collects no usage data, reports no telemetry, and contacts no network beyond the devices you configure.

---

## Limitations

- The remote target needs Linux, a Node that satisfies the local dsh's `engines` requirement (currently 24.9+, or permission to install the portable Node) and npm registry access or a local upload;
- Windows is not supported as an SSH target; WSL is visible only on Windows;
- Login is password, private key (with passphrase), or ssh-agent. Agent auth uses the `SSH_AUTH_SOCK` of the **local DSH process** (`\\.\pipe\openssh-ssh-agent`-style named pipe on Windows): the plugin only borrows a signature from the key already loaded in the agent, and never reads or stores the key or passphrase. When `SSH_AUTH_SOCK` is unset it does not degrade to a password retry — it reports `ssh-agent-unavailable` and tells you to start the agent and run `ssh-add`. **Agent forwarding (`-A`) is not supported**; the agent only authenticates the local-to-remote hop;
- The first prompt in a session pays one cold runner boot (4-5 s); an idle workspace prewarms the next turn, so follow-ups are effectively immediate. A warm runner holds about 200 MB RSS on the target and only the two most recently used workspaces stay warm; the rest cold-start;
- No local mirror of remote files — the agent and tools run inside the target;
- Text editing is capped at 10 MB and preview at 256 KiB; anything larger is download-only. The local editor is SSH-only;
- The terminal needs a POSIX shell on the remote, and `-R` forwarding needs `AllowTcpForwarding` in sshd;
- Port forwards bind loopback only and never `0.0.0.0`;
- Real-host 30-second network-drop and 8-hour soak acceptance are unfinished; 0.6.0-next.6 remains a prerelease, not a GA release. Root confirmed npm `next` is 0.6.0-next.6 and can be explicitly installed; the default `latest` remains 0.4.1, and next.3 / next.4 / next.5 were never published. The historical stage success and direct E403 remain on record; the actual source of public publication is still unconfirmed. Public availability does not establish that direct OIDC is fixed or will work in future, and does not establish user approval.

---

## Development

```bash
git clone https://github.com/longguanhong0755/dsh-ssh
cd dsh-ssh
npm run check     # repository-wide syntax gate (split packages and test/gate-*.test.mjs included), faster than verify
npm test          # unit and regression tests, plain node:test, no framework
npm run verify    # what CI runs: 10 gates (syntax, error table, styles, two client artifacts + package freshness/budgets, fire-and-forget, timers, tests with anti-fake-green floors, tarball)
npm run e2e:fake  # hermetic fake-SSH end-to-end, 15 scenarios, no real host
```

The UI is split into part files under `lib/client/` that are concatenated in filename order into `lib/client.js` (a classic script, no bundler). After editing any part, run `npm run build:client` before committing; `npm run verify` fails and restores the file when the bundle is stale. The first line of every part is always `// part: <name> -- <what it owns>`.

The terminal xterm vendor is not in the first-screen bundle: the build moves the vendor bodies claimed by `05-vendor-xterm.js` into a separate chunk `lib/client.xterm.js` (about 292 KB next to the 846 KB bundle) that is downloaded the first time a terminal tab opens. Total bytes are essentially unchanged; what is saved is downloading/parsing those ~290 KB on every startup, and users who never open a terminal never fetch the chunk at all. Loading waits at most 20 seconds: a timeout or failure shows a retryable "load failed + retry" state in the terminal view, and a failed tab recovers automatically when another terminal tab on the same page succeeds or a retry works; the rest of the plugin keeps working. The aggregate `packages/client` build still inlines xterm as a compatibility form (it keeps working and makes no chunk request).

The repository also contains the split plugin packages under `packages/` (core, terminal, files). Their Host/Client sources live in the package directories and each generated `client.js` is rebuilt by the package-local build script and has a size cap; `npm run verify` rebuilds every package bundle into a temp directory and byte-compares it.

Three rules the scripts enforce: a new error code must be regenerated into `docs/errors.md` with `npm run docs:errors`; a new style class must actually exist in a style part (`npm run styles` checks both directions, including dead selectors); and a new UI string must be added in both languages (the i18n parity and client-key coverage tests), without editing the base dictionary shards directly.

---

## License

MIT

## Community

This open-source project is linked with, and endorses, the [LINUX DO](https://linux.do/) community.