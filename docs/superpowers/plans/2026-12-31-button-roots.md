# Button Roots Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Committed buttons work on every computer without a path, and personal buttons keep their own folder.

**Architecture:** Pure functions in `host.ts` and `buttons.ts` detect the host folder and choose a root. `extension.ts` only reads both settings levels with `inspect()` and logs the result.

**Tech Stack:** TypeScript, VS Code extension API, mocha (tdd ui).

**Spec:** `docs/superpowers/specs/2026-12-31-button-roots-design.md`

## Global Constraints

- `host.ts`, `buttons.ts` and `hostCommand.ts` must not import `vscode`.
- The container path is never used. Programs start without a shell.
- Never guess a folder: anything unreadable means "not detected".
- No environment variables in the configuration.

## Review Focus

- A Linux path as root on a Windows client: a clear error, not "does not exist" (Task 2).
- A blank `root` at any level counts as not set (Task 2).
- `"${root}/tools"` with no other root: an error that names `hostrunner.root` (Task 2).
- A broken project button with the name of a working user button: shows its error, and does not run the user's program (Task 2).
- A local Docker socket in the address must not switch detection off (Task 1).

Test command for all tasks:
`npm run compile-tests && node node_modules/mocha/bin/mocha.js --ui tdd out/test/host.test.js out/test/buttons.test.js out/test/hostCommand.test.js`

### Task 1: Detect the host folder

**Files:** `src/host.ts`, `src/test/host.test.ts`

**Interfaces:**
- Produces: `isHostPath(text: string, os: HostOs): boolean`, `detectHostFolder(authority: string, os: HostOs): string | undefined`

- [ ] Tests: plain path and JSON `hostPath`; WSL, drive letter, Linux; `.code-workspace` gives its folder; `unix://` host is accepted. `undefined` for: SSH parent, `ssh://` or `tcp://` host, `dockerHost`, volume, Linux path on Windows, broken JSON, `ssh-remote+pico`, empty text.
- [ ] Run: fails. Implement. Run: passes. Commit.

### Task 2: Root per button

**Files:** `src/buttons.ts`, `src/hostCommand.ts`, `src/extension.ts`, `package.json`, `src/test/buttons.test.ts`, `src/test/hostCommand.test.ts`

**Interfaces:**
- Consumes: `isHostPath`, `detectHostFolder`
- Produces: `Button.level: 'user' | 'project'`, `Button.root?: string`, `combineButtons(user: unknown, project: unknown): Button[]`, `resolveRoot(button, roots: { user?, project?, detected? }, os): RootResult`, `resolveLaunch(launch, { root, os })`

- [ ] Tests: order of roots for both levels, `root` of a button with and without `${root}`, the Review Focus cases, same name in both places, order of buttons, `${env:NAME}` rejected, `HOSTRUNNER_ROOT` reported as removed, "not found" error names `PATH` and a restart.
- [ ] Run: fails. Implement, and wire up `extension.ts` and `package.json`. Run tests and `npm run compile`: pass. Commit.

### Task 3: Documentation and example

**Files:** `README.md`, `CHANGELOG.md`, `CLAUDE.md`, `.vscode/launch.json`, `.vscodeignore`, `examples/wsl-devcontainer/**`

- [ ] Update every mention of `HOSTRUNNER_ROOT` and `${env:NAME}`. Remove `root` from the example, and replace "Unset variable" with "Not on PATH".
- [ ] Run the example's buttons through the compiled code, with the root detected from a real window address. Package, and check that `docs/` is left out. Commit.
