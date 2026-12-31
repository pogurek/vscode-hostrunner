import * as assert from 'assert';
import { canReopenInContainer, decodeAuthority, describeTopology, detectHostFolder, detectTopology, hostOs, HostOs, isSupported } from '../host';

suite('Topology', () => {
	const supported = [
		['win32', 'dev-container', 'wsl-devcontainer', 'windows'],
		['linux', 'dev-container', 'linux-devcontainer', 'linux'],
		['win32', 'ssh-remote', 'windows-ssh', 'windows'],
		['linux', 'ssh-remote', 'linux-ssh', 'linux'],
	] as const;

	for (const [platform, remote, kind, os] of supported) {
		test(`${platform} + ${remote} is ${kind}`, () => {
			const t = detectTopology(platform, remote);
			assert.strictEqual(t.kind, kind);
			assert.ok(isSupported(t));
			assert.strictEqual(hostOs(t), os);
			assert.ok(describeTopology(t).includes(remote));
		});
	}

	const unsupported = [
		['linux', undefined],
		['win32', undefined],
		['linux', 'attached-container'],
		['win32', 'wsl'],
		['darwin', 'dev-container'],
		['darwin', 'ssh-remote'],
	] as const;

	for (const [platform, remote] of unsupported) {
		test(`${platform} + ${remote ?? 'no remote'} is unsupported`, () => {
			assert.strictEqual(isSupported(detectTopology(platform, remote)), false);
		});
	}
});

suite('Reopening in a dev container', () => {
	const cases = [
		['win32', 'wsl', true],
		['win32', undefined, true],
		['linux', undefined, true],
		['darwin', undefined, false],
		['linux', 'attached-container', false],
		['win32', 'dev-container', false],
		['win32', 'ssh-remote', false],
	] as const;

	for (const [platform, remote, expected] of cases) {
		test(`${platform} + ${remote ?? 'no remote'}: ${expected ? 'leads to a supported window' : 'does not apply'}`, () => {
			assert.strictEqual(canReopenInContainer(detectTopology(platform, remote)), expected);
		});
	}
});

suite('Remote authority', () => {
	const hex = (s: string) => Buffer.from(s, 'utf8').toString('hex');

	test('decodes a dev container', () => {
		assert.strictEqual(decodeAuthority(`dev-container+${hex('/home/pete/repo')}`), 'dev-container+/home/pete/repo');
	});
	test('decodes a dev container on an SSH host', () => {
		assert.strictEqual(
			decodeAuthority(`dev-container+${hex('{"hostPath":"/home/pete/repo"}')}@ssh-remote+pico`),
			'dev-container+{"hostPath":"/home/pete/repo"}@ssh-remote+pico'
		);
	});
	test('leaves SSH host names alone, even if they look like hex', () => {
		assert.strictEqual(decodeAuthority('ssh-remote+pico'), 'ssh-remote+pico');
		assert.strictEqual(decodeAuthority('ssh-remote+cafe'), 'ssh-remote+cafe');
	});
});

suite('Host folder of a dev container', () => {
	const address = (content: unknown, parent = '') =>
		`dev-container+${Buffer.from(typeof content === 'string' ? content : JSON.stringify(content), 'utf8').toString('hex')}${parent}`;
	const wsl = '\\\\wsl.localhost\\Ubuntu\\home\\pete\\my repo';

	const detected: [string, unknown, HostOs, string][] = [
		['a WSL folder, as JSON', { hostPath: wsl, localDocker: false, configFile: { path: '/home/pete' } }, 'windows', wsl],
		['a WSL folder, as plain text', wsl, 'windows', wsl],
		['a Windows folder', { hostPath: 'c:\\Users\\pete\\repo' }, 'windows', 'c:\\Users\\pete\\repo'],
		['a Linux folder', { hostPath: '/home/pete/repo' }, 'linux', '/home/pete/repo'],
		['a Linux folder, as plain text', '/home/pete/repo', 'linux', '/home/pete/repo'],
		['a folder with a local Docker socket', { hostPath: '/r', settings: { host: 'unix:///run/docker.sock' } }, 'linux', '/r'],
		['the folder of a workspace file', { hostPath: `${wsl}\\my.code-workspace` }, 'windows', wsl],
	];
	for (const [what, content, os, folder] of detected) {
		test(`finds ${what}`, () => assert.strictEqual(detectHostFolder(address(content), os), folder));
	}

	const ignored: [string, string, HostOs][] = [
		['a container on an SSH host', address({ hostPath: '/home/pete/repo' }, '@ssh-remote+pico'), 'linux'],
		['a Docker host over SSH', address({ hostPath: '/r', settings: { host: 'ssh://pete@server' } }), 'linux'],
		['a Docker host over TCP', address({ hostPath: '/r', settings: { host: 'tcp://server:2375' } }), 'linux'],
		['another Docker host', address({ hostPath: '/r', dockerHost: { host: 'server', port: 2375 } }), 'linux'],
		['a volume', address({ volumeName: 'repo', folder: 'repo' }), 'linux'],
		['a Linux path on a Windows client', address({ hostPath: '/home/pete/repo' }), 'windows'],
		['a Windows path on a Linux client', address({ hostPath: 'C:\\repo' }), 'linux'],
		['a path that is not text', address({ hostPath: 1 }), 'linux'],
		['broken JSON', address('{"hostPath":"/r"'), 'linux'],
		['JSON null', address('null'), 'linux'],
		['an SSH window', 'ssh-remote+pico', 'linux'],
		['a local window', '', 'windows'],
	];
	for (const [what, authority, os] of ignored) {
		test(`finds nothing for ${what}`, () => assert.strictEqual(detectHostFolder(authority, os), undefined));
	}
});