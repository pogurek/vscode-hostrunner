import * as assert from 'assert';
import { buttonText, combineButtons, findRemovedSettings, readButtons, resolveLaunch, resolveRoot } from '../buttons';
import { HostOs } from '../host';

suite('Reading buttons', () => {
    const one = (entry: unknown) => readButtons({ flash: entry }, 'project')[0];

    test('reads a complete entry', () => {
        assert.deepStrictEqual(one({ label: 'Flash Pico', icon: 'zap', program: 'uv', args: ['run', 'a b.py'] }), {
            name: 'flash', level: 'project', title: 'Flash Pico', label: 'Flash Pico', icon: 'zap', root: undefined,
            launch: { ok: true, program: 'uv', args: ['run', 'a b.py'] }
        });
    });

    test('only program is required: label defaults to the name, icon to play', () => {
        assert.deepStrictEqual(one({ program: 'uv' }), {
            name: 'flash', level: 'project', title: 'flash', label: 'flash', icon: 'play', root: undefined,
            launch: { ok: true, program: 'uv', args: [] }
        });
    });

    test('an empty label gives an icon-only button that still has a title', () => {
        const button = one({ label: '', icon: 'zap', program: 'uv' });
        assert.strictEqual(buttonText(button.icon, button.label), '$(zap)');
        assert.strictEqual(button.title, 'flash');
    });

    test('keeps the order of the entries', () => {
        const names = readButtons({ zeta: { program: 'z' }, alpha: { program: 'a' } }, 'user').map(b => b.name);
        assert.deepStrictEqual(names, ['zeta', 'alpha']);
    });

    test('no setting means no buttons', () => {
        assert.deepStrictEqual(readButtons(undefined, 'user'), []);
        assert.deepStrictEqual(readButtons({}, 'user'), []);
    });

    const broken: [string, unknown, RegExp][] = [
        ['no program', { label: 'Flash' }, /program/],
        ['a blank program', { program: ' ' }, /program/],
        ['args that is a string', { program: 'uv', args: 'run x' }, /args/],
        ['args with a number', { program: 'uv', args: ['--speed', 4000] }, /args/],
        ['a label that is not text', { program: 'uv', label: 1 }, /label/],
        ['an icon that is not a name', { program: 'uv', icon: '$(zap)' }, /icon/],
        ['a root that is not text', { program: 'uv', root: 1 }, /root/],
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
        const buttons = readButtons({ bad: {}, good: { program: 'uv' } }, 'user');
        assert.deepStrictEqual(buttons.map(b => b.launch.ok), [false, true]);
    });
});

suite('Combining user and project buttons', () => {
    test('user buttons come first, and each keeps its level', () => {
        const buttons = combineButtons({ mine: { program: 'a' } }, { team: { program: 'b' } });
        assert.deepStrictEqual(buttons.map(b => [b.name, b.level]), [['mine', 'user'], ['team', 'project']]);
    });

    test('a project button replaces a user button with the same name completely', () => {
        const buttons = combineButtons({ flash: { program: 'a', args: ['x'], root: '/mine' } }, { flash: { program: 'b' } });
        assert.strictEqual(buttons.length, 1);
        assert.strictEqual(buttons[0].level, 'project');
        assert.strictEqual(buttons[0].root, undefined);
        assert.deepStrictEqual(buttons[0].launch, { ok: true, program: 'b', args: [] });
    });

    test('a broken project button does not fall back to the user button', () => {
        const buttons = combineButtons({ flash: { program: 'a' } }, { flash: {} });
        assert.deepStrictEqual(buttons.map(b => b.launch.ok), [false]);
    });

    test('either level can be missing', () => {
        assert.deepStrictEqual(combineButtons(undefined, undefined), []);
        assert.strictEqual(combineButtons({ a: { program: 'a' } }, undefined).length, 1);
        assert.strictEqual(combineButtons(undefined, { a: { program: 'a' } }).length, 1);
    });
});

