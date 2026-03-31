import { ok, warn, fail, run } from './shared.mjs';

const cargoCommand = process.env.HOME ? `${process.env.HOME}/.cargo/bin/cargo` : 'cargo';
const rustcCommand = process.env.HOME ? `${process.env.HOME}/.cargo/bin/rustc` : 'rustc';
const rustupCommand = process.env.HOME ? `${process.env.HOME}/.cargo/bin/rustup` : 'rustup';
const checks = [
  ['node', ['-v'], true, 'node'],
  ['npm', ['-v'], true, 'npm'],
  [cargoCommand, ['-V'], true, 'cargo'],
  [rustcCommand, ['-V'], true, 'rustc'],
  [rustupCommand, ['-V'], false, 'rustup'],
  ['npm', ['exec', '--workspace', '@zoymd/desktop', 'tauri', '--', '--version'], true, 'tauri cli']
];

let failed = false;

for (const [command, args, required, label] of checks) {
  const result = run(command, args);
  if (result.status === 0) {
    ok(`${label} available: ${result.stdout.trim() || result.stderr.trim()}`);
    continue;
  }

  if (required) {
    fail(`${label} is required but not available`);
    failed = true;
  } else {
    warn(`${label} is not available yet`);
  }
}

const platform = process.platform;
ok(`host platform detected: ${platform}`);

if (platform === 'linux') {
  const webkit = run('pkg-config', ['--modversion', 'webkit2gtk-4.1']);
  if (webkit.status === 0) {
    ok(`webkit2gtk available: ${webkit.stdout.trim()}`);
  } else {
    warn('webkit2gtk-4.1 not detected; Linux desktop bundle builds may fail');
  }

  ok('native installer build command on this host: npm run bundle:linux');
} else if (platform === 'darwin') {
  ok('native installer build command on this host: npm run bundle:macos');
} else if (platform === 'win32') {
  ok('native installer build command on this host: npm run bundle:windows');
} else {
  warn('unsupported host platform for native installer bundling');
}

warn('cross-platform installers should be built on native hosts or CI runners for each target OS');

if (failed) {
  process.exit(1);
}
