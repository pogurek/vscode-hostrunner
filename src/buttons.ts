import * as path from 'path';
import { HostOs, isHostPath } from './host';

// Reads and resolves the `hostrunner.buttons` setting. No `vscode` import, so it can be tested without an editor.

export interface Launch {
    program: string;
    args: string[];
}

export type LaunchResult = ({ ok: true } & Launch) | { ok: false; error: string };

/** Where a button is defined: in the user settings, or in the settings of the project. */
export type Level = 'user' | 'project';

export interface Button {
    /** Key of the entry in `hostrunner.buttons`. */
    name: string;
    level: Level;
    /** Name for people. Unlike `label`, never empty. */
    title: string;
    /** Status bar label; empty for an icon-only button. */
    label: string;
    icon: string;
    /** As written in the settings, like `launch`: placeholders included. */
    root: string | undefined;
    launch: LaunchResult;
}

const DEFAULT_ICON = 'play';

/** Reads every entry. A broken entry keeps its button and carries the error, so it can be reported on press. */
export function readButtons(setting: unknown, level: Level): Button[] {
    return isRecord(setting) ? Object.entries(setting).map(([name, entry]) => readButton(name, entry, level)) : [];
}

/**
 * Joins the buttons of both levels, user buttons first. A project button replaces a user button with the same
 * name completely, so a program never gets the arguments or the root of another entry.
 */
export function combineButtons(user: unknown, project: unknown): Button[] {
    const projectButtons = readButtons(project, 'project');
    const taken = new Set(projectButtons.map(button => button.name));
    return [...readButtons(user, 'user').filter(button => !taken.has(button.name)), ...projectButtons];
}

function readButton(name: string, entry: unknown, level: Level): Button {
    const fields = isRecord(entry) ? entry : {};
    const label = typeof fields.label === 'string' ? fields.label.trim() : name;
    const icon = isIconName(fields.icon) ? fields.icon : DEFAULT_ICON;
    const root = typeof fields.root === 'string' ? fields.root : undefined;
    return { name, level, title: label || name, label, icon, root, launch: readLaunch(entry) };
}

export function buttonText(icon: string, label: string): string {
    return `$(${icon}) ${label}`.trim();
}

function readLaunch(entry: unknown): LaunchResult {
    if (!isRecord(entry)) {
        return { ok: false, error: 'the entry must be an object with a "program".' };
    }
    const { program, args = [], label, icon, root } = entry;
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
    if (root !== undefined && typeof root !== 'string') {
        return { ok: false, error: '"root" must be a string.' };
    }
    return { ok: true, program: program.trim(), args: [...args] };
}

export interface Roots {
    user?: string;
    project?: string;
    /** Host folder of the dev container. */
    detected?: string;
}

export type RootSource = 'button' | 'project settings' | 'detected' | 'user settings';

export type RootResult = { ok: true; root: string; source: RootSource } | { ok: false; error: string };

/** Chooses the folder a button runs in. Its own root wins; `${root}` in there is the one it would use otherwise. */
export function resolveRoot(button: Pick<Button, 'level' | 'root'>, roots: Roots, os: HostOs): RootResult {
    const candidates: [string | undefined, RootSource][] = button.level === 'project'
        ? [[roots.project, 'project settings'], [roots.detected, 'detected'], [roots.user, 'user settings']]
        : [[roots.user, 'user settings'], [roots.detected, 'detected']];
    const [shared, sharedSource] = candidates.find(([root]) => root?.trim()) ?? [];

    const own = button.root?.trim();
    const unknown = own && findUnknownPlaceholder(own);
    if (unknown) {
        return { ok: false, error: unknownPlaceholderError(unknown) };
    }
    if (!shared && (!own || own.includes(ROOT))) {
        return { ok: false, error: 'there is no root. Set hostrunner.root to a folder on the host.' };
    }
    const root = own ? hostPathOf(os).normalize(fillRoot(own, shared ?? '')) : (shared ?? '').trim();
    if (!isHostPath(root, os)) {
        const kind = os === 'windows' ? 'Windows path, such as C:\\... or \\\\wsl.localhost\\...' : 'path';
        return { ok: false, error: `root must be an absolute ${kind}. Provided: "${root}"` };
    }
    return { ok: true, root, source: own ? 'button' : sharedSource ?? 'button' };
}

/** Fills in `${root}` and locates the program: a bare name is left for PATH, anything else is based on root. */
export function resolveLaunch(launch: Launch, { root, os }: { root: string; os: HostOs }): LaunchResult {
    const unknown = [launch.program, ...launch.args].map(findUnknownPlaceholder).find(Boolean);
    if (unknown) {
        return { ok: false, error: unknownPlaceholderError(unknown) };
    }
    const program = fillRoot(launch.program, root);
    const args = launch.args.map(arg => fillRoot(arg, root));

    const hostPath = hostPathOf(os);
    const isBareName = !(os === 'windows' ? /[\\/]/ : /\//).test(program);
    const located = isBareName || hostPath.isAbsolute(program) ? program : hostPath.join(root, program);
    return { ok: true, program: located, args };
}

const ROOT = '${root}';

function fillRoot(text: string, root: string): string {
    return text.split(ROOT).join(root);
}

function findUnknownPlaceholder(text: string): string | undefined {
    return text.match(/\$\{[^}]*\}/g)?.find(placeholder => placeholder !== ROOT);
}

function unknownPlaceholderError(placeholder: string): string {
    return `unknown placeholder ${placeholder}. Only ${ROOT} is available.`;
}

function hostPathOf(os: HostOs): path.PlatformPath {
    return os === 'windows' ? path.win32 : path.posix;
}

const REMOVED_SETTINGS = ['command', 'scriptPath', 'scriptRunner', 'scriptArgs', 'buttonLabel'];
const REMOVED_VARIABLES = ['HOSTRUNNER_SCRIPT', 'HOSTRUNNER_CMD', 'HOSTRUNNER_ROOT'];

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
