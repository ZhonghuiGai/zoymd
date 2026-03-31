import {
  cargoCommand,
  desktopDir,
  exitIfFailures,
  ok,
  readText,
  runChecked,
  rustDir
} from './shared.mjs';

const failures = [];

const indexHtml = readText('apps/desktop/index.html');
if (!indexHtml.includes('id="app"')) {
  failures.push('frontend entrypoint must provide #app root');
}

const frontendMain = readText('apps/desktop/src/main.ts');
if (!frontendMain.includes('renderApp')) {
  failures.push('frontend main.ts should call renderApp');
}

const rustMain = readText('apps/desktop/src-tauri/src/main.rs');
if (!rustMain.includes('app_lib::run()')) {
  failures.push('Rust entrypoint must call app_lib::run()');
}

const rustLib = readText('apps/desktop/src-tauri/src/lib.rs');
for (const needle of ['tauri::Builder::default()', 'invoke_handler', 'commands::open_document']) {
  if (!rustLib.includes(needle)) {
    failures.push(`Rust app bootstrap missing: ${needle}`);
  }
}

const cargoToml = readText('apps/desktop/src-tauri/Cargo.toml');
for (const needle of ['tauri', 'serde', 'tracing']) {
  if (!cargoToml.includes(needle)) {
    failures.push(`Cargo.toml should include ${needle}`);
  }
}

exitIfFailures(failures);
ok('Bootstrap static smoke checks passed');

runChecked('frontend production build', 'npm', ['run', 'build:web', '--workspace', '@zoymd/desktop'], {
  cwd: desktopDir,
  stdio: 'inherit'
});
ok('Frontend production build passed');

runChecked('cargo check', cargoCommand, ['check'], {
  cwd: rustDir,
  stdio: 'inherit'
});
ok('Rust cargo check passed');

runChecked('cargo test --lib', cargoCommand, ['test', '--lib'], {
  cwd: rustDir,
  stdio: 'inherit'
});
ok('Rust library tests passed');
