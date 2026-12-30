import * as path from 'path';

// Reads and resolves the `hostrunner.buttons` setting. No `vscode` import, so it can be tested without an editor.

export interface Launch {
    program: string;
    args: string[];
}

export type LaunchResult = ({ ok: true } & Launch) | { ok: false; error: string };

export interface Button {
    /** Key of the entry in `hostrunner.buttons`. */
    name: string;
    /** Name for people. Unlike `label`, never empty. */
    title: string;
    /** Status bar label; empty for an icon-only button. */
    label: string;
    icon: string;
    /** As written in the settings, placeholders included. */
    launch: LaunchResult;
}

const DEFAULT_ICON = 'play';

/** Reads every entry. A broken entry keeps its button and carries the error, so it can be reported on press. */
export function readButtons(setting: unknown): Button[] {
    return isRecord(setting) ? Object.entries(setting).map(([name, entry]) => readButton(name, entry)) : [];
}

function readButton(name: string, entry: unknown): Button {
    const fields = isRecord(entry) ? entry : {};
    const label = typeof fields.label === 'string' ? fields.label.trim() : name;
    const icon = isIconName(fields.icon) ? fields.icon : DEFAULT_ICON;
    return { name, title: label || name, label, icon, launch: readLaunch(entry) };
}

export function buttonText(icon: string, label: string): string {
    return `$(${icon}) ${label}`.trim();
}

function readLaunch(entry: unknown): LaunchResult {
    if (!isRecord(entry)) {
        return { ok: false, error: 'the entry must be an object with a "program".' };
    }
    const { program, args = [], label, icon } = entry;
    if (typeof program !== 'string' || !program.trim()) {
        return { ok: false, error: '"program" is missing.' };
    }
    if (!Array.isArray(args) || !args.every(arg => typeof arg === 'string')) {
        return { ok: false, error: '"args" must be a list of strings.' };
    }
    if (label !== undefined && typeof label !== 'string') {
        return { ok: false, error: '"label" must be a string.' };
    }
    if (icon !== undefined && !isIconName(icon)) {
        return { ok: false, error: '"icon" must be an icon name, such as "zap".' };
    }
    return { ok: true, program: program.trim(), args: [...args] };
}

export interface HostContext {
    root: string;
    isWindowsHost: boolean;
    env: NodeJS.ProcessEnv;
}

/** Fills in placeholders and locates the program: a bare name is left for PATH, anything else is based on root. */
export function resolveLaunch(launch: Launch, host: HostContext): LaunchResult {
    const errors: string[] = [];
    const fill = (text: string) => text.replace(/\$\{([^}]*)\}/g, (placeholder: string, key: string) => {
        if (key === 'root') {
            return host.root;
        }
        const variable = /^env:(.+)$/.exec(key)?.[1];
        if (!variable) {
            errors.push(`unknown placeholder ${placeholder}. Use \${root} or \${env:NAME}.`);
            return '';
        }
        const value = host.env[variable];
        if (value === undefined) {
            errors.push(`environment variable ${variable} is not set on the host.`);
        }
        return value ?? '';
    });

    const program = fill(launch.program);
    const args = launch.args.map(fill);
    if (errors.length > 0) {
        return { ok: false, error: errors[0] };
    }
    if (!program.trim()) {
        return { ok: false, error: `"program" is empty after filling in ${launch.program}.` };
    }

    const hostPath = host.isWindowsHost ? path.win32 : path.posix;
    const isBareName = !(host.isWindowsHost ? /[\\/]/ : /\//).test(program);
    const located = isBareName || hostPath.isAbsolute(program) ? program : hostPath.join(host.root, program);
    return { ok: true, program: located, args };
}

const REMOVED_SETTINGS = ['command', 'scriptPath', 'scriptRunner', 'scriptArgs', 'buttonLabel'];
const REMOVED_VARIABLES = ['HOSTRUNNER_SCRIPT', 'HOSTRUNNER_CMD'];

/** Names of inputs from before 0.3.0 that still have a value. */
export function findRemovedSettings(getSetting: (key: string) => unknown, env: NodeJS.ProcessEnv): string[] {
    return [
        ...REMOVED_SETTINGS.filter(key => getSetting(key)).map(key => `hostrunner.${key}`),
        ...REMOVED_VARIABLES.filter(name => env[name])
    ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIconName(value: unknown): value is string {
    return typeof value === 'string' && /^[a-z0-9-]+(~[a-z]+)?$/i.test(value);
}
