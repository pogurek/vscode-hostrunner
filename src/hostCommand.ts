import { spawn } from 'child_process';
import * as fs from 'fs';
import type { Launch } from './buttons';

// Deliberately free of any `vscode` import, so it can be tested against the real host.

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
        ? `the program was stopped by signal ${result.signal}`
        : `the program failed with exit code ${result.code}`;
    // Shorten each stream separately, so a long stdout cannot push out stderr.
    const output = [result.stderrTail, result.stdoutTail]
        .map(text => text.trim())
        .filter(Boolean)
        .map(text => text.length > MAX_FAILURE_TEXT ? `…${text.slice(-MAX_FAILURE_TEXT)}` : text)
        .join('\n');
    return output ? `${reason}: ${output}` : `${reason} and printed nothing`;
}

/** Starts a program without a shell, streaming its output. Rejects only if it cannot be started. */
export function runProgram(
    { program, args }: Launch,
    options: { cwd: string; onOutput: (text: string, stream: 'stdout' | 'stderr') => void }
): Promise<RunResult> {
    return new Promise((resolve, reject) => {
        const child = withPathLookupOnly(env => spawn(program, args, {
            cwd: options.cwd,
            env,
            stdio: ['ignore', 'pipe', 'pipe']
        }));

        let stdoutTail = '';
        let stderrTail = '';
        child.stdout.setEncoding('utf8').on('data', (text: string) => {
            stdoutTail = (stdoutTail + text).slice(-TAIL_LENGTH);
            options.onOutput(text, 'stdout');
        });
        child.stderr.setEncoding('utf8').on('data', (text: string) => {
            stderrTail = (stderrTail + text).slice(-TAIL_LENGTH);
            options.onOutput(text, 'stderr');
        });
        child.on('error', reject);
        child.on('close', (code, signal) => resolve({ code, signal, stdoutTail, stderrTail }));
    });
}

const NO_CWD_LOOKUP = 'NoDefaultCurrentDirectoryInExePath';

/**
 * Windows looks for a bare program name in the working directory before PATH, so a file in root could
 * replace a tool. Windows reads this variable from our own process, hence the brief change; the child
 * gets the original environment.
 */
function withPathLookupOnly<T>(start: (env: NodeJS.ProcessEnv) => T): T {
    const env = { ...process.env };
    if (process.platform !== 'win32') {
        return start(env);
    }
    const before = process.env[NO_CWD_LOOKUP];
    process.env[NO_CWD_LOOKUP] = '1';
    try {
        return start(env);
    } finally {
        if (before === undefined) {
            delete process.env[NO_CWD_LOOKUP];
        } else {
            process.env[NO_CWD_LOOKUP] = before;
        }
    }
}

/** Explains why a program could not be started. The system reports a missing root as a missing program. */
export function describeStartError(error: unknown, program: string, root: string): string {
    const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
    if (code === 'ENOENT') {
        if (!fs.existsSync(root)) {
            return `root "${root}" does not exist on the host.`;
        }
        return `the program "${program}" was not found. ` + (/[\\/]/.test(program)
            ? 'Use a name that is on the PATH of the host, a full path, or a path relative to root.'
            : 'Add its folder to the PATH of the host, then close all VS Code windows and restart VS Code.');
    }
    if (code === 'EINVAL' && /\.(cmd|bat)$/i.test(program)) {
        return `"${program}" is a batch file. Use "cmd.exe" as the program, with "/c" and the file as arguments.`;
    }
    if (code === 'ERR_UNC_HOST_NOT_ALLOWED' && error instanceof Error) {
        // The host comes from the message, because root or the program can be the blocked path.
        const host = /'([^']+)'/.exec(error.message)?.[1];
        return `VS Code blocks access to the network host ${host ? `"${host}"` : 'in this path'}. ` +
            'Add the host to "security.allowedUNCHosts" in your user settings, then restart VS Code.';
    }
    return `could not start "${program}": ${error instanceof Error ? error.message : String(error)}`;
}

/** Splits streamed text into lines and marks each one, so that parallel runs stay readable in one log. */
export function createLinePrefixer(prefix: string, writeLine: (line: string) => void) {
    let pending = '';
    return {
        write(text: string): void {
            // A `\r` at the very end may be the first half of `\r\n`, so it waits for the next chunk.
            const lines = (pending + text).split(/\r\n|\n|\r(?=[^\n])/);
            pending = lines.pop() ?? '';
            lines.forEach(line => writeLine(prefix + line));
        },
        end(): void {
            if (pending) {
                writeLine(prefix + pending.replace(/\r$/, ''));
                pending = '';
            }
        }
    };
}
