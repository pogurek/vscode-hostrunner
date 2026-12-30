# HostRunner

HostRunner adds a status bar button that launches a **native host application** from inside a Dev Container or Remote-SSH workspace.

## Why this exists

When you develop inside a Dev Container, everything VS Code does happens in the container: the terminal, the tasks, the debugger. That is usually what you want — but not always.

Some tools cannot live in the container. Vendor GUI applications (debuggers, flash tools, IDE front-ends), licence-dongle software, and anything that needs direct USB or driver access has to run on the host, and on Windows hosts it is frequently a Windows binary. Launching such a tool means leaving the editor, finding the right window, and pointing the application at a source tree that lives somewhere entirely different from the `/workspaces/...` path the container sees.

HostRunner closes that gap. It runs as a **UI extension**, so its code executes on the machine where the VS Code client runs — not in the container — and it launches a host process with a host working directory. One button, no window switching, no manual path translation.

The concrete case it was built for: a Windows client attached to a Dev Container whose Docker daemon lives in WSL, launching a Windows application that reads the project sources through the `\\wsl.localhost\` share.

## Supported topologies

The extension deliberately supports exactly four arrangements, determined at startup by combining the client OS with the remote context:

| Client OS (`process.platform`) | `vscode.env.remoteName` | Topology |
|---|---|---|
| `win32` | `dev-container` | **WSL → Dev Container** |
| `linux` | `dev-container` | **Linux → Dev Container** |
| `win32` | `ssh-remote` | **Windows → SSH** |
| `linux` | `ssh-remote` | **Linux → SSH** |

A Dev Container on an SSH host (Remote-SSH, then "Reopen in Container") also reports `dev-container`, so it falls under the first two rows.

Anything else — a local window with no container, a WSL window without a container, a macOS client — is rejected. The extension logs a fatal diagnostic, shows an error notification, and registers no button and no command. It stays inert rather than half-working.

The detection is possible precisely because the extension is UI-mode: `process.platform` reports the *client* OS, not the container's. `remoteName` alone cannot tell a Windows client from a Linux one.

## Requirements

* VS Code 1.125.0 or newer, with the Dev Containers extension.
* A workspace opened in a Dev Container (not "Attach to Running Container") or over Remote-SSH.
* On a Windows client with a local Dev Container: the project tree reachable at `\\wsl.localhost\<distro>\...`, which is the default for a Docker daemon running inside WSL.
* The target application must exist **on the host**, resolvable via the host `PATH` or given as an absolute host path.
* If you launch a script rather than a binary, the host interpreter must be able to read it over the share. On a Windows client that means a Windows interpreter reading a `\\wsl.localhost\` path — the script is *not* executed inside WSL.

## Path model

Three ideas, and they are simpler than in previous versions of this extension:

1. **`root` is an absolute host path.** It is the working directory of the launched process and the base for everything else.
2. **`scriptPath` is always relative to `root`.** Absolute values are rejected.
3. **The container path is never used.** `/workspaces/...` means nothing to a host process, so the workspace folder is not consulted at all.

The path flavour follows from the topology. On a Windows client, `root` is a Windows path (UNC into WSL, or a local one such as `C:\hostrunner`) and joining uses Windows rules; on a Linux client, both are POSIX. Forward slashes in `scriptPath` are normalised either way, so `./scripts/app.py` is correct on both.

## Settings

| Setting | Required | Description |
|---|---|---|
| `hostrunner.root` | yes | Absolute host path to the repository root. Working directory and resolution base. |
| `hostrunner.command` | one of these two | Custom command, run verbatim in the host shell with `root` as working directory. Takes precedence over the script settings. |
| `hostrunner.scriptPath` | one of these two | Script path, relative to `root`. |
| `hostrunner.scriptRunner` | no | Host executable used to launch the script. Empty runs the script directly. Put quotes around a path that contains spaces. |
| `hostrunner.scriptArgs` | no | Arguments appended after the script path, passed through the host shell unquoted. |
| `hostrunner.buttonLabel` | no | Status bar text. Empty gives `▶ Run HostRunner Script`. |

All settings default to an empty string; there is no implicit fallback. The button reports an error if `root` is missing, or if neither `command` nor `scriptPath` is set.

`root`, `scriptRunner`, and `buttonLabel` are `machine-overridable` in scope, because they describe the host rather than the project. `command`, `scriptPath` and `scriptArgs` are ordinary window-scoped settings and can be committed to the repository.

## Override strategy

Each of the three path-like inputs can come from either a setting or a host environment variable:

| Setting | Environment variable |
|---|---|
| `hostrunner.root` | `HOSTRUNNER_ROOT` |
| `hostrunner.scriptPath` | `HOSTRUNNER_SCRIPT` |
| `hostrunner.scriptRunner` | `HOSTRUNNER_CMD` |

**The environment variable always wins.** The rule is uniform across all three — there are no per-variable exceptions. `hostrunner.command` has no environment variable; when it is set, `HOSTRUNNER_SCRIPT` and `HOSTRUNNER_CMD` are not used, while `HOSTRUNNER_ROOT` still applies.

The variables are read from the environment of the **host VS Code process**, which is why they can carry host-specific values that would be wrong if committed to a repository. The intended division of labour: commit `scriptPath` and `scriptArgs` to `.vscode/settings.json` so the whole team shares them, and let each developer set `HOSTRUNNER_ROOT` (and `HOSTRUNNER_CMD`, if their tool lives elsewhere) to match their own machine. Setting the variables requires restarting VS Code, since the environment is captured at process start.

### Repository defaults with a per-user `root`

Commit the shared settings without `hostrunner.root`, and let each user set it on their own computer. On Windows, in PowerShell:

```powershell
[Environment]::SetEnvironmentVariable('HOSTRUNNER_ROOT', '\\wsl.localhost\Ubuntu\home\pete\github\my-repo', 'User')
```

On Linux, set the variable in the environment that VS Code starts from. Then quit VS Code completely and start it again.

* Do not rely on user settings for this: VS Code gives workspace settings priority over them, so a value committed in `.vscode/settings.json` wins.
* You can commit a default `root`, and the environment variable still overrides it. Without a default, a user who has not set the variable gets a clear error instead of someone else's path.
* The variable applies to every repository opened in that VS Code process. It cannot hold a different `root` for each one.

## Workspace Trust

HostRunner runs commands on your host, outside the container, and a repository can define them in `.vscode/settings.json`. The extension is therefore disabled in Restricted Mode. Trust a workspace only after checking its `hostrunner.*` settings.

## Example configuration

### Windows client, custom command

```json
{
    "hostrunner.root": "\\\\wsl.localhost\\Ubuntu\\home\\pete\\github\\embedded-cmake-devcontainer",
    "hostrunner.command": "& 'C:\\Program Files\\SEGGER\\JLink\\JLink.exe' -device MCXN947",
    "hostrunner.buttonLabel": "J-Link"
}
```

The command is PowerShell, so a quoted program path needs the call operator `&` in front of it.

### Windows client, WSL → Dev Container

```json
{
    "hostrunner.root": "\\\\wsl.localhost\\Ubuntu\\home\\pete\\github\\embedded-cmake-devcontainer",
    "hostrunner.scriptPath": "./scripts/app.py",
    "hostrunner.scriptRunner": "python.exe",
    "hostrunner.scriptArgs": "--target frdm-mcxn947",
    "hostrunner.buttonLabel": "Launch Debugger"
}
```

Backslashes are doubled because JSON escapes them — a UNC path beginning `\\` is written `\\\\` in the file. The launched process gets `\\wsl.localhost\Ubuntu\home\pete\github\embedded-cmake-devcontainer` as its working directory.

### Linux client, native → Dev Container

```json
{
    "hostrunner.root": "/home/pete/github/embedded-cmake-devcontainer",
    "hostrunner.scriptPath": "./scripts/app.py",
    "hostrunner.scriptRunner": "python3",
    "hostrunner.scriptArgs": "--target frdm-mcxn947",
    "hostrunner.buttonLabel": "Launch Debugger"
}
```

Note that `scriptPath` and `scriptArgs` are identical in both — only the host-specific settings differ, which is exactly the split the setting scopes encourage.

### Parameters from a JSON file

HostRunner does not read parameter files itself, but the script or the host shell can. Relative paths resolve against `root`, and the file must be readable from the host. The file is read on every run. For example, `params.json` in `root`:

```json
{ "device": "MCXN947", "speed": 4000 }
```

**Script.** Pass the file name and let the script parse it:

```json
{
    "hostrunner.scriptPath": "./scripts/app.py",
    "hostrunner.scriptRunner": "python.exe",
    "hostrunner.scriptArgs": "--config params.json"
}
```

To let users override single values, commit `params.json` with the defaults, add `params.local.json` to `.gitignore`, and have the script apply the second file over the first. HostRunner does not merge them.

**Windows client, custom command.** PowerShell reads the file:

```json
{
    "hostrunner.command": "$p = Get-Content -Raw params.json | ConvertFrom-Json; & 'C:\\Program Files\\SEGGER\\JLink\\JLink.exe' -device $p.device -speed $p.speed"
}
```

**Linux client, custom command.** This needs `jq` on the host:

```json
{
    "hostrunner.command": "JLinkExe -device \"$(jq -r .device params.json)\" -speed \"$(jq -r .speed params.json)\""
}
```

### Files on another machine (SSH)

Over SSH, or with a Dev Container on an SSH host, the project files are not on your computer. Point `root` at a local folder that holds a script, and let the script fetch what it needs.

**Linux client.** For example, `/home/pete/hostrunner/flash.sh` flashes a Raspberry Pi Pico plugged into the client:

```sh
#!/bin/sh
scp pico:my-pico/build/app.uf2 /tmp/app.uf2 && picotool load -f -x /tmp/app.uf2
```

Set `HOSTRUNNER_ROOT=/home/pete/hostrunner` on your computer, and commit the rest:

```json
{
    "hostrunner.scriptPath": "./flash.sh",
    "hostrunner.buttonLabel": "Flash Pico"
}
```

**Windows client.** The same with PowerShell, in `C:\hostrunner\flash.ps1`:

```powershell
scp pico:my-pico/build/app.uf2 "$env:TEMP\app.uf2"
if ($LASTEXITCODE) { exit $LASTEXITCODE }
picotool load -f -x "$env:TEMP\app.uf2"
exit $LASTEXITCODE
```

Set these environment variables on your computer:

```text
HOSTRUNNER_ROOT=C:\hostrunner
HOSTRUNNER_CMD=powershell.exe -ExecutionPolicy Bypass -File
```

and commit the rest:

```json
{
    "hostrunner.scriptPath": "./flash.ps1",
    "hostrunner.buttonLabel": "Flash Pico"
}
```

On both, the script runs without a terminal, so `scp` cannot ask for a password. Use an SSH key that is loaded in your agent.

## Diagnostics

Everything the extension does is written to the **HostRunner** output channel (View → Output → HostRunner). At startup it records the detected topology, the workspace and its remote, and the resolved environment variables; on each button press it records the source of every resolved value (`env` or `settings`), the final script path, the working directory, the exact command, and the process output as it arrives.

When a command fails, the error notification shows the end of its output and has a **Show Log** button that opens this channel.

If something does not behave, that log is the first place to look — in particular the `[Config]` lines, which show whether a value came from a setting or was overridden by the environment.

## Known limitations

* **Attached containers are not supported.** `remoteName` reads `attached-container` there, which fails the topology check.
* **`scriptArgs` is not quoted for you.** It is appended verbatim, so quote arguments containing spaces yourself.
* **The result notification waits for the process to finish.** Output appears in the HostRunner channel while it runs; notifications show only the end of it.
* **9P share throughput is limited.** A Windows tool that scans many small files under `\\wsl.localhost\` will be noticeably slower than the same tool on NTFS.