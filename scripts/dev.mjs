import { spawn } from 'node:child_process';
import path from 'node:path';

// Build the Worker once; Vite serves the live frontend and proxies the room API.
const build = spawn(process.execPath, ['scripts/build.mjs'], { stdio: 'inherit' });
build.on('exit', code => {
  if (code) process.exit(code);
  const serverStdio = [process.stdin.isTTY ? 'inherit' : 'pipe', 'inherit', 'inherit'];
  const children = [
    spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--ip', '127.0.0.1', '--port', '3001', '--local'], { stdio: serverStdio, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: path.resolve('.wrangler/logs'), CLOUDFLARE_CF_FETCH_ENABLED: 'false' } }),
    spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '0.0.0.0', '--port', '3000', '--strictPort'], { stdio: serverStdio }),
  ];
  let stopping = false;
  const stop = (code = 0) => { if (stopping) return; stopping = true; for (const child of children) child.kill(); process.exit(code); };
  for (const child of children) child.on('exit', code => { if (!stopping) { console.error('A development server exited. Restart npm run dev.'); stop(code || 1); } });
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
});
