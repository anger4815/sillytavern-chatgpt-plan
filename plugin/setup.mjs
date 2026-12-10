import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const repository = 'https://github.com/openai/sign-in-with-chatgpt-devkit.git';
const revision = '0a36fefeb913055c8c7a1a29b63d82b96b2e841a';
const root = fileURLToPath(new URL('./', import.meta.url));
const run = (program, args) => execFileSync(program, args, { cwd: root, stdio: 'inherit', windowsHide: true });

if (!existsSync(new URL('./devkit/.git', import.meta.url))) {
    run('git', ['init', 'devkit']);
}
run('git', ['-C', 'devkit', 'fetch', '--depth=1', repository, revision]);
run('git', ['-C', 'devkit', 'checkout', '--detach', revision]);
const status = execFileSync('git', ['-C', 'devkit', 'status', '--porcelain', '--untracked-files=no'], { cwd: root, encoding: 'utf8' });
if (status.trim()) throw new Error('Restore the official, unmodified DevKit checkout before building.');

run(process.execPath, ['./node_modules/typescript/bin/tsc', '-p', 'devkit/packages/local/tsconfig.json']);
run(process.execPath, ['devkit/scripts/copy-package-notices.mjs', 'devkit/packages/local/dist']);
