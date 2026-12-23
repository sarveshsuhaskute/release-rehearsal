/** One-time preparation after "npm install". Safe to run again at any time. */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { chromium } from 'playwright';
import { ToolError, prepareCluster } from '@rehearsal/core';
import { build } from 'vite';

const root = path.resolve(import.meta.dirname, '..');
process.chdir(root);

function run(what: string, args: string[]) {
  console.log(`- ${what}`);
  const { status } = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (status !== 0) {
    console.error(`Setup stopped: ${what} failed.`);
    process.exit(2);
  }
}

run('Installing the test browser (Chromium)', [path.join(path.dirname(new URL(import.meta.resolve('playwright')).pathname.replaceAll('%20', ' ')), 'cli.js'), 'install', 'chromium', '--only-shell']);
await (await chromium.launch()).close();

console.log('- Preparing PostgreSQL');
try {
  const { programs } = await prepareCluster(path.join(root, '.rehearsal'));
  console.log(`  using PostgreSQL ${programs.version} (${programs.source === 'local' ? 'installed on this machine' : 'from the embedded-postgres package'})`);
} catch (e) {
  console.error(e instanceof ToolError ? [e.message, ...e.details].join('\n') : e);
  process.exit(2);
}

console.log('- Building the dashboard');
await build({ configFile: path.join(root, 'packages/dashboard/vite.config.ts'), logLevel: 'error' });
run('Building the demo releases', ['demo/build-demo.ts']);
console.log('\nReady. Try: npm run demo');
