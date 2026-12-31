# HostRunner example: Windows, WSL and a Dev Container

A small project with seven buttons that start programs on Windows from inside a container. Use it to check your setup, or as a starting point for your own buttons.

## You need

- Windows with WSL 2, and Docker or Podman available inside your WSL distribution
- VS Code with the WSL and Dev Containers extensions, and HostRunner 0.3.0 or newer

## Set up

1. In a WSL terminal, download the example into your WSL home folder:

   ```bash
   mkdir ~/hostrunner-example && cd ~/hostrunner-example
   curl -L https://github.com/pogurek/vscode-hostrunner/archive/refs/heads/main.tar.gz | tar xz --strip-components=3 vscode-hostrunner-main/examples/wsl-devcontainer
   ```

2. In the same folder, print its Windows path in the form that JSON needs:

   ```bash
   wslpath -w . | sed 's/\\/\\\\/g'
   ```

   In `.vscode/settings.json`, replace `REPLACE_WITH_YOUR_PATH` with the result. If the environment variable `HOSTRUNNER_ROOT` is set on Windows, it overrides this value.

3. Add this to your VS Code **user** settings, then restart VS Code. Without it, VS Code blocks `\\wsl.localhost` paths. If the path from step 2 starts with `\\\\wsl$`, use `"wsl$"` instead.

   ```json
   "security.allowedUNCHosts": ["wsl.localhost"]
   ```

   With Podman, also add `"dev.containers.dockerPath": "podman"`.

4. Run `code .` in the folder. HostRunner reports an unsupported environment and shows no buttons, because you are not in the container yet.

5. Run **Dev Containers: Reopen in Container**, choose the Docker or Podman configuration, and trust the workspace if asked.

## Try the buttons

Keep **View > Output > HostRunner** open while you press them.

| Button | Expected |
|---|---|
| Where am I | Tick. The log shows the Windows computer name, the `\\wsl.localhost` folder, and the arguments `[two words]`, `[a&b]` and the root |
| (info icon only) | Tick. The log shows the Windows computer name |
| Notepad | Opens this file in Windows Notepad. The icon may spin until Notepad closes |
| Slow | Spins for about 8 seconds and logs one step per second. Pressing it again asks before starting a second copy |
| Fail | Notification with exit code 3 and both output lines |
| Unset variable | Notification: `HOSTRUNNER_TEST_UNSET` is not set on the host |
| No program | Notification: `"program"` is missing |

The last three fail on purpose, to show how HostRunner reports errors. VS Code also marks the last one as a problem in `settings.json`.

Changes to the buttons in `.vscode/settings.json` apply at once.