suite('Choosing the root', () => {
    const all = { user: '/user', project: '/project', detected: '/detected' };
    const choose = (level: 'user' | 'project', root: string | undefined, roots: Parameters<typeof resolveRoot>[1], os: HostOs = 'linux') =>
        resolveRoot({ level, root }, roots, os);

    test('a project button uses project settings, then the detected folder, then user settings', () => {
        assert.deepStrictEqual(choose('project', undefined, all), { ok: true, root: '/project', source: 'project settings' });
        assert.deepStrictEqual(choose('project', undefined, { ...all, project: undefined }), { ok: true, root: '/detected', source: 'detected' });
        assert.deepStrictEqual(choose('project', undefined, { user: '/user' }), { ok: true, root: '/user', source: 'user settings' });
    });

    test('a user button uses user settings, then the detected folder, and never project settings', () => {
        assert.deepStrictEqual(choose('user', undefined, all), { ok: true, root: '/user', source: 'user settings' });
        assert.deepStrictEqual(choose('user', undefined, { ...all, user: undefined }), { ok: true, root: '/detected', source: 'detected' });
        assert.strictEqual(choose('user', undefined, { project: '/project' }).ok, false);
    });

    test('the root of the button wins', () => {
        for (const level of ['user', 'project'] as const) {
            assert.deepStrictEqual(choose(level, '/own', all), { ok: true, root: '/own', source: 'button' });
        }
        assert.deepStrictEqual(choose('user', 'C:\\own', {}, 'windows'), { ok: true, root: 'C:\\own', source: 'button' });
    });

    test('${root} in the root of a button is the root it would use otherwise', () => {
        assert.deepStrictEqual(choose('project', '${root}/tools', all), { ok: true, root: '/project/tools', source: 'button' });
        assert.deepStrictEqual(choose('user', '${root}/tools', all), { ok: true, root: '/user/tools', source: 'button' });
        assert.deepStrictEqual(
            choose('project', '${root}/tools', { detected: '\\\\wsl.localhost\\Ubuntu\\repo' }, 'windows'),
            { ok: true, root: '\\\\wsl.localhost\\Ubuntu\\repo\\tools', source: 'button' });
    });

    test('a blank root counts as not set', () => {
        assert.deepStrictEqual(choose('project', ' ', { project: '', detected: '/detected' }), { ok: true, root: '/detected', source: 'detected' });
    });

    const errors: [string, string | undefined, Parameters<typeof resolveRoot>[1], HostOs, RegExp][] = [
        ['no root at all', undefined, {}, 'linux', /hostrunner\.root/],
        ['${root} without another root', '${root}/tools', {}, 'linux', /hostrunner\.root/],
        ['an unknown placeholder', '${env:HOME}/tools', all, 'linux', /\$\{env:HOME\}/],
        ['a relative root', 'tools', all, 'linux', /absolute.*"tools"/],
        ['a Linux path on a Windows client', undefined, { project: '/home/pete/repo' }, 'windows', /absolute Windows.*\/home\/pete\/repo/],
    ];
    for (const [what, root, roots, os, problem] of errors) {
        test(`explains ${what}`, () => {
            const result = choose('project', root, roots, os);
            assert.ok(!result.ok);
            assert.match(result.error, problem);
        });
    }
});

suite('Resolving a launch', () => {
    const win = { root: '\\\\wsl.localhost\\Ubuntu\\home\\pete\\repo', os: 'windows' } as const;
    const linux = { root: '/home/pete/repo', os: 'linux' } as const;
    const resolve = (program: string, args: string[], host: { root: string; os: HostOs }) => resolveLaunch({ program, args }, host);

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

    test('fills in ${root} in program and args', () => {
        assert.deepStrictEqual(resolve('${root}/bin/t32marm', ['-c', '${root}/config.t32', '${root}:${root}'], linux),
            { ok: true, program: '/home/pete/repo/bin/t32marm', args: ['-c', '/home/pete/repo/config.t32', '/home/pete/repo:/home/pete/repo'] });
    });

    test('does not expand patterns inside the root', () => {
        assert.deepStrictEqual(resolve('uv', ['${root}'], { root: '/r $& $1', os: 'linux' }), { ok: true, program: 'uv', args: ['/r $& $1'] });
    });

    test('names an unknown placeholder', () => {
        for (const placeholder of ['${workspaceFolder}', '${env:T32_EXE}', '${}']) {
            for (const result of [resolve('uv', [placeholder], linux), resolve(placeholder, [], linux)]) {
                assert.ok(!result.ok, placeholder);
                assert.ok(result.error.includes(placeholder), result.error);
            }
        }
    });
});

suite('Removed settings', () => {
    test('finds old settings and variables that still have a value', () => {
        const settings: Record<string, unknown> = { command: 'x', scriptPath: '', root: '/r' };
        assert.deepStrictEqual(findRemovedSettings(key => settings[key], { HOSTRUNNER_CMD: 'python', HOSTRUNNER_ROOT: '/r' }),
            ['hostrunner.command', 'HOSTRUNNER_CMD', 'HOSTRUNNER_ROOT']);
    });

    test('finds nothing in a migrated setup', () => {
        assert.deepStrictEqual(findRemovedSettings(() => undefined, { HOSTRUNNER_ROOT: '' }), []);
    });
});
