# Changelog

All notable changes to the "hostrunner" extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.2] - 2026-12-31

### Added
- Icon, license and search keywords for the Marketplace.

## [0.3.1] - 2026-12-31

### Changed
- No error notification in a local or WSL window whose folder has a dev container configuration. Only the offer of Dev Containers to reopen the folder appears.

## [0.3.0] - 2026-12-31

### Added
- Setting `hostrunner.buttons`: any number of named status bar buttons, each with its own `program`, `args`, `label` and `icon`.
- In a local dev container, HostRunner detects the folder of the project on the host. `hostrunner.root` is no longer required there.
- Personal and project buttons each use the `hostrunner.root` of their own settings. A button can also have its own `root`.
- Placeholder `${root}` in `program` and `args`.
- A button shows a spinner while its program runs, and a tick after success. Pressing it again asks before starting a second copy.
- `hostrunner.run` accepts a button name, for keyboard shortcuts.
- Example project in `examples/wsl-devcontainer`, for Docker and Podman.
- When VS Code blocks a `\\wsl.localhost\...` path, the error names the setting that allows it. The README explains it too.

### Changed
- **Breaking:** programs are started directly, without a shell. Arguments reach the program exactly as written.
- **Breaking:** command `hostrunner.runScript` is now `hostrunner.run`.
- Log lines are marked with the name of their button.
- Successful runs no longer show a notification.

### Fixed
- `hostrunner.root` in the local user settings now works. VS Code ignored it in remote windows because of the scope of the setting.

### Removed
- **Breaking:** settings `command`, `scriptPath`, `scriptRunner`, `scriptArgs` and `buttonLabel`, and the environment variables `HOSTRUNNER_SCRIPT`, `HOSTRUNNER_CMD` and `HOSTRUNNER_ROOT`. A warning appears while they still have a value. See "Migrating from 0.2" in the README.

## [0.2.0] - 2026-12-30

### Added
- Support for SSH remotes from Windows and Linux clients: **Windows → SSH** and **Linux → SSH**.
- Unit tests for topology detection and remote authority decoding.

### Changed
- Topology detection moved to `src/host.ts`, which does not depend on the VS Code API.

### Fixed
- When a command fails, the notification shows both stderr and stdout, and has a **Show Log** button. Before, stdout was left out if there was any stderr.
- The workspace URI and decoded remote authority are now logged at startup. The 0.0.8 entry listed this, but the code lacked it.

## [0.1.0] - 2026-12-30

### Added
- Setting `hostrunner.command`: a custom command run verbatim in the host shell, with `hostrunner.root` as the working directory. It takes precedence over the script settings.
- Explicit Workspace Trust declaration: the extension is disabled in Restricted Mode.

### Changed
- Process output is streamed to the HostRunner output channel while the command runs. Notifications show only the end of it.

### Fixed
- On a Windows client, a script without a runner was printed by PowerShell instead of launched, and reported as a success.
- On a Windows client, a quoted `hostrunner.scriptRunner` path caused a PowerShell parse error.
- Commands were terminated after 1 MB of output.
- Output of failing commands was not logged, and their exit code was always reported as 1 on a Windows client.
- `$` in the script path was expanded by the host shell.

## [0.0.8] - 2026-08-02

### Added
- Topology detection combining the client OS (`process.platform`) with `vscode.env.remoteName` to distinguish the two supported setups: **WSL → Dev Container** (Windows client) and **Linux → Dev Container** (native Linux client). The detected topology is reported at startup and on every execution.
- Hard activation guard: in any other environment the extension logs a fatal diagnostic, shows an error notification, and registers no command, status bar item, or configuration listener.
- Setting `hostrunner.root` (overridable by the `HOSTRUNNER_ROOT` environment variable) defining the host-side repository root. It serves as both the working directory of the launched process and the base for script path resolution.
- Platform-aware path handling driven by the detected topology: UNC paths (`\\wsl.localhost\<distro>\...`) on a Windows client, POSIX paths on a Linux client. Forward slashes in `hostrunner.scriptPath` are normalised for the host, so the same value works in both topologies.
- Workspace URI and decoded remote authority logging at startup to expose the host-side path behind a Dev Container workspace.

