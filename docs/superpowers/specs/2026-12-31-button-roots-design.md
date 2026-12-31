# Design: buttons without machine-specific paths

Status: approved. Target: 0.3.0, which is not released yet.

## Why

A team commits one fixed set of buttons, and they must work on every computer without per-person setup. Only the location of the repository and of the tools differs. The repository location can be detected, and tools are found on `PATH`.

Main case: a Windows client with a dev container in WSL starts TRACE32 with a config file from the repository.

```json
"debug": {
    "label": "Debug",
    "icon": "bug",
    "program": "t32marm",
    "args": ["-c", "${root}/t32/config.t32", "-s", "${root}/t32/start.cmm"]
}
```

## Goals

- In a dev container, project buttons need no `root`.
- Personal buttons (user settings) and project buttons (workspace settings) each run in their own folder.
- A single button can have its own `root`.
- No environment variables in the configuration.

## Not goals

- Finding tools that are not on `PATH`.
- Converting paths in `args`, or changing the content of files.
- Detecting a folder over SSH, where the project is not on the host.

## Behaviour

"Host" is always the computer where VS Code itself runs.

### Which root a button uses

The first one that is set:

| Button from | 1 | 2 | 3 | 4 |
|---|---|---|---|---|
| Project settings | its own `root` | project `hostrunner.root` | detected folder | user `hostrunner.root` |
| User settings | its own `root` | user `hostrunner.root` | detected folder | - |

- With none of them, a run stops with an error that names `hostrunner.root`.
- A root must be an absolute host path.
- `root` of a button may contain `${root}`, which there means the root the button would use without it. `"${root}/tools"` is a subfolder.
- `${root}` in `program` and `args` is the folder the button really runs in.
- The log shows the root and its source: `button`, `project settings`, `detected` or `user settings`.

"Project settings" are `.vscode/settings.json` of the opened folder, or the `.code-workspace` file. In a multi-root window, VS Code ignores these settings in the single folders. "User settings" include remote settings, because VS Code reports the two as one value.

### Same name in both places

The project's button replaces the user's completely. VS Code mixes the fields of both by default, which could pair the program of one with the folder of the other. User buttons keep their place before project buttons.

### Detecting the folder

VS Code puts the host folder of a dev container into the address of the window, as hex: either a plain path, or JSON with `hostPath`. HostRunner uses it only if all of this holds:

- The window is a dev container with a folder open.
- The address has no parent remote (`@ssh-remote+...`) and names no other Docker host (`ssh://`, `tcp://`). Otherwise the path belongs to another computer.
- The path is absolute for the client: `\\...` or a drive letter on Windows, `/...` on Linux.

If the path is a `.code-workspace` file, its folder is used. A project cloned into a Docker volume has no `hostPath`, so nothing is detected.

The folder is the one that was opened. If that is a subfolder of a repository, root is the subfolder.

The address format is not documented. If it cannot be read, HostRunner reports no detected folder and never guesses.

### Removed

- `HOSTRUNNER_ROOT`. The existing warning about removed settings also covers it.
- `${env:NAME}`. It is reported as an unknown placeholder.

### Program not found

The error says to add the tool to `PATH` and then restart VS Code completely, because VS Code reads `PATH` when it starts.

## Approaches

1. **Detect the folder, and keep a root per settings level (chosen).** Works without setup in a dev container. Depends on an undocumented address, so explicit roots stay available.
2. **Only add `root` to each button.** Simplest, but the path differs per person and cannot be committed.
3. **Keep the environment variables.** Works for a team, but everyone has to set them, and one variable cannot hold a different root per project.

## Parts

- `host.ts`: detect the folder from the remote authority.
- `buttons.ts`: read `root` of a button, combine both levels, choose the root, drop `${env:NAME}`.
- `extension.ts`: read both levels with `inspect()`, and log the detected folder and the source of root.
- `hostCommand.ts`: extend the "not found" error.
- `package.json`: add `root` to the button schema, update descriptions.
- Docs: README, CHANGELOG, CLAUDE.md, and the F5 launch config, which sets `HOSTRUNNER_ROOT` today.
- Example project: no `root` and no path to paste. "Unset variable" becomes a button whose program is not on `PATH`.
- `.vscodeignore`: leave out `docs/`.

## Testing

- Unit tests, without VS Code: detection (both address forms, WSL, drive letter, Linux, SSH parent, other Docker host, volume, `.code-workspace`, broken input), root order for both levels, `root` of a button, same name in both places, removed inputs.
- By hand on Windows: the example in a dev container without any `root`, a personal and a project button in the same window, and an SSH window with a user `root`.
- Not testable here: a Linux client. Its address is built by the same code, but this stays unconfirmed.
