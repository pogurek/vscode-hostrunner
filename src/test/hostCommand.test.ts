import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createLinePrefixer, describeFailure, describeStartError, runProgram } from '../hostCommand';

const isWindowsHost = process.platform === 'win32';

suite('Failure report', () => {
    const failure = (stdoutTail: string, stderrTail: string, code: number | null = 1, signal: NodeJS.Signals | null = null) =>
        describeFailure({ code, signal, stdoutTail, stderrTail });

    test('shows an error that was printed to stdout', () => {
        assert.strictEqual(failure('No device found\r\n', '', 249), 'the program failed with exit code 249: No device found');
    });

    test('shows both streams, stderr first', () => {
        assert.strictEqual(failure('out\n', 'err\n'), 'the program failed with exit code 1: err\nout');
    });

    test('says so when the program printed nothing', () => {
        assert.strictEqual(failure(' \n', ''), 'the program failed with exit code 1 and printed nothing');
    });

    test('names the signal that stopped the program', () => {
        assert.strictEqual(failure('', '', null, 'SIGTERM'), 'the program was stopped by signal SIGTERM and printed nothing');
    });

    test('keeps the end of long output without losing stderr', () => {
        const text = failure('x'.repeat(1000) + 'END', 'err');
        assert.ok(text.includes(': err\n…x') && text.endsWith('xEND') && text.length < 400);
    });
});

suite('Starting a program', function () {
    this.timeout(30_000);
    let root: string;

    // Under the VS Code test host execPath is Code.exe, so look node up on PATH instead.
    const nodeExe = (process.env.PATH ?? '').split(path.delimiter)
        .map(dir => path.join(dir, isWindowsHost ? 'node.exe' : 'node')).find(p => fs.existsSync(p)) ?? 'node';

    suiteSetup(() => {
        // Space, quote and dollar sign: all legal in paths, all special to a shell.
        root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hostrunner-')), "it's $HOME dir");
        fs.mkdirSync(root);
        fs.writeFileSync(path.join(root, 'args.js'), 'console.log(JSON.stringify(process.argv.slice(2)))');
        fs.writeFileSync(path.join(root, 'cwd.js'), 'console.log(process.cwd())');
        fs.writeFileSync(path.join(root, 'fail.js'), 'console.log("useful"); console.error("oops"); process.exitCode = 3;');
        fs.writeFileSync(path.join(root, 'big.js'), 'process.stdout.write("x".repeat(2000000) + "END")');
        fs.writeFileSync(path.join(root, 'slow.js'), 'console.log("first"); setTimeout(() => console.log("second"), 1500)');
        fs.writeFileSync(path.join(root, 'tool.cmd'), '@echo RAN\r\n');
    });

    suiteTeardown(() => fs.rmSync(path.dirname(root), { recursive: true, force: true }));

    async function run(program: string, args: string[], onOutput: (text: string) => void = () => { }) {
        let output = '';
        const result = await runProgram({ program, args }, { cwd: root, onOutput: text => { output += text; onOutput(text); } });
        return { ...result, output };
    }

    test('finds a bare name on PATH and starts it in root', async () => {
        assert.strictEqual((await run('node', ['cwd.js'])).output.trim(), fs.realpathSync(root));
    });

    test('starts a program from a full path', async () => {
        assert.strictEqual((await run(nodeExe, ['args.js'])).output.trim(), '[]');
    });

    test('passes arguments exactly as written', async () => {
        const args = ['a b', '$HOME', '%PATH%', `it's "quoted"`, 'c:\\dir\\', '*', '&& echo x', ''];
        assert.deepStrictEqual(JSON.parse((await run('node', ['args.js', ...args])).output), args);
    });

    test('a bare name never starts a program that is only in root', async () => {
        const name = 'hostrunner-only-in-root';
        fs.copyFileSync(nodeExe, path.join(root, isWindowsHost ? `${name}.exe` : name));
        const before = process.env.NoDefaultCurrentDirectoryInExePath;
        delete process.env.NoDefaultCurrentDirectoryInExePath;
        try {
            await assert.rejects(run(name, ['-v']), { code: 'ENOENT' });
            assert.strictEqual(process.env.NoDefaultCurrentDirectoryInExePath, undefined, 'the environment is restored');
        } finally {
            if (before !== undefined) { process.env.NoDefaultCurrentDirectoryInExePath = before; }
        }
    });

    test('does not truncate output above 1 MB', async () => {
        const result = await run('node', ['big.js']);
        assert.strictEqual(result.code, 0);
        assert.ok(result.output.endsWith('END'));
        assert.ok(result.stdoutTail.length < 10_000, 'only a bounded tail is retained');
    });

    test('reports output and the exit code when the program fails', async () => {
        const result = await run('node', ['fail.js']);
        assert.strictEqual(result.code, 3);
        assert.match(result.stdoutTail, /useful/);
        assert.match(result.stderrTail, /oops/);
    });

    test('streams output before the process exits', async () => {
        let firstAt = 0;
        await run('node', ['slow.js'], () => { firstAt ||= Date.now(); });
        assert.ok(Date.now() - firstAt > 1000, 'first output should arrive well before exit');
    });

    async function startError(program: string, cwd = root): Promise<string> {
        try {
            await runProgram({ program, args: [] }, { cwd, onOutput: () => { } });
        } catch (error) {
            return describeStartError(error, program, cwd);
        }
        return assert.fail('the program started');
    }

    test('explains a program that does not exist', async () => {
        assert.match(await startError('hostrunner-no-such-program'), /"hostrunner-no-such-program" was not found.*PATH.*restart VS Code/);
    });

    test('explains a root that does not exist', async () => {
        assert.match(await startError('node', path.join(root, 'missing')), /root .*missing.* does not exist/);
    });

    test('names the setting when VS Code blocks a network path', () => {
        // Only the runtime of VS Code raises this error; plain Node.js allows every host.
        const error = Object.assign(
            new Error("UNC host 'wsl.localhost' access is not allowed"), { code: 'ERR_UNC_HOST_NOT_ALLOWED' });
        const text = describeStartError(error, 'uv', '\\\\wsl.localhost\\Ubuntu\\home\\pete\\my-repo');
        assert.match(text, /"wsl\.localhost"/);
        assert.match(text, /security\.allowedUNCHosts/);
        assert.match(text, /user settings/);
    });

    test('explains that a batch file needs a shell on Windows', async function () {
        if (!isWindowsHost) { this.skip(); }
        assert.match(await startError(path.join(root, 'tool.cmd')), /cmd\.exe/);
    });
});

suite('Marking log lines', () => {
    function collect(...chunks: string[]) {
        const lines: string[] = [];
        const prefixer = createLinePrefixer('[Flash] ', line => lines.push(line));
        chunks.forEach(prefixer.write);
        prefixer.end();
        return lines;
    }

    test('marks each line, also when a line arrives in pieces', () => {
        assert.deepStrictEqual(collect('one\ntw', 'o\nthree'), ['[Flash] one', '[Flash] two', '[Flash] three']);
    });

    test('handles Windows line ends, also when split between chunks', () => {
        assert.deepStrictEqual(collect('one\r', '\ntwo\r\n'), ['[Flash] one', '[Flash] two']);
    });

    test('a progress display that redraws its line is shown step by step', () => {
        assert.deepStrictEqual(collect('10%\r20%\r', '30%\n'), ['[Flash] 10%', '[Flash] 20%', '[Flash] 30%']);
    });

    test('keeps empty lines and adds none at the end', () => {
        assert.deepStrictEqual(collect('one\n\ntwo\n'), ['[Flash] one', '[Flash] ', '[Flash] two']);
    });
});