### Changed
- **Breaking:** `hostrunner.scriptPath` and `HOSTRUNNER_SCRIPT` must now be relative to `hostrunner.root`; absolute paths are rejected. The former rule requiring `HOSTRUNNER_SCRIPT` to be absolute is reversed.
- **Breaking:** the working directory is now always `hostrunner.root`. The workspace folder is no longer consulted, and the CWD fallback heuristic from 0.0.6 has been removed.
- Uniform precedence for all inputs: environment variable wins over workspace setting, for the runner, the root, and the script path alike. The path-source tracking introduced in 0.0.6 is no longer needed.
- PowerShell is used as the execution shell on a Windows client, since `cmd.exe` cannot change directory into a UNC path and would silently start the process in `C:\Windows`.
- Settings descriptions rewritten with per-topology path examples and cross-links; `hostrunner.root`, `hostrunner.scriptRunner`, and `hostrunner.buttonLabel` are now `machine-overridable` in scope.

### Fixed
- Spurious warning notification when a script wrote only a newline to stderr, and trailing blank lines in output notifications; stdout and stderr are now trimmed before reporting.
- Host filesystem existence check removed. It could never succeed on a Windows client inspecting a Linux path, so the CWD fallback it guarded fired unconditionally in the WSL topology.

## [0.0.7] - 2026-08-02

### Added
- Remote context logging at startup using `vscode.env.remoteName` to immediately identify if the extension is running locally, in a Dev Container, or another remote environment.

## [0.0.6] - 2026-08-02

### Added
- Smart Current Working Directory (CWD) fallback logic: If the VS Code workspace path does not exist on the host OS (e.g., when running inside a Dev Container), the extension safely defaults to the script's parent directory.
- Path source tracking to independently handle routing rules for environment variables versus workspace settings.

### Changed
- Enforced strict absolute paths for the `HOSTRUNNER_SCRIPT` environment variable to prevent host/container pathing conflicts.
- Preserved relative path support for workspace settings, resolving them directly against the workspace root.

### Fixed
- Resolved `spawn /bin/sh ENOENT` execution errors that occurred when the extension attempted to run host commands within container-specific workspace directories (like `/workspace`).

## [0.0.5] - 2026-08-02

### Added
- Dedicated "HostRunner" Output Channel for production-visible background logging.
- One-time startup evaluation and logging of `HOSTRUNNER_CMD` and `HOSTRUNNER_SCRIPT` environment variables to simplify debugging.
- Detailed execution logging, which records the resolved working directory, the full command, and standard output/errors into the Output Channel upon every button press.

## [0.0.4] - 2026-08-02

### Added
- Support for host environment variables (`HOSTRUNNER_SCRIPT` and `HOSTRUNNER_CMD`) to allow per-user path resolution and script runner overrides, specifically fixing host path targeting when running inside Dev Containers.

## [0.0.3] - 2026-08-02

### Added
- Explicitly set `"extensionKind": ["ui"]` in `package.json` to ensure the extension runs on the local host machine. This allows the extension to execute scripts locally even when the workspace is open inside a Dev Container or a remote environment.

## [0.0.2] - 2026-08-02

### Added
- Configuration setting `hostrunner.buttonLabel` to allow users to override the default status bar button text (updates dynamically without requiring a window reload).

## [0.0.1] - 2026-08-02

### Added
- A status bar button (`▶ Run HostRunner Script`) to easily trigger external scripts or applications directly from the editor.
- Configuration settings `hostrunner.scriptPath` and `hostrunner.scriptArgs` to define the target executable and its arguments via `settings.json`.
- Native VS Code notification popups to display script execution results (stdout), warnings (stderr), and system errors.