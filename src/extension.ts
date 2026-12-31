import * as vscode from 'vscode';
import { canReopenInContainer, decodeAuthority, describeTopology, detectHostFolder, detectTopology, hostOs, isSupported } from './host';
import { Button, buttonText, combineButtons, findRemovedSettings, resolveLaunch, resolveRoot } from './buttons';
import { createLinePrefixer, describeFailure, describeStartError, runProgram } from './hostCommand';

const MIGRATION_URL = 'https://github.com/pogurek/vscode-hostrunner#migrating-from-02';
const DONE_MS = 3000;
// The places where Dev Containers looks for a configuration, relative to the workspace folder.
const DEV_CONTAINER_CONFIGS = '{.devcontainer.json,.devcontainer/devcontainer.json,.devcontainer/*/devcontainer.json}';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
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
        if (canReopenInContainer(topology) && await hasDevContainerConfig()) {
            // Dev Containers offers to reopen the folder; an error next to that would only confuse.
            outputChannel.appendLine('[Environment] This folder has a dev container. Reopen it in the container to use HostRunner.');
            return; // inert, like below
        }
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

    // The host folder of a dev container. Over SSH there is none: the project is on another computer.
    const os = hostOs(topology);
    const detectedRoot = detectHostFolder(workspaceUri?.authority ?? '', os);
    outputChannel.appendLine(`[Environment] Detected project folder on the host: ${detectedRoot ?? 'none'}`);

    const getConfig = () => vscode.workspace.getConfiguration('hostrunner');
    // VS Code merges both levels into one value. HostRunner needs them apart, so that each button gets the root of its own level.
    const getLevels = (key: string) => {
        const values = getConfig().inspect<unknown>(key);
        return { user: values?.globalValue, project: values?.workspaceValue };
    };
    const getButtons = () => {
        const { user, project } = getLevels('buttons');
        return combineButtons(user, project);
    };
    const getRoots = () => {
        const { user, project } = getLevels('root');
        const text = (value: unknown) => typeof value === 'string' ? value : undefined;
        return { user: text(user), project: text(project), detected: detectedRoot };
    };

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

    async function hasDevContainerConfig(): Promise<boolean> {
        try {
            // `null` turns off `files.exclude`, which could hide the configuration.
            return (await vscode.workspace.findFiles(DEV_CONTAINER_CONFIGS, null, 1)).length > 0;
        } catch (error) {
            outputChannel.appendLine(`[Warning] Could not look for a dev container configuration: ${error}`);
            return false;
        }
    }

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

        if (!button.launch.ok) {
            reportError(button.launch.error, title);
            return;
        }
        const root = resolveRoot(button, getRoots(), os);
        if (!root.ok) {
            reportError(root.error, title);
            return;
        }
        const launch = resolveLaunch(button.launch, { root: root.root, os });
        if (!launch.ok) {
            reportError(launch.error, title);
            return;
        }

        outputChannel.appendLine(`${tag} Root: "${root.root}" (${root.source})`);
        outputChannel.appendLine(`${tag} Program: ${launch.program}`);
        outputChannel.appendLine(`${tag} Arguments: ${JSON.stringify(launch.args)}`);

        const writeLine = (line: string) => outputChannel.appendLine(line);
        const log = { stdout: createLinePrefixer(`${tag} `, writeLine), stderr: createLinePrefixer(`${tag} `, writeLine) };

        runCounts.set(name, (runCounts.get(name) ?? 0) + 1);
        clearDone(name);
        render(name);
        try {
            const result = await runProgram(launch, { cwd: root.root, onOutput: (text, stream) => log[stream].write(text) });
            log.stdout.end();
            log.stderr.end();
            if (result.code === 0) {
                outputChannel.appendLine(`${tag} Finished with exit code 0.`);
                showDone(name);
            } else {
                reportError(describeFailure(result), title);
            }
        } catch (error) {
            reportError(describeStartError(error, launch.program, root.root), title);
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
        const message = `HostRunner: ${removed.join(', ')} no longer ${removed.length === 1 ? 'works' : 'work'}. The migration notes say what to use instead.`;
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
