import { exitIfFailures, ok, readJson, readText } from './shared.mjs';

const failures = [];
const rootPackage = readJson('package.json');
const desktopPackage = readJson('apps/desktop/package.json');
const tauriConfig = readJson('apps/desktop/src-tauri/tauri.conf.json');

for (const scriptName of ['doctor', 'lint', 'dryrun', 'smoke', 'dev:desktop', 'build:desktop', 'bundle:desktop']) {
  if (!rootPackage.scripts?.[scriptName]) {
    failures.push(`root package.json is missing script: ${scriptName}`);
  }
}

for (const scriptName of ['bundle:linux', 'bundle:macos', 'bundle:windows']) {
  if (!rootPackage.scripts?.[scriptName]) {
    failures.push(`root package.json is missing platform bundle script: ${scriptName}`);
  }
}

for (const scriptName of ['dev:web', 'build:web', 'typecheck', 'bundle', 'bundle:linux', 'bundle:macos', 'bundle:windows']) {
  if (!desktopPackage.scripts?.[scriptName]) {
    failures.push(`apps/desktop/package.json is missing script: ${scriptName}`);
  }
}

if (tauriConfig.productName !== 'zoymd') {
  failures.push('tauri productName must be zoymd');
}

if (!tauriConfig.identifier || !String(tauriConfig.identifier).startsWith('com.zoymd')) {
  failures.push('tauri identifier must be namespaced under com.zoymd');
}

if (!tauriConfig.bundle?.active) {
  failures.push('tauri bundle.active must stay enabled');
}

for (const key of ['category', 'shortDescription', 'longDescription']) {
  if (!tauriConfig.bundle?.[key]) {
    failures.push(`tauri bundle metadata must include ${key}`);
  }
}

const readme = readText('README.md');
for (const keyword of ['依赖少', '省内存', '省电', 'Windows / macOS / Linux', 'bundle:desktop']) {
  if (!readme.includes(keyword)) {
    failures.push(`README.md should document ${keyword}`);
  }
}

exitIfFailures(failures);
ok('Dry run configuration checks passed');
