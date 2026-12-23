/** Started by the clean-up tests: opens a session, keeps it busy, and says so. */
import path from 'node:path';
import { loadConfig } from '../../src/config.ts';
import { Session } from '../../src/session.ts';

const [configPath, how] = process.argv.slice(2);
const config = loadConfig(configPath!);
const session = await Session.open(config, { workDir: path.join(config.dir, 'work'), evidenceDir: path.join(config.dir, 'evidence') });
let count = 0;
const work = (async () => {
  for (;;) {
    await session.check({ type: 'combination', combo: { frontend: 'old', backend: 'old', stage: 0 } });
    if (++count !== 1) continue;
    console.log('BUSY');
    if (how === 'throw') setTimeout(() => { throw new Error('bug in the tool'); }, 1500);
  }
})();
work.catch(() => {}); // the stop signal interrupts the loop
