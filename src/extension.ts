import * as vscode from 'vscode';
import * as path from 'path';
import { decodeAuthority, describeTopology, detectTopology, hostOs, isSupported } from './host';
import { Button, buttonText, findRemovedSettings, readButtons, resolveLaunch } from './buttons';
import { createLinePrefixer, describeFailure, describeStartError, runProgram } from './hostCommand';

const MIGRATION_URL = 'https://github.com/pogurek/vscode-hostrunner#migrating-from-02';
const DONE_MS = 3000;

export function activate(context: vscode.ExtensionContext) {
    // 1. Create an Output Channel for production-visible logging
    const outputChannel = vscode.window.createOutputChannel('HostRunner');
    context.subscriptions.push(outputChannel);

    outputChannel.appendLine('HostRunner is active!');

    // --- Log Execution Context ---
    const topology = detectTopology(process.platform, vscode.env.remoteName);
    outputChannel.appendLine(`[Environment] Detected topology: ${describeTopology(topology)}`);

    const workspaceUri = vscode.workspace.workspaceFolders?.[0]?.uri;
    if (workspaceUri) {
        outputChannel.appendLine(`[Environment] Workspace: ${workspaceUri.toString(true)}`);
        outputChannel.appendLine(`[Environment] Remote authority: ${decodeAuthority(workspaceUri.authority)}`);
    }

    // --- Guard: refuse to operate outside the supported topologies ---
    if (!isSupported(topology)) {
        const message =
            'HostRunner: unsupported environment. This extension requires a dev container ' +
            'or an SSH remote, opened from a Windows or Linux client. ' +
            `Detected: ${describeTopology(topology)}.`;
        outputChannel.appendLine(`[Fatal] ${message}`);
        outputChannel.appendLine('[Fatal] Extension disabled — no commands or UI registered.');
        vscode.window.showErrorMessage(message);
        return; // nothing else is registered; the extension is inert
    }

    // From here on, `topology` is narrowed to SupportedTopology.
    outputChannel.appendLine(`[Environment] Supported topology confirmed: ${topology.kind}`);

    // Host path flavour depends on the client OS:
    //   Windows client -> root is \\wsl.localhost\<distro>\... (UNC) or C:\...
    //   Linux client   -> root is /home/... (POSIX)
    const isWindowsHost = hostOs(topology) === 'windows';
    const hostPath = isWindowsHost ? path.win32 : path.posix;

    outputChannel.appendLine(`[Environment] Host path flavour: ${isWindowsHost ? 'win32' : 'posix'}`);
    const envRoot = process.env.HOSTRUNNER_ROOT;
    outputChannel.appendLine(envRoot
        ? `[Info] Found host env var: HOSTRUNNER_ROOT = "${envRoot}"`
        : '[Info] Host env var HOSTRUNNER_ROOT not found.');

    const getConfig = () => vscode.workspace.getConfiguration('hostrunner');
    const getButtons = () => readButtons(getConfig().get('buttons'));

    warnAboutRemovedSettings();
    outputChannel.appendLine('--------------------------------------------------');

    // --- Status bar ---
    // Run state is kept by button name, so it survives a change of the settings.
    const items = new Map<string, { item: vscode.StatusBarItem; button: Button }>();
    const runCounts = new Map<string, number>();
    const doneTimers = new Map<string, NodeJS.Timeout>();

    const isRunning = (name: string) => (runCounts.get(name) ?? 0) > 0;

    const render = (name: string) => {
        const entry = items.get(name);
        if (!entry) {
            return; // removed from the settings while it was running
        }
        const { item, button } = entry;
        const icon = isRunning(name) ? 'sync~spin' : doneTimers.has(name) ? 'check' : button.icon;
        item.text = buttonText(icon, button.label);
    };

    const clearDone = (name: string) => {
        clearTimeout(doneTimers.get(name));
        doneTimers.delete(name);
    };

    const showDone = (name: string) => {
        clearDone(name);
        doneTimers.set(name, setTimeout(() => {
            doneTimers.delete(name);
            render(name);
        }, DONE_MS));
    };

    const disposeItems = () => {
        items.forEach(({ item }) => item.dispose());
        items.clear();
    };

    const refreshButtons = () => {
        disposeItems();
        const buttons = getButtons();
        buttons.forEach((button, index) => {
            // Items with a higher priority are further left; small steps keep the buttons together.
            const item = vscode.window.createStatusBarItem(
                `hostrunner.${button.name}`, vscode.StatusBarAlignment.Left, 100 - index / 1000);
            item.name = `HostRunner: ${button.title}`;
            item.tooltip = button.launch.ok
                ? `${button.title}: ${button.launch.program}`
                : `${button.title}: ${button.launch.error}`;
            item.accessibilityInformation = { label: button.title, role: 'button' };
            item.command = { command: 'hostrunner.run', title: 'Run', arguments: [button.name] };
            items.set(button.name, { item, button });
            render(button.name);
            item.show();
        });
        outputChannel.appendLine(buttons.length > 0
            ? `[Config] Buttons: ${buttons.map(button => button.name).join(', ')}`
            : '[Config] No buttons. Add them to hostrunner.buttons.');
    };

    refreshButtons();
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration('hostrunner.buttons')) {
                refreshButtons();
            }
        }),
        vscode.commands.registerCommand('hostrunner.run', async (name?: unknown) => {
            const button = await chooseButton(name);
            if (button) {
                await run(button);
            }
        }),
        {
            dispose: () => {
                doneTimers.forEach(timer => clearTimeout(timer));
                disposeItems();
            }
        }
    );

    /** A name comes from a status bar button or a keyboard shortcut; without one, the user chooses. */
    async function chooseButton(name: unknown): Promise<Button | undefined> {
        const buttons = getButtons();
        if (typeof name === 'string') {
            const button = buttons.find(candidate => candidate.name === name);
            if (!button) {
                reportError(`there is no button named "${name}" in hostrunner.buttons.`);
            }
            return button;
        }
        if (buttons.length === 0) {
            const openSettings = 'Open Settings';
            const choice = await vscode.window.showInformationMessage(
                'HostRunner: there are no buttons yet. Add one to hostrunner.buttons.', openSettings);
            if (choice === openSettings) {
                await vscode.commands.executeCommand('workbench.action.openSettings', 'hostrunner.buttons');
            }
            return undefined;
        }
        if (buttons.length === 1) {
            return buttons[0];
        }
        const picked = await vscode.window.showQuickPick(
            buttons.map(button => ({
                label: buttonText(button.icon, button.title),
                description: button.launch.ok ? button.launch.program : button.launch.error,
                button
            })),
            { placeHolder: 'Choose what to run on the host' });
        return picked?.button;
    }

    async function run(button: Button): Promise<void> {
        const { name, title } = button;
        const tag = `[${title}]`;

        if (isRunning(name)) {
            const runAnyway = 'Run Anyway';
            const choice = await vscode.window.showWarningMessage(`HostRunner: ${title} is still running.`, runAnyway);
            if (choice !== runAnyway) {
                return;
            }
        }

        const root = envRoot || getConfig().get<string>('root') || '';
        if (!root) {
            reportError('root is not defined (HOSTRUNNER_ROOT or hostrunner.root).', title);
            return;
        }
        if (!hostPath.isAbsolute(root)) {
            reportError(isWindowsHost
                ? `root must be an absolute Windows/UNC path (e.g. \\\\wsl.localhost\\<distro>\\home\\...). Provided: "${root}"`
                : `root must be an absolute POSIX path. Provided: "${root}"`, title);
            return;
        }
        const launch = button.launch.ok
            ? resolveLaunch(button.launch, { root, isWindowsHost, env: process.env })
            : button.launch;
        if (!launch.ok) {
            reportError(launch.error, title);
            return;
        }

        outputChannel.appendLine(`${tag} Root: "${root}" (${envRoot ? 'env' : 'settings'})`);
        outputChannel.appendLine(`${tag} Program: ${launch.program}`);
        outputChannel.appendLine(`${tag} Arguments: ${JSON.stringify(launch.args)}`);

        const writeLine = (line: string) => outputChannel.appendLine(line);
        const log = { stdout: createLinePrefixer(`${tag} `, writeLine), stderr: createLinePrefixer(`${tag} `, writeLine) };

        runCounts.set(name, (runCounts.get(name) ?? 0) + 1);
        clearDone(name);
        render(name);
        try {
            const result = await runProgram(launch, { cwd: root, onOutput: (text, stream) => log[stream].write(text) });
            log.stdout.end();
            log.stderr.end();
            if (result.code === 0) {
                outputChannel.appendLine(`${tag} Finished with exit code 0.`);
                showDone(name);
            } else {
                reportError(describeFailure(result), title);
            }
        } catch (error) {
            reportError(describeStartError(error, launch.program, root), title);
        } finally {
            runCounts.set(name, (runCounts.get(name) ?? 1) - 1);
            render(name);
        }
    }

    /** Logs and shows an error. Does not wait for the user to close the notification. */
    function reportError(message: string, title?: string): void {
        outputChannel.appendLine(`${title ? `[${title}] ` : ''}[Error] ${message}`);
        const showLog = 'Show Log';
        vscode.window.showErrorMessage(`HostRunner: ${title ? `${title}: ` : ''}${message}`, showLog).then(choice => {
            if (choice === showLog) {
                outputChannel.show();
            }
        });
    }

    function warnAboutRemovedSettings(): void {
        const removed = findRemovedSettings(key => getConfig().get(key), process.env);
        if (removed.length === 0) {
            return;
        }
        const message = `HostRunner: ${removed.join(', ')} no longer ${removed.length === 1 ? 'works' : 'work'}. Use hostrunner.buttons instead.`;
        outputChannel.appendLine(`[Warning] ${message}`);
        const openNotes = 'Migration Notes';
        vscode.window.showWarningMessage(message, openNotes).then(choice => {
            if (choice === openNotes) {
                vscode.env.openExternal(vscode.Uri.parse(MIGRATION_URL));
            }
        });
    }
}
export function deactivate() { }
