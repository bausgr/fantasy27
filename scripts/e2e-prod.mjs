// npm run test:e2e:prod: the e2e specs against the built servers in production mode (E2E_MODE=prod), without a
// shell-specific way to set the variable. Same arguments as playwright test.
import { spawnSync } from 'node:child_process';

const cli = 'node_modules/@playwright/test/cli.js';
const r = spawnSync(process.execPath, [cli, 'test', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, E2E_MODE: 'prod' } });
process.exitCode = r.status ?? 1;
