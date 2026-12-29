import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CommandInputs, describeFailure, resolveCommand, runHostCommand } from '../hostCommand';

const isWindowsHost = process.platform === 'win32';

suite('Failure report', () => {
    const failure = (stdoutTail: string, stderrTail: string, code: number | null = 1, signal: NodeJS.Signals | null = null) =>
        describeFailure({ code, signal, stdoutTail, stderrTail });

    test('shows an error that was printed to stdout', () => {
        assert.strictEqual(failure('No device found\r\n', '', 249), 'the command failed with exit code 249: No device found');
    });

    test('shows both streams, stderr first', () => {
        assert.strictEqual(failure('out\n', 'err\n'), 'the command failed with exit code 1: err\nout');
    });

    test('says so when the command printed nothing', () => {
        assert.strictEqual(failure(' \n', ''), 'the command failed with exit code 1 and printed nothing');
    });

    test('names the signal that stopped the command', () => {
        assert.strictEqual(failure('', '', null, 'SIGTERM'), 'the command was stopped by signal SIGTERM and printed nothing');
    });

    test('keeps the end of long output without losing stderr', () => {
        const text = failure('x'.repeat(1000) + 'END', 'err');
        assert.ok(text.includes(': err\n…x') && text.endsWith('xEND') && text.length < 400);
    });
});

suite('hostCommand', function () {
    this.timeout(30_000);
    let root: string;

    suiteSetup(() => {
        // Space, quote and dollar sign: all legal in paths, all special to a shell.
        root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hostrunner-')), "it's $HOME dir");
        fs.mkdirSync(root);
        fs.writeFileSync(path.join(root, 'tool.cmd'), '@echo RAN %*\r\n');
        fs.writeFileSync(path.join(root, 'hello.js'), 'console.log("HELLO", process.argv.slice(2).join(","))');
        fs.writeFileSync(path.join(root, 'fail.js'), 'console.log("useful"); console.error("oops"); process.exitCode = 3;');
        fs.writeFileSync(path.join(root, 'big.js'), 'process.stdout.write("x".repeat(2000000) + "END")');
        fs.writeFileSync(path.join(root, 'slow.js'), 'console.log("first"); setTimeout(() => console.log("second"), 1500)');
    });

    suiteTeardown(() => fs.rmSync(path.dirname(root), { recursive: true, force: true }));

    const inputs = (over: Partial<CommandInputs>): CommandInputs =>
        ({ root, command: '', runner: '', scriptPath: '', scriptArgs: '', ...over });

    async function run(over: Partial<CommandInputs>, onOutput: (text: string) => void = () => { }) {
        const resolved = resolveCommand(inputs(over), isWindowsHost);
        assert.ok(resolved.ok, resolved.ok ? '' : resolved.error);
        let output = '';
        const result = await runHostCommand(resolved.commandLine, {
            cwd: root, isWindowsHost, onOutput: text => { output += text; onOutput(text); }
        });
        return { ...result, output };
    }

    // Under the VS Code test host execPath is Code.exe, so look node up on PATH instead.
    const nodeExe = (process.env.PATH ?? '').split(path.delimiter)
        .map(dir => path.join(dir, isWindowsHost ? 'node.exe' : 'node')).find(p => fs.existsSync(p)) ?? 'node';

    test('launches a script without a runner on Windows', async function () {
        if (!isWindowsHost) { this.skip(); }
        assert.match((await run({ scriptPath: './tool.cmd' })).output, /^RAN/);
    });

    test('passes arguments to a script without a runner on Windows', async function () {
        if (!isWindowsHost) { this.skip(); }
        assert.match((await run({ scriptPath: './tool.cmd', scriptArgs: '--x 1' })).output, /^RAN --x 1/);
    });

    test('accepts a quoted runner path', async () => {
        assert.match((await run({ runner: `"${nodeExe}"`, scriptPath: 'hello.js', scriptArgs: 'a b' })).output, /HELLO a,b/);
    });

    test('accepts a bare runner name', async () => {
        assert.match((await run({ runner: 'node', scriptPath: 'hello.js' })).output, /HELLO/);
    });

    test('does not add a second call operator to a runner that has one', () => {
        const resolved = resolveCommand(
            { root: 'C:\\r', command: '', runner: '& "C:\\a b\\t.exe"', scriptPath: 's.py', scriptArgs: '' }, true);
        assert.deepStrictEqual(resolved, { ok: true, commandLine: `& "C:\\a b\\t.exe" 'C:\\r\\s.py'` });
    });

    test('runs a custom command in root without a script path', async () => {
        assert.match((await run({ command: 'node hello.js custom' })).output, /HELLO custom/);
    });

    test('custom command takes precedence over the script settings', () => {
        assert.deepStrictEqual(
            resolveCommand(inputs({ command: 'custom', runner: 'node', scriptPath: 'hello.js', scriptArgs: 'x' }), isWindowsHost),
            { ok: true, commandLine: 'custom' });
    });

    test('asks for a command or a script path when neither is set', () => {
        const resolved = resolveCommand(inputs({}), isWindowsHost);
        assert.ok(!resolved.ok);
        assert.match(resolved.error, /hostrunner\.command/);
    });

    test('rejects an absolute script path', () => {
        assert.strictEqual(resolveCommand(inputs({ scriptPath: path.join(root, 'hello.js') }), isWindowsHost).ok, false);
    });

    test('does not truncate output above 1 MB', async () => {
        const result = await run({ command: 'node big.js' });
        assert.strictEqual(result.code, 0);
        assert.ok(result.output.endsWith('END'));
        assert.ok(result.stdoutTail.length < 10_000, 'only a bounded tail is retained');
    });

    test('reports output and the real exit code when the command fails', async () => {
        const result = await run({ command: 'node fail.js' });
        assert.strictEqual(result.code, 3);
        assert.match(result.output, /useful/);
        assert.match(result.output, /oops/);
        assert.match(result.stderrTail, /oops/);
    });

    test('reports failure for a command that does not exist', async () => {
        assert.notStrictEqual((await run({ command: 'hostrunner-no-such-command' })).code, 0);
    });

    test('streams output before the process exits', async () => {
        let firstAt = 0;
        await run({ command: 'node slow.js' }, () => { firstAt ||= Date.now(); });
        assert.ok(Date.now() - firstAt > 1000, 'first output should arrive well before exit');
    });

    test('rejects when the working directory does not exist', async () => {
        await assert.rejects(runHostCommand('node -v', {
            cwd: path.join(root, 'missing'), isWindowsHost, onOutput: () => { }
        }));
    });
});
