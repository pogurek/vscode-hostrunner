import * as path from 'path';

// Topology and remote authority logic. No `vscode` import, so it can be tested without an editor.

// --- Topology ---
export type SupportedTopology =
    | { kind: 'wsl-devcontainer'; platform: NodeJS.Platform; remoteName: string }
    | { kind: 'linux-devcontainer'; platform: NodeJS.Platform; remoteName: string }
    | { kind: 'windows-ssh'; platform: NodeJS.Platform; remoteName: string }
    | { kind: 'linux-ssh'; platform: NodeJS.Platform; remoteName: string };

export type Topology =
    | SupportedTopology
    | { kind: 'unsupported'; platform: NodeJS.Platform; remoteName?: string };

export type HostOs = 'windows' | 'linux';

export function detectTopology(platform: NodeJS.Platform, remoteName: string | undefined): Topology {
    // NOTE: UI-mode extension => platform is the *client* OS, not the container's.
    if (remoteName === 'dev-container') {
        // Usually the docker daemon runs in WSL. It can also run on an SSH host:
        // VS Code reports `dev-container` for that too.
        if (platform === 'win32') {
            return { kind: 'wsl-devcontainer', platform, remoteName };
        }
        if (platform === 'linux') {
            return { kind: 'linux-devcontainer', platform, remoteName };
        }
    }
    if (remoteName === 'ssh-remote') {
        if (platform === 'win32') {
            return { kind: 'windows-ssh', platform, remoteName };
        }
        if (platform === 'linux') {
            return { kind: 'linux-ssh', platform, remoteName };
        }
    }
    return { kind: 'unsupported', platform, remoteName };
}

export function describeTopology(t: Topology): string {
    switch (t.kind) {
        case 'wsl-devcontainer':
            return `WSL → devcontainer (platform=${t.platform}, remote=${t.remoteName})`;
        case 'linux-devcontainer':
            return `Linux → devcontainer (platform=${t.platform}, remote=${t.remoteName})`;
        case 'windows-ssh':
            return `Windows → SSH (platform=${t.platform}, remote=${t.remoteName})`;
        case 'linux-ssh':
            return `Linux → SSH (platform=${t.platform}, remote=${t.remoteName})`;
        case 'unsupported':
            return `unsupported (platform=${t.platform}, remote=${t.remoteName ?? 'none'})`;
        default:
            return absurd(t);
    }
}

export function isSupported(t: Topology): t is SupportedTopology {
    return t.kind !== 'unsupported';
}

/** Whether "Reopen in Container" would turn this unsupported window into a supported one. */
export function canReopenInContainer(t: Topology): boolean {
    return (t.remoteName === undefined || t.remoteName === 'wsl')
        && isSupported(detectTopology(t.platform, 'dev-container'));
}

export function hostOs(t: SupportedTopology): HostOs {
    switch (t.kind) {
        case 'wsl-devcontainer':
        case 'windows-ssh':
            return 'windows';
        case 'linux-devcontainer':
        case 'linux-ssh':
            return 'linux';
        default:
            return absurd(t);
    }
}

// --- Remote authority ---
// VS Code hex-encodes the details of some remotes, e.g. `dev-container+7b22...`.
// Decode only what is clearly a path or JSON: an SSH host name can look like hex.
export function decodeAuthority(authority: string): string {
    return authority.replace(/\+((?:[0-9a-f]{2})+)(?=@|$)/gi, (whole: string, hex: string) => {
        const text = Buffer.from(hex, 'hex').toString('utf8');
        return /^[{/\\]/.test(text) ? `+${text}` : whole;
    });
}

// --- Host folder ---
/** Whether the text is an absolute path for the client. `path.win32.isAbsolute` would also accept `/home/...`. */
export function isHostPath(text: string, os: HostOs): boolean {
    return os === 'windows' ? /^([\\/]{2}[^\\/]|[a-z]:[\\/])/i.test(text) : text.startsWith('/');
}

/**
 * Finds the host folder of a dev container in the address of the window. The format is not documented, so
 * anything unexpected means "not found". An address with a parent (`@ssh-remote+...`) does not match: its
 * path belongs to another computer.
 */
export function detectHostFolder(authority: string, os: HostOs): string | undefined {
    const hex = /^dev-container\+((?:[0-9a-f]{2})+)$/i.exec(authority)?.[1];
    const hostPath = hex && readHostPath(Buffer.from(hex, 'hex').toString('utf8'));
    if (!hostPath || !isHostPath(hostPath, os)) {
        return undefined;
    }
    const pathOf = os === 'windows' ? path.win32 : path.posix;
    return pathOf.extname(hostPath) === '.code-workspace' ? pathOf.dirname(hostPath) : hostPath;
}

function readHostPath(content: string): string | undefined {
    if (!content.startsWith('{')) {
        return content;
    }
    try {
        const { hostPath, dockerHost, settings } = JSON.parse(content);
        const isOtherComputer = dockerHost || /^(ssh|tcp):/i.test(settings?.host ?? '');
        return typeof hostPath === 'string' && !isOtherComputer ? hostPath : undefined;
    } catch {
        return undefined;
    }
}

// --- Exhaustiveness helper ---
// Statically unreachable: if this fails to compile, a union variant is unhandled.
function absurd(x: never): never {
    throw new Error(`unreachable: ${JSON.stringify(x)}`);
}
