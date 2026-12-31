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

The error is not shown for a local or WSL window whose folder has a dev container configuration. There, Dev Containers offers to reopen the folder in the container, and HostRunner only writes a line to its log.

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
            "program": "t32marm",
            "args": ["-c", "${root}/t32/config.t32", "-s", "${root}/t32/start.cmm"]
        }
    }
}
```

| Field | Required | Description |
|---|---|---|
| `program` | yes | Program to start, see [Path model](#path-model). |
| `args` | no | List of arguments, one per item. |
| `root` | no | Folder for this button only, see [Setting `root`](#setting-root). |
| `label` | no | Button text. Without it, the entry name (`flash`) is shown. `""` gives a button with only an icon. |
| `icon` | no | Name of a [VS Code icon](https://microsoft.github.io/vscode-codicons/dist/codicon.html). The default is `play`. Image files are not possible. |

* The icon turns into a spinner while the program runs, and into a tick for a few seconds after success. A failure shows a notification.
* Different buttons can run at the same time. Pressing one that is still running asks before it starts a second copy.
* Changes to the settings apply immediately.
* Buttons in your user settings appear next to those of the project. If both define the same name, the button of the project replaces yours completely.

### No shell

Programs are started directly, not through a shell. Arguments therefore need no quoting, and the same entry works on Windows and Linux. It also means:

* Pipes, `&&` and wildcards do not work. Put them in a script.
* Shell scripts need their interpreter as the program: `"program": "bash", "args": ["flash.sh"]`, or `"program": "powershell.exe", "args": ["-ExecutionPolicy", "Bypass", "-File", "flash.ps1"]`.
* On Windows, batch files (`.cmd`, `.bat`, for example `npm`) need `"program": "cmd.exe"` with `"/c"` as the first argument. `cmd.exe` cannot use a `\\wsl.localhost\...` folder as its working directory.

### Placeholders

`${root}` in `program` and `args` is the full path of the folder where the button runs. Use it for tools that need a full path. Any other placeholder stops the run with an error.

The arguments appear in the log, so do not pass secrets in them. The program inherits the environment of VS Code and can read them from there.

### Command Palette and keyboard shortcuts

**HostRunner: Run** in the Command Palette asks which button to run, or runs the only one. A shortcut in `keybindings.json` can name a button:

```json
{ "key": "ctrl+alt+f", "command": "hostrunner.run", "args": "flash" }
```

## Path model

1. **Every program starts in `root`**, an absolute path on the host. In a local dev container, HostRunner detects it: it is the folder you opened, as the host sees it.
2. **A `program` without slashes is looked up on the host's `PATH`.** Anything else is a full path, or a path relative to `root`.
3. **The container path is never used.** `/workspaces/...` means nothing to a host process.

On a Windows client, `root` is a Windows path, such as `\\wsl.localhost\Ubuntu\home\pete\my-repo` or `C:\hostrunner`; on a Linux client it is a POSIX path. Forward slashes in a relative `program` work on both. HostRunner does not change paths in `args`: the program receives them as written, and resolves relative ones against `root` because it starts there.

A committed button therefore works on every computer if it uses a program from `PATH` and files from the repository.

## Setting `root`

**In a local dev container you do not need to set anything.** You need `hostrunner.root`:

* over SSH, or with a Dev Container on another computer, because the project files are not on yours
* for a project that was cloned into a Docker volume, because it has no folder on the host
* to run programs in another folder

The first of these that is set is used:

| Button from | 1 | 2 | 3 | 4 |
|---|---|---|---|---|
| Project settings | its own `root` | `hostrunner.root` of the project | detected folder | `hostrunner.root` of the user |
| User settings | its own `root` | `hostrunner.root` of the user | detected folder | - |

So a personal button keeps running in your folder, whatever the project sets:

```json
{
    "hostrunner.root": "C:\\hostrunner",
    "hostrunner.buttons": {
        "flash": { "label": "Flash Pico", "icon": "zap", "program": "cmd.exe", "args": ["/c", "flash.cmd"] }
    }
}
```

* `root` of a button is an absolute path. `${root}` in it stands for the folder the button would use otherwise, so `"root": "${root}/tools"` is a subfolder.
* If you open a subfolder of a repository, the detected folder is that subfolder.
* Do not commit an absolute path. It differs for each person.
* In JSON, backslashes are doubled: `"\\\\wsl.localhost\\Ubuntu\\home\\pete\\my-repo"`.

### Allow `wsl.localhost` in VS Code

On Windows, VS Code blocks paths that start with `\\` until you allow their host. For a project in WSL, add this to your **user** settings and restart VS Code:

```json
"security.allowedUNCHosts": ["wsl.localhost"]
```

Workspace settings cannot set this. The entry must match the host in your path, so a `\\wsl$\...` path needs `"wsl$"`. It applies to VS Code and all its extensions.

## Workspace Trust

HostRunner runs programs on your host, outside the container, and a repository can define them in `.vscode/settings.json`. The extension is therefore disabled in Restricted Mode. Trust a workspace only after checking its `hostrunner.*` settings.

## Recipes

### Tools installed in different places

Use only the name of the tool in `program`, and let everyone add its folder to their `PATH`. Then close all VS Code windows and start VS Code again, because it reads `PATH` when it starts.

If the name differs between systems, such as `JLink.exe` and `JLinkExe`, use a script or two buttons.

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

Add `"hostrunner.root": "/home/pete/hostrunner"` to your user settings, and commit the button without a `root`:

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

Add `"hostrunner.root": "C:\\hostrunner"` to your user settings, and commit the button without a `root`:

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

Version 0.3.0 replaces the single button with `hostrunner.buttons`. HostRunner shows a warning while any of the old inputs still has a value. `hostrunner.root` still exists, but a local dev container no longer needs it.

| Removed | Use instead |
|---|---|
| `hostrunner.scriptRunner`, `HOSTRUNNER_CMD` | `program`, with any options of the runner as the first `args` |
| `hostrunner.scriptPath`, `HOSTRUNNER_SCRIPT` | An item in `args`, or `program` if there was no runner |
| `HOSTRUNNER_ROOT` | Nothing in a local dev container. Otherwise `hostrunner.root` in your user settings |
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

Everything the extension does is written to the **HostRunner** output channel (View → Output → HostRunner). At startup it records the detected topology, the workspace and its remote, and the project folder it detected on the host, and the configured buttons. On each run it records `root` and its source (`button`, `project settings`, `detected` or `user settings`), the program, the arguments, and the output as it arrives. Lines of a run start with the name of its button, such as `[Flash]`, so parallel runs stay readable.

When a program fails, the error notification shows the end of its output and has a **Show Log** button that opens this channel.

## Known limitations

* **Attached containers are not supported.** `remoteName` reads `attached-container` there, which fails the topology check.
* **The project folder is found through an undocumented VS Code format.** If a VS Code update changes it, HostRunner reports that there is no root. Set `hostrunner.root` then.
* **Programs may not survive closing VS Code.** HostRunner neither stops nor detaches them.
* **Output is logged line by line.** Text without a line end appears when the line is complete or the program ends.
* **9P share throughput is limited.** A Windows tool that scans many small files under `\\wsl.localhost\` will be noticeably slower than the same tool on NTFS.
