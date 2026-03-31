import {
  cargoCommand,
  desktopDir,
  ensureFiles,
  exitIfFailures,
  ok,
  readJson,
  readText,
  rootDir,
  run,
  runChecked,
  rustDir
} from './shared.mjs';

const failures = [];
const requiredFiles = [
  'README.md',
  'WORK_LOG.md',
  'package.json',
  'apps/desktop/package.json',
  'apps/desktop/tsconfig.json',
  'apps/desktop/vite.config.ts',
  'apps/desktop/index.html',
  'apps/desktop/src/main.ts',
  'apps/desktop/src/app.ts',
  'apps/desktop/src/style.css',
  'apps/desktop/src/markdown.ts',
  'apps/desktop/src-tauri/Cargo.toml',
  'apps/desktop/src-tauri/tauri.conf.json',
  'apps/desktop/src-tauri/icons/icon.png',
  'apps/desktop/src-tauri/src/main.rs',
  'apps/desktop/src-tauri/src/lib.rs'
];

for (const missing of ensureFiles(requiredFiles)) {
  failures.push(`missing required file: ${missing}`);
}

readJson('package.json');
readJson('apps/desktop/package.json');
readJson('apps/desktop/src-tauri/tauri.conf.json');
ok('JSON configuration files parse successfully');

const markdownList = run('rg', ['--files', '.', '-g', '*.md', '-g', '!node_modules/**'], { cwd: rootDir });
if (markdownList.status !== 0) {
  failures.push('failed to enumerate markdown files');
} else {
  const markdownFiles = markdownList.stdout
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => item.replace(`${rootDir}/`, ''));

  if (markdownFiles.length > 3) {
    failures.push(`markdown docs should stay at 3 or fewer files, found ${markdownFiles.length}`);
  }
}

const readme = readText('README.md');
for (const keyword of ['极简', '安全稳定', 'Tauri 2', 'Rust', 'Vite + TypeScript', 'Windows / macOS / Linux']) {
  if (!readme.includes(keyword)) {
    failures.push(`README.md must mention ${keyword}`);
  }
}

const workLog = readText('WORK_LOG.md');
if (!workLog.includes('2026-03-29') || !workLog.includes('2026-03-30')) {
  failures.push('WORK_LOG.md should keep the current dated entries');
}

exitIfFailures(failures);
ok('Repository structure checks passed');

runChecked('frontend typecheck', 'npm', ['run', 'typecheck', '--workspace', '@zoymd/desktop'], {
  cwd: desktopDir,
  stdio: 'inherit'
});
ok('Frontend typecheck passed');

runChecked('cargo fmt --check', cargoCommand, ['fmt', '--check'], {
  cwd: rustDir,
  stdio: 'inherit'
});
ok('Rust formatting check passed');

runChecked('cargo clippy', cargoCommand, ['clippy', '--all-targets', '--', '-D', 'warnings'], {
  cwd: rustDir,
  stdio: 'inherit'
});
ok('Rust clippy check passed');
