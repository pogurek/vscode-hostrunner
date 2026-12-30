import * as assert from 'assert';
import { buttonText, findRemovedSettings, readButtons, resolveLaunch } from '../buttons';

suite('Reading buttons', () => {
    const one = (entry: unknown) => readButtons({ flash: entry })[0];

    test('reads a complete entry', () => {
        assert.deepStrictEqual(one({ label: 'Flash Pico', icon: 'zap', program: 'uv', args: ['run', 'a b.py'] }), {
            name: 'flash', title: 'Flash Pico', label: 'Flash Pico', icon: 'zap',
            launch: { ok: true, program: 'uv', args: ['run', 'a b.py'] }
        });
    });

    test('only program is required: label defaults to the name, icon to play', () => {
        assert.deepStrictEqual(one({ program: 'uv' }), {
            name: 'flash', title: 'flash', label: 'flash', icon: 'play',
            launch: { ok: true, program: 'uv', args: [] }
        });
    });

    test('an empty label gives an icon-only button that still has a title', () => {
        const button = one({ label: '', icon: 'zap', program: 'uv' });
        assert.strictEqual(buttonText(button.icon, button.label), '$(zap)');
        assert.strictEqual(button.title, 'flash');
    });

    test('keeps the order of the entries', () => {
        const names = readButtons({ zeta: { program: 'z' }, alpha: { program: 'a' } }).map(b => b.name);
        assert.deepStrictEqual(names, ['zeta', 'alpha']);
    });

    test('no setting means no buttons', () => {
        assert.deepStrictEqual(readButtons(undefined), []);
        assert.deepStrictEqual(readButtons({}), []);
    });

    const broken: [string, unknown, RegExp][] = [
        ['no program', { label: 'Flash' }, /program/],
        ['a blank program', { program: ' ' }, /program/],
        ['args that is a string', { program: 'uv', args: 'run x' }, /args/],
        ['args with a number', { program: 'uv', args: ['--speed', 4000] }, /args/],
        ['a label that is not text', { program: 'uv', label: 1 }, /label/],
        ['an icon that is not a name', { program: 'uv', icon: '$(zap)' }, /icon/],
        ['an entry that is not an object', 'uv', /object/],
        ['an entry that is null', null, /object/],
    ];
    for (const [what, entry, problem] of broken) {
        test(`keeps a button with ${what}, with the problem`, () => {
            const button = one(entry);
            assert.strictEqual(button.icon, 'play');
            assert.ok(!button.launch.ok);
            assert.match(button.launch.error, problem);
        });
    }

    test('a broken entry does not affect the others', () => {
        const buttons = readButtons({ bad: {}, good: { program: 'uv' } });
        assert.deepStrictEqual(buttons.map(b => b.launch.ok), [false, true]);
    });
});

suite('Resolving a launch', () => {
    const win = { root: '\\\\wsl.localhost\\Ubuntu\\home\\pete\\repo', isWindowsHost: true };
    const linux = { root: '/home/pete/repo', isWindowsHost: false };
    const resolve = (program: string, args: string[], host: { root: string; isWindowsHost: boolean }, env = {}) =>
        resolveLaunch({ program, args }, { ...host, env });

    test('leaves a bare name for PATH and arguments untouched', () => {
        for (const host of [win, linux]) {
            assert.deepStrictEqual(resolve('uv', ['run', 'a b.py', '$HOME', '"q"'], host),
                { ok: true, program: 'uv', args: ['run', 'a b.py', '$HOME', '"q"'] });
        }
    });

    test('a program with a slash is relative to root', () => {
        assert.deepStrictEqual(resolve('./tools/flash', [], linux), { ok: true, program: '/home/pete/repo/tools/flash', args: [] });
        assert.deepStrictEqual(resolve('tools/flash.exe', [], win),
            { ok: true, program: '\\\\wsl.localhost\\Ubuntu\\home\\pete\\repo\\tools\\flash.exe', args: [] });
        assert.deepStrictEqual(resolve('tools\\flash.exe', [], win),
            { ok: true, program: '\\\\wsl.localhost\\Ubuntu\\home\\pete\\repo\\tools\\flash.exe', args: [] });
    });

    test('a full program path stays as it is', () => {
        assert.deepStrictEqual(resolve('/opt/t32/t32marm', [], linux), { ok: true, program: '/opt/t32/t32marm', args: [] });
        assert.deepStrictEqual(resolve('C:\\T32\\t32marm.exe', [], win), { ok: true, program: 'C:\\T32\\t32marm.exe', args: [] });
    });

    test('fills in placeholders in program and args', () => {
        assert.deepStrictEqual(
            resolve('${env:T32}/t32marm', ['-s', '${root}/start.cmm', '${env:A}-${env:B}'], linux, { T32: '/opt/t32', A: '1', B: '2' }),
            { ok: true, program: '/opt/t32/t32marm', args: ['-s', '/home/pete/repo/start.cmm', '1-2'] });
    });

    test('does not expand placeholders or patterns inside filled-in values', () => {
        assert.deepStrictEqual(resolve('uv', ['${env:A}'], linux, { A: '${root} $& $1' }),
            { ok: true, program: 'uv', args: ['${root} $& $1'] });
    });

    test('names an environment variable that is not set', () => {
        const result = resolve('${env:T32_EXE}', [], linux);
        assert.ok(!result.ok);
        assert.match(result.error, /T32_EXE/);
    });

    test('rejects a program that an empty variable leaves blank', () => {
        assert.strictEqual(resolve('${env:T32_EXE}', [], linux, { T32_EXE: '' }).ok, false);
    });

    test('names an unknown placeholder', () => {
        for (const placeholder of ['${workspaceFolder}', '${env:}', '${}']) {
            const result = resolve('uv', [placeholder], linux);
            assert.ok(!result.ok, placeholder);
            assert.ok(result.error.includes(placeholder), result.error);
        }
    });
});

suite('Removed settings', () => {
    test('finds old settings and variables that still have a value', () => {
        const settings: Record<string, unknown> = { command: 'x', scriptPath: '', root: '/r' };
        assert.deepStrictEqual(findRemovedSettings(key => settings[key], { HOSTRUNNER_CMD: 'python', HOSTRUNNER_ROOT: '/r' }),
            ['hostrunner.command', 'HOSTRUNNER_CMD']);
    });

    test('finds nothing in a migrated setup', () => {
        assert.deepStrictEqual(findRemovedSettings(() => undefined, { HOSTRUNNER_ROOT: '/r' }), []);
    });
});
