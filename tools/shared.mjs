import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const rootDir = path.resolve(__dirname, '..');
export const desktopDir = resolveFromRoot('apps', 'desktop');
export const rustDir = resolveFromRoot('apps', 'desktop', 'src-tauri');
export const cargoCommand = process.env.HOME
  ? path.join(process.env.HOME, '.cargo', 'bin', 'cargo')
  : 'cargo';

export function resolveFromRoot(...parts) {
  return path.join(rootDir, ...parts);
}

export function readText(relativePath) {
  return fs.readFileSync(resolveFromRoot(relativePath), 'utf8');
}

export function readJson(relativePath) {
  return JSON.parse(readText(relativePath));
}

export function exists(relativePath) {
  return fs.existsSync(resolveFromRoot(relativePath));
}

export function ensureFiles(relativePaths) {
  return relativePaths.filter((item) => !exists(item));
}

export function run(command, args, options = {}) {
  return spawnSync(command, args, {
    cwd: options.cwd ?? rootDir,
    encoding: 'utf8',
    stdio: options.stdio ?? 'pipe'
  });
}

export function runChecked(label, command, args, options = {}) {
  const result = run(command, args, options);
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status ?? 'unknown'}`);
  }
  return result;
}

export function ok(message) {
  console.log(`[ok] ${message}`);
}

export function warn(message) {
  console.log(`[warn] ${message}`);
}

export function fail(message) {
  console.error(`[fail] ${message}`);
}

export function exitIfFailures(failures) {
  if (failures.length > 0) {
    failures.forEach(fail);
    process.exit(1);
  }
}
