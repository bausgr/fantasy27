// Runs Express (API + admin, port 3001) and the Nuxt player app (port 3000) side by side, with prefixed output.
// Stops both when either exits or on Ctrl+C. No dependency: plain child processes.
//   node scripts/run-both.mjs dev            tsx watch + nuxt dev
//   node scripts/run-both.mjs dev --no-watch tsx without watch (for runners where watch mode never listens)
//   node scripts/run-both.mjs start          the builds: dist/server.js + .output/server/index.mjs
import { spawn, spawnSync } from 'node:child_process';

// The CLIs' own entry files, run with this Node: no shell (no glob expansion, and the process can be stopped).
const TSX = 'node_modules/tsx/dist/cli.mjs';
const NUXT = 'node_modules/nuxt/bin/nuxt.mjs';

const mode = process.argv[2];
const watch = !process.argv.includes('--no-watch');
// NUXT_PORT moves the player app (the e2e servers use 3100 next to a running npm run dev).
const NUXT_PORT = process.env.NUXT_PORT || '3000';

/** Express keeps PORT (default 3001); Nuxt gets its own port so a PORT in the environment can't move it. */
const nuxtEnv = { ...process.env, PORT: NUXT_PORT, NITRO_PORT: NUXT_PORT, NUXT_PORT };
// A runner that sets PORT=3000 means the site's port, which is Nuxt's: Express then falls back to its default.
const apiEnv = { ...process.env };
if (apiEnv.PORT === NUXT_PORT) delete apiEnv.PORT;
delete nuxtEnv.HOST;
// The builds run as production (Secure cookies, no demo login, Redis check) unless NODE_ENV says otherwise.
if (mode === 'start') {
  nuxtEnv.NODE_ENV ??= 'production';
  apiEnv.NODE_ENV ??= 'production';
}

const commands =
  mode === 'dev'
    ? [
        { name: 'api ', cmd: process.execPath, args: watch ? [TSX, 'watch', '--clear-screen=false', '--ignore', 'web/**', '--ignore', 'app/**', 'src/server.ts'] : [TSX, 'src/server.ts'], env: apiEnv },
        { name: 'nuxt', cmd: process.execPath, args: [NUXT, 'dev', '--port', NUXT_PORT], env: nuxtEnv },
      ]
    : mode === 'start'
      ? [
          { name: 'api ', cmd: process.execPath, args: ['dist/server.js'], env: apiEnv },
          { name: 'nuxt', cmd: process.execPath, args: ['.output/server/index.mjs'], env: nuxtEnv },
        ]
      : null;

if (!commands) {
  console.error('Usage: node scripts/run-both.mjs dev|start [--no-watch]');
  process.exit(1);
}

const children = [];
let stopping = false;

function stopAll(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode !== null || !child.pid) continue;
    // Windows: end the whole tree (tsx and nuxt start workers of their own).
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill();
  }
  setTimeout(() => process.exit(code), 500).unref();
}

for (const { name, cmd, args, env } of commands) {
  const child = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const prefix = (stream, out) => {
    let rest = '';
    stream.on('data', (chunk) => {
      const lines = (rest + chunk.toString()).split(/\r?\n/);
      rest = lines.pop() ?? '';
      for (const line of lines) out.write(`[${name}] ${line}\n`);
    });
    stream.on('end', () => rest && out.write(`[${name}] ${rest}\n`));
  };
  prefix(child.stdout, process.stdout);
  prefix(child.stderr, process.stderr);
  child.on('exit', (code) => {
    if (!stopping) console.error(`[${name}] exited with code ${code}; stopping the other process.`);
    stopAll(code ?? 1);
  });
  children.push(child);
}

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
