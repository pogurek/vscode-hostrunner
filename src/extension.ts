import * as vscode from 'vscode';
import * as path from 'path';
import { resolveCommand, runHostCommand } from './hostCommand';

// --- Topology ---
type SupportedTopology =
    | { kind: 'wsl-devcontainer'; platform: NodeJS.Platform; remoteName: string }
    | { kind: 'linux-devcontainer'; platform: NodeJS.Platform; remoteName: string };

type Topology =
    | SupportedTopology
    | { kind: 'unsupported'; platform: NodeJS.Platform; remoteName?: string };

function detectTopology(platform: NodeJS.Platform, remoteName: string | undefined): Topology {
    // NOTE: UI-mode extension => platform is the *client* OS, not the container's.
    if (remoteName === 'dev-container') {
        // Assumption: Windows client + devcontainer => docker daemon in WSL.
        if (platform === 'win32') {
            return { kind: 'wsl-devcontainer', platform, remoteName };
        }
        if (platform === 'linux') {
            return { kind: 'linux-devcontainer', platform, remoteName };
        }
    }
    return { kind: 'unsupported', platform, remoteName };
}

function describeTopology(t: Topology): string {
    switch (t.kind) {
        case 'wsl-devcontainer':
            return `WSL → devcontainer (platform=${t.platform}, remote=${t.remoteName})`;
        case 'linux-devcontainer':
            return `Linux → devcontainer (platform=${t.platform}, remote=${t.remoteName})`;
        case 'unsupported':
            return `unsupported (platform=${t.platform}, remote=${t.remoteName ?? 'none'})`;
        default:
            return absurd(t);
    }
}

function isSupported(t: Topology): t is SupportedTopology {
    return t.kind !== 'unsupported';
}

// --- Exhaustiveness helper ---
// Statically unreachable: if this fails to compile, a union variant is unhandled.
function absurd(x: never): never {
    throw new Error(`unreachable: ${JSON.stringify(x)}`);
}

