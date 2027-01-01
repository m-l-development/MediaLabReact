import { localRoutes } from './build/routes.js';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { resolveSupabaseEnv, scanText, serverSecrets, SCAN_EXT, REFS, DEV_SITE } from './build/env-guard.js';
import { readVercel, cspByHost, localCsp } from './build/csp.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

/* ConnectHub: bare to navngitte offentlige verdier legges inn i koden (__CH_BACKEND__). Vite sin automatiske
   eksponering av miljøvariabler låses med et prefiks ingen variabel bruker, så verken VITE_- eller integrasjonsvariabler
   kan lekke. Etter bygging søkes dist/ for hemmelighetsmønstre. Reglene og tester: build/env-guard.js. */
const connecthubEnv = () => {
  let target = 'local', outDir = 'dist', building = false;
  return {
    name: 'connecthub-env',
    config(_, { mode, command }) {
      building = command === 'build';
      const r = resolveSupabaseEnv({ ...loadEnv(mode, ROOT, ''), ...process.env });
      target = r.target;
      r.warnings.forEach(w => console.warn('\x1b[33m' + w + '\x1b[0m'));
      if (r.public) console.log(`ConnectHub-backend: ${r.public.ref} (${r.target})`);
      /* Utviklingsprosjektets ID (for rollebytteren) bare i bygg som ikke er produksjon – produksjonsbygget får null. */
      return { envPrefix: 'CONNECTHUB_NEVER_EXPOSED_', define: { __CH_BACKEND__: JSON.stringify(r.public), __CH_DEV_REF__: JSON.stringify(r.target === 'production' ? null : REFS.preview), __CH_DEV_SITE__: JSON.stringify(DEV_SITE) } };
    },
    configResolved(c) { outDir = c.build.outDir; },
    closeBundle() {
      const dir = path.resolve(ROOT, outDir); if (!building || !fs.existsSync(dir)) return;
      const hits = [], walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p); else if (SCAN_EXT.test(e.name)) scanText(fs.readFileSync(p, 'utf8'), { target, secrets: serverSecrets(process.env) }).forEach(f => hits.push(path.relative(dir, p) + ': ' + f));
      });
      walk(dir);
      if (hits.length) throw new Error('ConnectHub: mulige hemmeligheter i bygget – bygget stoppes:\n' + hits.join('\n'));
      console.log('ConnectHub: sikkerhetssøk i bygget – ingen funn.');
    },
  };
};
const PUBLIC = path.join(ROOT, 'public');
const PAGES = fs.readdirSync(ROOT).filter(f => f.endsWith('.html'));
/* samme CSP lokalt som på Vercel for alle verter utenom produksjonsadressen (build/csp.js; uten upgrade-insecure-requests, som
   krever https), så det som ville blitt blokkert, vises med en gang */
const CSPS = (() => { try { return cspByHost(readVercel(ROOT)); } catch { return null; } })();
const CSP = CSPS ? localCsp(CSPS.other) : '';
const csp = () => {
  const add = s => { s.middlewares.use((req, res, next) => { if (CSP) res.setHeader('Content-Security-Policy', CSP); next(); }); };
  return { name: 'media-lab-csp', configureServer: add, configurePreviewServer: add };
};

/* public/images/mockups/index.json lages fra bildene i mappen ved hvert bygg (også på Vercel);
   filen skrives bare når listen endres, så git ikke får nye tidsstempler for ingenting */
const mockupIndex = () => ({
  name: 'media-lab-mockup-index', apply: 'build',
  buildStart() {
    const dir = path.join(PUBLIC, 'images/mockups'), out = path.join(dir, 'index.json');
    const files = fs.readdirSync(dir)
      .filter(f => /\.(jpe?g|png|webp)$/i.test(f) && /^[\w .()\-æøåÆØÅ]+$/.test(f))
      .filter(f => fs.statSync(path.join(dir, f)).size <= 25 * 1048576)
      .map(f => 'images/mockups/' + f) // adressen på nettsiden (public/ er roten)
      .sort((a, b) => a.localeCompare(b, 'nb'));
    let old = null; try { old = JSON.parse(fs.readFileSync(out, 'utf8')).files; } catch {}
    if (JSON.stringify(old) !== JSON.stringify(files)) fs.writeFileSync(out, JSON.stringify({ generated: new Date().toISOString(), files }, null, 1) + '\n');
    console.log('images/mockups/index.json: ' + files.length + ' bilder');
  },
});

