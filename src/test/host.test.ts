import * as assert from 'assert';
import { decodeAuthority, describeTopology, detectTopology, hostOs, isSupported } from '../host';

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
