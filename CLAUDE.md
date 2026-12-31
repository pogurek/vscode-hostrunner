# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

HostRunner is a VS Code **UI extension** (`extensionKind: ["ui"]`) that adds status bar buttons to launch native host applications from inside a Dev Container or a Remote-SSH window. The implementation is `src/extension.ts` (VS Code wiring), `src/host.ts` (topology and remote authority decoding), `src/buttons.ts` (reading and resolving `hostrunner.buttons`) and `src/hostCommand.ts` (process execution and log lines). The last three must not import `vscode`.

Because it's UI-mode, its code runs on the machine hosting the VS Code client (not inside the container), which is what lets it read `process.platform` as the *client* OS and start a host process. This is the whole reason the extension exists — see README.md "Why this exists" for the full rationale.

## Commands

- `npm run compile` — type-check, lint, and build to `dist/extension.js` (this is what `check-types` + `lint` + `esbuild` do together)
- `npm run watch` — parallel watch (esbuild + tsc) for development, used by the `watch` VS Code task
- `npm run check-types` — `tsc --noEmit`
- `npm run lint` — `eslint src`
- `npm test` — runs `pretest` (compile-tests, compile, lint) then `vscode-test`, executing `out/test/**/*.test.js`
- `npm run package` — production build (minified, no sourcemaps) for packaging

To run/debug the extension interactively: use the "Run Extension" launch config (F5) — it builds via the default task and opens a second VS Code window with `test-workspace` loaded as the workspace. That window is local, so the extension stays inert until you reopen the folder in a container.

`src/test/hostCommand.test.ts` tests `hostCommand.ts` with real processes. `src/test/host.test.ts` and `src/test/buttons.test.ts` test `host.ts` and `buttons.ts`. All three also run without VS Code: `npm run compile-tests && node node_modules/mocha/bin/mocha.js --ui tdd out/test/host.test.js out/test/buttons.test.js out/test/hostCommand.test.js`. `src/test/extension.test.ts` is only a placeholder.

## Architecture

`activate()` in `src/extension.ts` drives everything, in this order:

1. **Topology detection** (`detectTopology`): combines `process.platform` with `vscode.env.remoteName` into a discriminated union (`SupportedTopology | unsupported`). Four combinations are supported: `win32` or `linux` with `dev-container` (→ `wsl-devcontainer`, `linux-devcontainer`) or with `ssh-remote` (→ `windows-ssh`, `linux-ssh`). Everything else — a local window, attached (not cloned) container, macOS — is `unsupported`. On unsupported topology the extension logs a fatal message, shows an error notification, and returns early: **no command or status bar items are registered**. It stays inert rather than half-working. If the folder has a dev container configuration and reopening would make the window supported (`canReopenInContainer`), it is just as inert but only logs, without the error notification.
2. **Host path flavour** follows from topology through `hostOs`: a Windows client uses `path.win32` (UNC paths, e.g. `\\wsl.localhost\<distro>\...`), a Linux client uses `path.posix`.
3. **Buttons**: `combineButtons` turns `hostrunner.buttons` into one status bar item per entry. User and workspace values are read separately with `inspect()`, because each button uses the root of its own level; a workspace entry replaces a user entry with the same name completely. A broken entry keeps its button and carries the error, which is shown on press. Items are rebuilt when the setting changes; run state is kept by button name, so it survives that.
4. **Resolution**, done fresh on every run in the `hostrunner.run` command handler: `resolveRoot` chooses the root (order in README.md "Setting `root`"), which must be absolute. The host folder of a dev container comes from the remote authority (`detectHostFolder`), an undocumented format: anything unexpected means "not detected". `resolveLaunch` fills in `${root}`. A program without slashes is left for `PATH`; a relative one is joined onto `root`. Errors abort before execution.
5. **Execution**: `runProgram` spawns the program without a shell, with `cwd: root`, and streams output to the output channel, with each line marked by its button.

`findRemovedSettings` reports settings and env vars from before 0.3.0 that still have a value. They are no longer registered in `package.json`, but VS Code still returns them.

All diagnostics go to the `HostRunner` output channel, including the detected host folder and the source of `root` — that's the first place to check when something misbehaves.

### Key invariants to preserve when editing

- The container path (`/workspaces/...`) is never consulted — `root` is host-only.
- A host folder is detected only if it is on the client computer. Never guess one.
- The extension stays disabled in untrusted workspaces (`capabilities.untrustedWorkspaces`), because workspace settings can define host programs.
- Programs start without a shell, so arguments arrive exactly as written on both systems. Do not add a shell fallback.
- A bare program name must never start a file from `root`. Windows does that by default; `withPathLookupOnly` prevents it.
- Unsupported topologies must remain fully inert (no command registration), not degraded.
- Host paths are handled with `path.win32`/`path.posix` selected by the topology, not the bare Node `path` module, so both flavours can be tested on any system.
