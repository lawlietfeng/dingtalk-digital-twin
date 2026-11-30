import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const profile = process.argv[2];
if (profile !== 'debug' && profile !== 'release') {
  throw new Error('构建类型必须是 debug 或 release');
}

const root = fileURLToPath(new URL('../', import.meta.url));
const options = { cwd: root };
const explicitTarget = process.argv[3];
const target = explicitTarget ?? execFileSync('rustc', ['--print', 'host-tuple'], { ...options, encoding: 'utf8' }).trim();
const targetDir = join(root, 'target');
const cargoArgs = ['build', '--locked', '-p', 'twin-service', '--target-dir', targetDir];
if (profile === 'release') cargoArgs.push('--release');
if (explicitTarget) cargoArgs.push('--target', explicitTarget);
execFileSync('cargo', cargoArgs, { ...options, stdio: 'inherit' });

const extension = target.includes('-windows-') ? '.exe' : '';
const binaryDir = join(root, 'client', 'src-tauri', 'binaries');
const destination = join(binaryDir, `twin-service-${target}${extension}`);
mkdirSync(binaryDir, { recursive: true });
const sourceDir = explicitTarget ? join(targetDir, explicitTarget) : targetDir;
copyFileSync(join(sourceDir, profile, `twin-service${extension}`), destination);
if (process.platform !== 'win32') chmodSync(destination, 0o755);