/* versjonsnummer per bygg: bakes inn som __ML_BUILD__ og skrives til dist/version.json (src/shared/ml-update.js sammenligner dem) */
const buildVersion = () => {
  let id = 'dev';
  return {
    name: 'media-lab-version',
    config(_, { command }) {
      if (command === 'build') id = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 10) + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      /* Commit og gren for tilbakemeldinger (teknisk kontekst): fra Vercel, ellers fra git lokalt. */
      const git = a => { try { return execSync('git ' + a, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (e) { return ''; } };
      const commit = (process.env.VERCEL_GIT_COMMIT_SHA || git('rev-parse HEAD')).slice(0, 12) || null;
      const branch = process.env.VERCEL_GIT_COMMIT_REF || git('rev-parse --abbrev-ref HEAD') || null;
      return { define: { __ML_BUILD__: JSON.stringify(id), __ML_COMMIT__: JSON.stringify(commit), __ML_BRANCH__: JSON.stringify(branch) } };
    },
    generateBundle() { if (id !== 'dev') this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ v: id }) + '\n' }); },
  };
};

/* Selvreparasjon: Vercel sender «immutable» også på 404 under /assets/. Får nettleseren en 404 like mens en ny versjon
   publiseres, husker den feilen og siden blir svart. Feiler en fil under /assets/, hentes alle sidens filer på nytt forbi
   cachen og siden lastes én gang til. Flagget i sessionStorage hindrer løkker; mountPage (dc.jsx) fjerner det når siden har startet. */
const HEAL = `(function(){var K='medialab.heal',d=false;function heal(){if(d)return;d=true;try{if(sessionStorage.getItem(K))return;sessionStorage.setItem(K,'1')}catch(e){return}
var u=[].map.call(document.querySelectorAll('script[type=module][src],link[rel=modulepreload][href],link[rel=stylesheet][href*="/assets/"]'),function(e){return e.src||e.href});
Promise.all(u.map(function(x){return fetch(x,{cache:'reload',credentials:'same-origin'}).catch(function(){})})).then(function(){location.reload()})}
addEventListener('error',function(e){var t=e.target;if(t&&t!==window&&(t.tagName==='SCRIPT'||t.tagName==='LINK')&&/\\/assets\\//.test(t.src||t.href||''))heal()},true);
addEventListener('vite:preloadError',function(e){e.preventDefault();heal()})})();`;
const selfHeal = () => ({ name: 'media-lab-self-heal', apply: 'build', transformIndexHtml: () => [{ tag: 'script', children: HEAL, injectTo: 'head-prepend' }] });

/* ConnectHub-API-et lokalt (vite dev/preview), med samme kode som på Vercel (server/handlers/ch.js).
   Den hemmelige nøkkelen leses BARE fra skallets miljø (CONNECTHUB_SUPABASE_SECRET_KEY), aldri fra .env-filer.
   CH_TEST_MAILBOX (bare lokalt, for tester): e-poster (invitasjoner, «Glemt passord», testutsending) skrives til denne
   filen i stedet for å sendes. */
/* Korte nettadresser lokalt (samme som vercel.json, se build/routes.js). */
const cleanRoutes = () => {
  const add = s => { s.middlewares.use(localRoutes); };
  return { name: 'connecthub-routes', configureServer: add, configurePreviewServer: add };
};
const chApiLocal = () => {
  const add = s => { s.middlewares.use(async (req, res, next) => {
    if (!req.url.startsWith('/api/ch')) return next();
    try {
      const { handle } = await import('./server/handlers/ch.js');
      const fileEnv = loadEnv('development', ROOT, 'CONNECTHUB_'); delete fileEnv.CONNECTHUB_SUPABASE_SECRET_KEY;
      const env = { ...fileEnv, ...process.env }; delete env.VERCEL_ENV;
      const chunks = []; for await (const c of req) chunks.push(c);
      const request = new Request('http://' + req.headers.host + req.url, { method: req.method, headers: req.headers, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined });
      /* Testpostkasse: e-poster fra ConnectHubs eget e-postsystem (samme maler, lenker og logo) skrives til fila i stedet for å sendes. */
      const deps = process.env.CH_TEST_MAILBOX ? { mailer: { sender: 'testpostkasse', send: async m => { fs.appendFileSync(process.env.CH_TEST_MAILBOX, JSON.stringify({ to: m.to, subject: m.subject, text: m.text, html: m.html, attachments: (m.attachments || []).map(x => ({ cid: x.cid, type: x.contentType, bytes: x.content.length })) }) + '\n'); } } } : {};
      const r = await handle(request, env, deps);
      res.statusCode = r.status; r.headers.forEach((v, k) => res.setHeader(k, v)); res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) { res.statusCode = 500; res.end('{"ok":false,"error":"local_api"}'); }
  }); };
  return { name: 'connecthub-api-local', configureServer: add, configurePreviewServer: add };
};

