import { spawn } from 'child_process';
import * as path from 'path';

// Deliberately free of any `vscode` import, so it can be tested against the real host shell.

export interface CommandInputs {
    root: string;
    command: string;
    runner: string;
    scriptPath: string;
    scriptArgs: string;
}

export type ResolvedCommand = { ok: true; commandLine: string } | { ok: false; error: string };

/** Quotes a path as a literal: neither shell expands anything inside single quotes. */
function quotePath(p: string, isWindowsHost: boolean): string {
    return isWindowsHost
        // PowerShell also accepts typographic quotes as string delimiters.
        ? `'${p.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`
        : `'${p.replace(/'/g, `'\\''`)}'`;
}

/** Turns the configured values into one line for the host shell. `command` wins and is used verbatim. */
export function resolveCommand(inputs: CommandInputs, isWindowsHost: boolean): ResolvedCommand {
    if (inputs.command.trim()) {
        return { ok: true, commandLine: inputs.command };
    }

    const hostPath = isWindowsHost ? path.win32 : path.posix;
    const { root, scriptPath, scriptArgs } = inputs;
    if (!scriptPath) {
        return {
            ok: false,
            error: 'nothing to run. Set hostrunner.command, or a script path (HOSTRUNNER_SCRIPT or hostrunner.scriptPath).'
        };
    }
    if (hostPath.isAbsolute(scriptPath)) {
        return { ok: false, error: `script path must be relative to root. Provided: "${scriptPath}"` };
    }

    const runner = inputs.runner.trim();
    // PowerShell evaluates a leading quoted string as a value; `&` makes it a command.
    const callOperator = isWindowsHost && !runner.startsWith('&') ? '&' : '';
    const script = quotePath(hostPath.join(root, scriptPath), isWindowsHost);
    return {
        ok: true,
        commandLine: [callOperator, runner, script, scriptArgs].filter(Boolean).join(' ').trim()
    };
}

export interface RunResult {
    code: number | null;
    signal: NodeJS.Signals | null;
    /** End of each stream, for notifications. The full output goes to `onOutput`. */
    stdoutTail: string;
    stderrTail: string;
}

const TAIL_LENGTH = 1000;
const MAX_FAILURE_TEXT = 300;

/** Describes a failed run. Some tools print their errors to stdout, so both streams are reported. */
export function describeFailure(result: RunResult): string {
    const reason = result.signal
        ? `the command was stopped by signal ${result.signal}`
        : `the command failed with exit code ${result.code}`;
    // Shorten each stream separately, so a long stdout cannot push out stderr.
    const output = [result.stderrTail, result.stdoutTail]
        .map(text => text.trim())
        .filter(Boolean)
        .map(text => text.length > MAX_FAILURE_TEXT ? `…${text.slice(-MAX_FAILURE_TEXT)}` : text)
        .join('\n');
    return output ? `${reason}: ${output}` : `${reason} and printed nothing`;
}

// `powershell -c` reduces every failure to exit code 1; pass the native exit code through.
const POWERSHELL_EXIT = '\nif ($?) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 }';

/** Runs a line in the host shell, streaming its output. Rejects only if the shell cannot be started. */
export function runHostCommand(
    commandLine: string,
    options: { cwd: string; isWindowsHost: boolean; onOutput: (text: string) => void }
): Promise<RunResult> {
    return new Promise((resolve, reject) => {
        // cmd.exe cannot chdir into a UNC path; PowerShell can.
        const child = spawn(options.isWindowsHost ? commandLine + POWERSHELL_EXIT : commandLine, {
            cwd: options.cwd,
            shell: options.isWindowsHost ? 'powershell.exe' : true,
            stdio: ['ignore', 'pipe', 'pipe']
        });

        let stdoutTail = '';
        let stderrTail = '';
        child.stdout.setEncoding('utf8').on('data', (text: string) => {
            stdoutTail = (stdoutTail + text).slice(-TAIL_LENGTH);
            options.onOutput(text);
        });
        child.stderr.setEncoding('utf8').on('data', (text: string) => {
            stderrTail = (stderrTail + text).slice(-TAIL_LENGTH);
            options.onOutput(text);
        });
        child.on('error', reject);
        child.on('close', (code, signal) => resolve({ code, signal, stdoutTail, stderrTail }));
    });
}
