# HostRunner

HostRunner adds status bar buttons that launch **native host applications** from inside a Dev Container or Remote-SSH workspace.

## Why this exists

When you develop inside a Dev Container, everything VS Code does happens in the container: the terminal, the tasks, the debugger. That is usually what you want — but not always.

Some tools cannot live in the container. Vendor GUI applications (debuggers, flash tools, IDE front-ends), licence-dongle software, and anything that needs direct USB or driver access has to run on the host, and on Windows hosts it is frequently a Windows binary. Launching such a tool means leaving the editor, finding the right window, and pointing the application at a source tree that lives somewhere entirely different from the `/workspaces/...` path the container sees.

HostRunner closes that gap. It runs as a **UI extension**, so its code executes on the machine where the VS Code client runs — not in the container — and it launches a host process with a host working directory. One click, no window switching, no manual path translation.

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

Anything else — a local window with no container, a WSL window without a container, a macOS client — is rejected. The extension logs a fatal diagnostic, shows an error notification, and registers no buttons and no command. It stays inert rather than half-working.

The detection is possible precisely because the extension is UI-mode: `process.platform` reports the *client* OS, not the container's. `remoteName` alone cannot tell a Windows client from a Linux one.

## Requirements

* VS Code 1.125.0 or newer, with the Dev Containers extension.
* A workspace opened in a Dev Container (not "Attach to Running Container") or over Remote-SSH.
* On a Windows client with a local Dev Container: the project tree reachable at `\\wsl.localhost\<distro>\...`, which is the default for a Docker daemon running inside WSL.
* The target application must exist **on the host**, resolvable via the host `PATH` or given as an absolute host path.
* If you launch a script rather than a binary, the host interpreter must be able to read it over the share. On a Windows client that means a Windows interpreter reading a `\\wsl.localhost\` path — the script is *not* executed inside WSL.

## Example project

[examples/wsl-devcontainer](examples/wsl-devcontainer/README.md) is a small project for a Windows client with WSL and Docker or Podman. Its README explains how to download it, set it up, and what each button should do.

## Buttons

Each entry in `hostrunner.buttons` is one status bar button that starts one program:

```json
{
    "hostrunner.buttons": {
        "flash": {
            "label": "Flash",
            "icon": "zap",
            "program": "uv",
            "args": ["run", "scripts/flash.py", "--config", "params.json"]
        },
        "trace": {
            "label": "Trace32",
            "icon": "bug",
            "program": "${env:T32_EXE}",
            "args": ["-s", "${root}/scripts/start.cmm"]
        }
    }
}
```

| Field | Required | Description |
|---|---|---|
| `program` | yes | Program to start, see [Path model](#path-model). |
| `args` | no | List of arguments, one per item. |
| `label` | no | Button text. Without it, the entry name (`flash`) is shown. `""` gives a button with only an icon. |
| `icon` | no | Name of a [VS Code icon](https://microsoft.github.io/vscode-codicons/dist/codicon.html). The default is `play`. Image files are not possible. |

* The icon turns into a spinner while the program runs, and into a tick for a few seconds after success. A failure shows a notification.
* Different buttons can run at the same time. Pressing one that is still running asks before it starts a second copy.
* Changes to the settings apply immediately.
* VS Code merges entries from user and workspace settings, so you can add personal buttons next to those of the repository. If both define the same name, the workspace wins.

### No shell

Programs are started directly, not through a shell. Arguments therefore need no quoting, and the same entry works on Windows and Linux. It also means:

* Pipes, `&&` and wildcards do not work. Put them in a script.
* Shell scripts need their interpreter as the program: `"program": "bash", "args": ["flash.sh"]`, or `"program": "powershell.exe", "args": ["-ExecutionPolicy", "Bypass", "-File", "flash.ps1"]`.
* On Windows, batch files (`.cmd`, `.bat`, for example `npm`) need `"program": "cmd.exe"` with `"/c"` as the first argument. `cmd.exe` cannot use a `\\wsl.localhost\...` folder as its working directory.

### Placeholders

`program` and `args` can contain two placeholders:

| Placeholder | Value |
|---|---|
| `${root}` | The resolved `root` |
| `${env:NAME}` | Environment variable `NAME` of the host VS Code process |

An unset variable or an unknown placeholder stops the run with an error. The filled-in values appear in the log, so do not pass secrets as arguments. The program inherits the environment of VS Code and can read them from there.

### Command Palette and keyboard shortcuts

**HostRunner: Run** in the Command Palette asks which button to run, or runs the only one. A shortcut in `keybindings.json` can name a button:

```json
{ "key": "ctrl+alt+f", "command": "hostrunner.run", "args": "flash" }
```

## Path model

1. **`hostrunner.root` is an absolute host path**, shared by all buttons. Every program starts in it.
2. **A `program` without slashes is looked up on the host's `PATH`.** Anything else is a full path, or a path relative to `root`.
3. **The container path is never used.** `/workspaces/...` means nothing to a host process, so the workspace folder is not consulted at all.

On a Windows client, `root` is a Windows path (UNC into WSL, or a local one such as `C:\hostrunner`); on a Linux client it is a POSIX path. Forward slashes in a relative `program` work on both. HostRunner does not change paths in `args`: the program receives them as written, and resolves relative ones against `root` because it starts there.

## Setting `root`

`root` is required. It comes from the `hostrunner.root` setting or from the `HOSTRUNNER_ROOT` environment variable of the host VS Code process. **The environment variable always wins.**

`root` describes the computer, not the project, so commit the buttons without it and let each user set it. On Windows, in PowerShell:

```powershell
[Environment]::SetEnvironmentVariable('HOSTRUNNER_ROOT', '\\wsl.localhost\Ubuntu\home\pete\github\my-repo', 'User')
```

On Linux, set the variable in the environment that VS Code starts from. Then quit VS Code completely and start it again, since the environment is captured at process start.

* A value in your user settings applies to every project that does not set its own `root`. VS Code gives workspace settings priority, so a value committed in `.vscode/settings.json` wins.
* You can commit a default `root`, and the environment variable still overrides it. Without a default, a user who has not set the variable gets a clear error instead of someone else's path.
* The variable applies to every repository opened in that VS Code process. It cannot hold a different `root` for each one.

In JSON, backslashes are doubled: `"hostrunner.root": "\\\\wsl.localhost\\Ubuntu\\home\\pete\\github\\my-repo"`.

### Allow `wsl.localhost` in VS Code

On Windows, VS Code blocks paths that start with `\\` until you allow their host. If `root` is a `\\wsl.localhost\...` path, add this to your **user** settings and restart VS Code:

```json
"security.allowedUNCHosts": ["wsl.localhost"]
```

Workspace settings cannot set this. The entry must match the host in your path, so a `\\wsl$\...` path needs `"wsl$"`. It applies to VS Code and all its extensions.

## Workspace Trust

HostRunner runs programs on your host, outside the container, and a repository can define them in `.vscode/settings.json`. The extension is therefore disabled in Restricted Mode. Trust a workspace only after checking its `hostrunner.*` settings.

## Recipes

### Tools installed in different places

Use a bare name if the tool is on everyone's `PATH`. Otherwise let each user set an environment variable with the full path, and use `"program": "${env:T32_EXE}"`. This also covers tools whose name differs between systems, such as `JLink.exe` and `JLinkExe`.

### Parameters from a JSON file

HostRunner does not read parameter files itself. Pass the file name and let your script parse it:

```json
"flash": { "program": "uv", "args": ["run", "scripts/flash.py", "--config", "params.json"] }
```

The file must be readable from the host. To let users override single values, commit `params.json` with the defaults, add `params.local.json` to `.gitignore`, and have the script apply the second file over the first.

### Files on another machine (SSH)

Over SSH, or with a Dev Container on an SSH host, the project files are not on your computer. Point `root` at a local folder that holds a script, and let the script fetch what it needs.

**Linux client.** For example, `/home/pete/hostrunner/flash.sh` flashes a Raspberry Pi Pico plugged into the client:

```sh
#!/bin/sh
scp pico:my-pico/build/app.uf2 /tmp/app.uf2 && picotool load -f -x /tmp/app.uf2
```

Set `HOSTRUNNER_ROOT=/home/pete/hostrunner` on your computer, and commit the button:

```json
{
    "hostrunner.buttons": {
        "flash": { "label": "Flash Pico", "icon": "zap", "program": "sh", "args": ["flash.sh"] }
    }
}
```

**Windows client.** The same with PowerShell, in `C:\hostrunner\flash.ps1`:

```powershell
scp pico:my-pico/build/app.uf2 "$env:TEMP\app.uf2"
if ($LASTEXITCODE) { exit $LASTEXITCODE }
picotool load -f -x "$env:TEMP\app.uf2"
exit $LASTEXITCODE
```

Set `HOSTRUNNER_ROOT=C:\hostrunner` on your computer, and commit the button:

```json
{
    "hostrunner.buttons": {
        "flash": {
            "label": "Flash Pico",
            "icon": "zap",
            "program": "powershell.exe",
            "args": ["-ExecutionPolicy", "Bypass", "-File", "flash.ps1"]
        }
    }
}
```

On both, the script runs without a terminal, so `scp` cannot ask for a password. Use an SSH key that is loaded in your agent.

## Migrating from 0.2

Version 0.3.0 replaces the single button with `hostrunner.buttons`. HostRunner shows a warning while any of the old inputs still has a value. `hostrunner.root` and `HOSTRUNNER_ROOT` are unchanged.

| Removed | Use instead |
|---|---|
| `hostrunner.scriptRunner`, `HOSTRUNNER_CMD` | `program`, with any options of the runner as the first `args` |
| `hostrunner.scriptPath`, `HOSTRUNNER_SCRIPT` | An item in `args`, or `program` if there was no runner |
| `hostrunner.scriptArgs` | `args`, one item per argument and without shell quotes |
| `hostrunner.buttonLabel` | `label` |
| `hostrunner.command` | `program` and `args`. For shell syntax, use a script or a shell as the `program` |
| Command `hostrunner.runScript` | `hostrunner.run` |

Before:

```json
{
    "hostrunner.scriptRunner": "python.exe",
    "hostrunner.scriptPath": "./scripts/app.py",
    "hostrunner.scriptArgs": "--target frdm-mcxn947",
    "hostrunner.buttonLabel": "Launch Debugger"
}
```

After:

```json
{
    "hostrunner.buttons": {
        "debugger": {
            "label": "Launch Debugger",
            "program": "python.exe",
            "args": ["scripts/app.py", "--target", "frdm-mcxn947"]
        }
    }
}
```

## Diagnostics

Everything the extension does is written to the **HostRunner** output channel (View → Output → HostRunner). At startup it records the detected topology, the workspace and its remote, and the configured buttons. On each run it records `root` and its source (`env` or `settings`), the program, the arguments, and the output as it arrives. Lines of a run start with the name of its button, such as `[Flash]`, so parallel runs stay readable.

When a program fails, the error notification shows the end of its output and has a **Show Log** button that opens this channel.

## Known limitations

* **Attached containers are not supported.** `remoteName` reads `attached-container` there, which fails the topology check.
* **All buttons share one `root`.** There is no working directory per button.
* **Programs may not survive closing VS Code.** HostRunner neither stops nor detaches them.
* **Output is logged line by line.** Text without a line end appears when the line is complete or the program ends.
* **9P share throughput is limited.** A Windows tool that scans many small files under `\\wsl.localhost\` will be noticeably slower than the same tool on NTFS.