export function activate(context: vscode.ExtensionContext) {
    // 1. Create an Output Channel for production-visible logging
    const outputChannel = vscode.window.createOutputChannel('HostRunner');
    context.subscriptions.push(outputChannel);

    outputChannel.appendLine('HostRunner is active!');

    // --- Log Execution Context ---
    const topology = detectTopology(process.platform, vscode.env.remoteName);
    outputChannel.appendLine(`[Environment] Detected topology: ${describeTopology(topology)}`);

    // --- Guard: refuse to operate outside the two supported topologies ---
    if (!isSupported(topology)) {
        const message =
            'HostRunner: unsupported environment. This extension requires a dev container ' +
            'opened from a Windows (WSL) or Linux client. ' +
            `Detected: ${describeTopology(topology)}.`;
        outputChannel.appendLine(`[Fatal] ${message}`);
        outputChannel.appendLine('[Fatal] Extension disabled — no commands or UI registered.');
        vscode.window.showErrorMessage(message);
        return; // nothing else is registered; the extension is inert
    }

    // From here on, `topology` is narrowed to SupportedTopology.
    outputChannel.appendLine(`[Environment] Supported topology confirmed: ${topology.kind}`);

    // Host path flavour depends on the client OS:
    //   wsl-devcontainer   -> Windows client, root is \\wsl.localhost\<distro>\... (UNC)
    //   linux-devcontainer -> Linux client,   root is /home/... (POSIX)
    const isWindowsHost = topology.kind === 'wsl-devcontainer';
    const hostPath = isWindowsHost ? path.win32 : path.posix;

    outputChannel.appendLine(`[Environment] Host path flavour: ${isWindowsHost ? 'win32 (UNC)' : 'posix'}`);
    outputChannel.appendLine(`[Environment] Exec shell: ${isWindowsHost ? 'powershell.exe' : 'default'}`);

    // --- Assign Environment Variables & Report ---
    const envCmd = process.env.HOSTRUNNER_CMD;
    const envScript = process.env.HOSTRUNNER_SCRIPT;
    const envRoot = process.env.HOSTRUNNER_ROOT;

    if (envCmd) {
        outputChannel.appendLine(`[Info] Found host env var: HOSTRUNNER_CMD = "${envCmd}"`);
    } else {
        outputChannel.appendLine(`[Info] Host env var HOSTRUNNER_CMD not found.`);
    }

    if (envScript) {
        outputChannel.appendLine(`[Info] Found host env var: HOSTRUNNER_SCRIPT = "${envScript}"`);
    } else {
        outputChannel.appendLine(`[Info] Host env var HOSTRUNNER_SCRIPT not found.`);
    }

    if (envRoot) {
        outputChannel.appendLine(`[Info] Found host env var: HOSTRUNNER_ROOT = "${envRoot}"`);
    } else {
        outputChannel.appendLine(`[Info] Host env var HOSTRUNNER_ROOT not found.`);
    }
    outputChannel.appendLine('--------------------------------------------------');

    const runButton = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    runButton.command = 'hostrunner.runScript';

    // Function to update the button text based on configuration
    const updateButtonText = () => {
        const config = vscode.workspace.getConfiguration('hostrunner');
        const customLabel = config.get<string>('buttonLabel')?.trim();

        if (customLabel) {
            runButton.text = `$(play) ${customLabel}`;
        } else {
            runButton.text = `$(play) Run HostRunner Script`;
        }
    };

    updateButtonText();
    runButton.show();
    context.subscriptions.push(runButton);

    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration('hostrunner.buttonLabel')) {
                updateButtonText();
            }
        })
    );

    const disposable = vscode.commands.registerCommand('hostrunner.runScript', async () => {
        outputChannel.appendLine(`\n--- Button Pressed ---`);
        outputChannel.appendLine(`[Environment] Topology: ${topology.kind}`);

        const config = vscode.workspace.getConfiguration('hostrunner');
        const customCommand = config.get<string>('command') || '';
        const settingsCmd = config.get<string>('scriptRunner') || '';
        const settingsScript = config.get<string>('scriptPath') || '';
        const settingsRoot = config.get<string>('root') || '';
        const scriptArgs = config.get<string>('scriptArgs') || '';

        // 1. Resolve root (env wins over settings; required, absolute host path)
        const root = envRoot || settingsRoot;
        if (!root) {
            const msg = 'HostRunner: root is not defined (HOSTRUNNER_ROOT or hostrunner.root).';
            vscode.window.showErrorMessage(msg);
            outputChannel.appendLine(`[Error] ${msg}`);
            return;
        }
        if (!hostPath.isAbsolute(root)) {
            const msg = isWindowsHost
                ? `HostRunner: root must be an absolute Windows/UNC path (e.g. \\\\wsl.localhost\\<distro>\\home\\...). Provided: "${root}"`
                : `HostRunner: root must be an absolute POSIX path. Provided: "${root}"`;
            vscode.window.showErrorMessage(msg);
            outputChannel.appendLine(`[Error] ${msg}`);
            return;
        }
        outputChannel.appendLine(`[Config] Root: "${root}" (${envRoot ? 'env' : 'settings'})`);

        // 2. Resolve what to run: a custom command, or runner + script (env wins over settings)
        const finalCmd = envCmd || settingsCmd;
        const rawScriptPath = envScript || settingsScript;
        if (customCommand.trim()) {
            outputChannel.appendLine('[Config] Using hostrunner.command (settings); script settings and HOSTRUNNER_CMD/HOSTRUNNER_SCRIPT are ignored.');
        } else {
            outputChannel.appendLine(finalCmd
                ? `[Config] Script runner: "${finalCmd}" (${envCmd ? 'env' : 'settings'})`
                : '[Config] No script runner; script is executed directly.');
            outputChannel.appendLine(`[Config] Script: "${rawScriptPath}" (${envScript ? 'env' : 'settings'})`);
        }
        const resolved = resolveCommand(
            { root, command: customCommand, runner: finalCmd, scriptPath: rawScriptPath, scriptArgs },
            isWindowsHost
        );
        if (!resolved.ok) {
            const msg = `HostRunner: ${resolved.error}`;
            vscode.window.showErrorMessage(msg);
            outputChannel.appendLine(`[Error] ${msg}`);
            return;
        }

        // 3. Execute; CWD is always the root
        outputChannel.appendLine(`Working Directory: ${root}`);
        outputChannel.appendLine(`Executing Command: ${resolved.commandLine}`);

        try {
            const result = await runHostCommand(resolved.commandLine, {
                cwd: root,
                isWindowsHost,
                onOutput: text => outputChannel.append(text)
            });
            const stdout = result.stdoutTail.trim();
            const stderr = result.stderrTail.trim();

            if (result.code !== 0) {
                const status = result.signal ? `signal ${result.signal}` : `exit code ${result.code}`;
                outputChannel.appendLine(`\n[Error] Command failed with ${status}.`);
                vscode.window.showErrorMessage(`HostRunner Error (${status}): ${stderr || stdout || 'no output'}`);
                return;
            }
            outputChannel.appendLine('\n[Info] Command finished with exit code 0.');
            if (stderr) {
                vscode.window.showWarningMessage(`HostRunner Warning: ${stderr}`);
            }
            vscode.window.showInformationMessage(`HostRunner Output: ${stdout || 'Success'}`);
        } catch (error) {
            const msg = `HostRunner: could not start the command: ${error instanceof Error ? error.message : String(error)}`;
            vscode.window.showErrorMessage(msg);
            outputChannel.appendLine(`[Error] ${msg}`);
        }
    });

    context.subscriptions.push(disposable);
}

export function deactivate() { }