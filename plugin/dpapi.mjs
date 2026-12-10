import { spawn } from 'node:child_process';
import { win32 } from 'node:path';

const maxBytes = 16 * 1024 * 1024;
const encryptionContext = Buffer.from('SillyTavern Sign in with ChatGPT v1').toString('base64');
const windowsPowerShell = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

function protect(operation, input) {
    if (process.platform !== 'win32' || input.byteLength > maxBytes) {
        return Promise.reject(new Error('Windows credential storage is unavailable.'));
    }
    // Only the fixed command appears on the process command line. Data travels through pipes.
    const command = `
        $ErrorActionPreference = 'Stop'
        Add-Type -AssemblyName System.Security
        $bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
        $context = [Convert]::FromBase64String('${encryptionContext}')
        $scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
        $result = [Security.Cryptography.ProtectedData]::${operation}($bytes, $context, $scope)
        [Console]::Out.Write([Convert]::ToBase64String($result))
    `;
    return new Promise((resolve, reject) => {
        const failure = () => reject(new Error('Windows credential storage failed.'));
        const child = spawn(windowsPowerShell, [
            '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64'),
        ], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], signal: AbortSignal.timeout(20_000) });
        const chunks = [];
        let length = 0;
        child.stdout.on('data', (chunk) => {
            length += chunk.length;
            if (length > maxBytes * 2) child.kill();
            else chunks.push(chunk);
        });
        child.stdin.on('error', failure);
        child.on('error', failure);
        child.on('close', (code) => {
            if (code !== 0 || length > maxBytes * 2) return failure();
            const data = Buffer.concat(chunks).toString('ascii');
            if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return failure();
            resolve(Buffer.from(data, 'base64'));
        });
        child.stdin.end(input.toString('base64'));
    });
}

export function createWindowsEncryption() {
    return {
        id: 'sillytavern-windows-dpapi-currentuser-v1',
        isAvailable: () => process.platform === 'win32',
        encrypt: (plaintext) => protect('Protect', Buffer.from(plaintext, 'utf8')),
        decrypt: async (ciphertext) => (await protect('Unprotect', Buffer.from(ciphertext))).toString('utf8'),
    };
}
