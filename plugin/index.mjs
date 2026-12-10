import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { getConfigValue } from '../../src/util.js';
import { createWindowsEncryption } from './dpapi.mjs';
import { registerRoutes } from './routes.mjs';

export const info = {
    id: 'chatgpt-plan',
    name: 'ChatGPT Plan Usage',
    description: 'Sign in with ChatGPT for local SillyTavern conversations.',
};

let cleanup;

export async function init(router) {
    const args = globalThis.COMMAND_LINE_ARGS;
    if (process.platform !== 'win32' || !args || args.listen || args.disableCsrf ||
        args.enableCorsProxy || getConfigValue('enableUserAccounts', false, 'boolean')) {
        console.warn('[ChatGPT Plan Usage] Enable loopback-only Windows, single-user mode and CSRF protection, with the CORS proxy disabled.');
        return;
    }
    const { LOCALAPPDATA } = process.env;
    if (!LOCALAPPDATA || !isAbsolute(LOCALAPPDATA)) throw new Error('Windows LOCALAPPDATA is unavailable.');
    const root = (await realpath(globalThis.DATA_ROOT)).toLowerCase();
    const installation = createHash('sha256').update(root).digest('hex');
    const storageDir = join(LOCALAPPDATA, 'SillyTavern', 'SIWC', installation);
    const { ChatGPTError, createChatGPT } = await import('./devkit/packages/local/dist/index.js');
    const credentialEncryption = createWindowsEncryption();
    let dpapiReady = false;
    const probeEncryption = async () => {
        if (dpapiReady) return;
        try {
            const probe = 'SillyTavern DPAPI check';
            const encrypted = await credentialEncryption.encrypt(probe);
            if (await credentialEncryption.decrypt(encrypted) !== probe) throw new Error('DPAPI check failed.');
            dpapiReady = true;
        } catch {
            throw new ChatGPTError('storage_encryption_unavailable', 'Windows secure credential storage is unavailable for this SillyTavern process.');
        }
    };
    const client = createChatGPT({
        appName: 'SillyTavern', appId: 'sillytavern', redirectPort: 0, sendHostId: true,
        storageDir, credentialEncryption,
    });
    cleanup = registerRoutes(router, { client, ChatGPTError, probeEncryption });
}

export async function exit() {
    cleanup?.();
}
