import { build as viteBuild } from 'vite';
import { build as esbuild } from 'esbuild';
import { readdir, readFile, mkdir, cp } from 'node:fs/promises';
import path from 'node:path';

await viteBuild();
const assets = {};
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };
async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) await collect(file);
    else assets['/' + path.relative('dist/client', file).replaceAll(path.sep, '/')] = { content: await readFile(file, 'utf8'), type: mime[path.extname(file)] || 'text/plain; charset=utf-8' };
  }
}
await collect('dist/client');
await mkdir('dist/server', { recursive: true });
await esbuild({
  entryPoints: ['server/worker.ts'], outfile: 'dist/server/index.js', bundle: true, format: 'esm', platform: 'browser', target: 'es2022',
  plugins: [{ name: 'embedded-assets', setup(build) {
    build.onResolve({ filter: /^virtual:assets$/ }, () => ({ path: 'assets', namespace: 'inline' }));
    build.onLoad({ filter: /.*/, namespace: 'inline' }, () => ({ contents: `export const assets = ${JSON.stringify(assets)};`, loader: 'js' }));
  } }],
});
// Sites uses Drizzle's journal to discover and order hosted D1 migrations.
const journal = JSON.parse(await readFile('migrations/meta/_journal.json', 'utf8'));
for (const migration of journal.entries) await readFile(`migrations/${migration.tag}.sql`, 'utf8');
await cp('migrations', 'dist/server/drizzle', { recursive: true });
try { await cp('.openai', 'dist/.openai', { recursive: true }); } catch (error) { if (error.code !== 'ENOENT') throw error; }
console.log('Built self-contained Worker and frontend assets.');