/* P8: tredjeparts skript og fonter fra egen vert (build/vendor.js), kontrollert mot build/vendor-lock.json. Ved bygging
   skrives de til dist/; i dev serveres de fra minnet. I tillegg: alle inline-skript i dist må stå med hash i CSP-en
   (script-src uten 'unsafe-inline'), ellers stoppes bygget. */
const vendorAssets = () => {
  const cache = path.join(ROOT, 'node_modules', '.ch-vendor'); let mem = null;
  const load = async () => {
    if (mem) return mem;
    const V = await import('./build/vendor.js');
    const files = V.build(cache), bad = V.verify(files, JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'vendor-lock.json'), 'utf8')));
    if (bad.length) throw new Error('ConnectHub: tredjepartsfiler stemmer ikke med build/vendor-lock.json:\n  ' + bad.join('\n  '));
    return (mem = files);
  };
  const TYPES = { js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', css: 'text/css', woff2: 'font/woff2', gz: 'application/gzip', txt: 'text/plain', md: 'text/plain' };
  const serve = s => { s.middlewares.use(async (req, res, next) => {
    const m = /^\/((?:vendor|fonts)\/[^?#]+)/.exec(req.url || ''); if (!m) return next();
    try { const f = (await load())[decodeURIComponent(m[1])]; if (!f) return next(); res.setHeader('content-type', TYPES[m[1].split('.').pop()] || 'application/octet-stream'); res.end(f); } catch (e) { next(e); }
  }); };
  return {
    name: 'connecthub-vendor', configureServer: serve, configurePreviewServer: serve,
    async closeBundle() {
      if (!fs.existsSync(path.join(ROOT, 'dist'))) return;
      const V = await import('./build/vendor.js'); V.writeOut(await load(), path.join(ROOT, 'dist'));
      const csps = CSPS ? [CSPS.production, CSPS.other] : [''], missing = [];
      for (const f of fs.readdirSync(path.join(ROOT, 'dist')).filter(f => f.endsWith('.html'))) {
        const h = fs.readFileSync(path.join(ROOT, 'dist', f), 'utf8');
        for (const m of h.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
          const k = "'sha256-" + crypto.createHash('sha256').update(m[1]).digest('base64') + "'";
          if (!csps.every(c => c.includes(k))) missing.push(f + ': ' + k);
        }
      }
      if (missing.length) throw new Error('ConnectHub: inline-skript mangler i CSP (vercel.json script-src):\n  ' + missing.join('\n  '));
      console.log('ConnectHub: tredjepartsfiler kontrollert og kopiert; alle inline-skript står i CSP.');
    },
  };
};

export default defineConfig({
  plugins: [react(), csp(), mockupIndex(), buildVersion(), selfHeal(), connecthubEnv(), chApiLocal(), cleanRoutes(), vendorAssets()],
  appType: 'mpa',
  publicDir: 'public',
  // hovedsiden (src/pages/login) deler glasset og ikonene med den nye appen; de skal bruke denne mappens React
  resolve: { alias: { '@ml': path.join(ROOT, 'src/legacy') }, dedupe: ['react', 'react-dom'] },
  server: { port: 5173, fs: { allow: [path.join(ROOT, '..')] } },
  preview: { port: 4174 },
  build: {
    outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1500,
    rollupOptions: { input: Object.fromEntries(PAGES.map(f => [f.replace(/(\.dc)?\.html$/, ''), path.join(ROOT, f)])) },
  },
});
