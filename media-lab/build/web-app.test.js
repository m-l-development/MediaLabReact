import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { OUT, WEB, plan } from './web-app.js';

const ROOT = path.join(import.meta.dirname, '..');
const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

test('publiseringsbygget tar med den nye appen: web/ bygges til dist/app etter den gamle appen', () => {
  assert.equal(pkg.scripts.build, 'vite build && node build/web-app.js --run');
  assert.equal(path.basename(WEB), 'web');
  assert.equal(path.relative(ROOT, OUT).split(path.sep).join('/'), 'dist/app');
  const p = plan({ VERCEL_ENV: 'preview', ML_TEST_NO_BACKEND: '1' });
  assert.ok(!p.error, p.error);
  const build = p.steps.at(-1);
  assert.deepEqual(build.args, ['vite', 'build', '--outDir', OUT, '--emptyOutDir']);
  // miljøet går videre (samme byggesperrer), men aldri unntaket «uten backend»
  assert.equal(p.env.VERCEL_ENV, 'preview');
  assert.equal(p.env.ML_TEST_NO_BACKEND, '');
});

test('vercel.json: /app får riktig hurtigbuffer og manifesttype', () => {
  const h = (src) => vercel.headers.find((x) => x.source === src)?.headers ?? [];
  assert.deepEqual(h('/app/assets/(.*)'), [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }]);
  assert.ok(h('/app/manifest.webmanifest').some((x) => x.key === 'Content-Type' && x.value === 'application/manifest+json'));
});

test('vercel.json: sidene i /app og innloggingen lagres aldri i nettleseren, så en gjenåpnet installert app får ny versjon', () => {
  // Nettleseren viser lagret HTML uten å spørre ved gjenåpnet vindu og tilbake, også med max-age=0 – bare no-store hindrer det.
  const cache = (p) => vercel.headers.filter((r) => new RegExp('^' + r.source + '$').test(p)).flatMap((r) => r.headers).filter((h) => h.key === 'Cache-Control').at(-1)?.value;
  for (const p of ['/app', '/app/', '/app/photo-design', '/app/medier/', '/login']) assert.equal(cache(p), 'no-store', p);
  assert.match(cache('/app/assets/index-abc.js'), /immutable/);
  assert.match(cache('/app/manifest.webmanifest'), /no-cache/);
  assert.match(cache('/app/version.json'), /no-cache/);
});
