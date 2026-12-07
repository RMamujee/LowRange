import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import policy from './electron/policy.cjs';

// Lists the .glb files under public/models (see docs/MODELING_SPEC.md) as the virtual module
// 'virtual:lowrange-models', so the game loads only models that exist. Re-read on every
// page load in dev; adding a model needs a browser refresh.
function modelList() {
  const id = 'virtual:lowrange-models', rid = '\0' + id;
  const root = path.resolve('public/models');
  const walk = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : /\.glb$/i.test(e.name) ? [path.join(dir, e.name)] : [])) : []);
  return {
    name: 'lowrange-models',
    resolveId: (s) => (s === id ? rid : null),
    load(s) {
      if (s !== rid) return null;
      const files = walk(root).map((f) => path.relative(root, f).split(path.sep).join('/'));
      return `export default ${JSON.stringify(files)};`;
    },
    handleHotUpdate({ file, server }) {
      if (file.startsWith(root)) { const m = server.moduleGraph.getModuleById(rid); if (m) server.moduleGraph.invalidateModule(m); }
    },
  };
}

// The web build's Content Security Policy: the desktop shell's own (electron/policy.cjs, relays from
// electron/relays.json) as a <meta> tag in dist/index.html. Build only: the dev server is left as it was.
function webCsp() {
  return { name: 'lowrange-csp', apply: 'build', transformIndexHtml: { order: 'post', handler: (html) => policy.withCspMeta(html) } };
}

// Licence notices for the libraries bundled into the game (MIT / Apache-2.0 ask for them to travel with
// copies): written to dist/licenses/, so the web build serves them and the desktop app carries them.
export const BUNDLED_LICENSES = ['three', '@dimforge/rapier3d-compat', 'trystero', '@trystero-p2p/core', '@trystero-p2p/nostr', '@noble/secp256k1'];
// node_modules/<name>/LICENSE from here or a parent folder (a git worktree resolves packages from its parent checkout)
export function findLicense(name, from = path.resolve('.')) {
  for (let d = from; ; d = path.dirname(d)) {
    const f = path.join(d, 'node_modules', name, 'LICENSE');
    if (fs.existsSync(f)) return f;
    if (path.dirname(d) === d) return null;
  }
}
function licenses() {
  return {
    name: 'lowrange-licenses',
    apply: 'build',
    generateBundle() {
      for (const name of BUNDLED_LICENSES) {
        const f = findLicense(name);
        if (!f) this.error(`no LICENSE file for bundled package ${name}`);
        this.emitFile({ type: 'asset', fileName: `licenses/${name.replace(/^@/, '').replace('/', '-')}.LICENSE.txt`, source: fs.readFileSync(f, 'utf8') });
      }
    },
  };
}

export default defineConfig({
  // relative asset URLs so the same dist/ works on the web and inside the desktop app (app://)
  base: './',
  plugins: [modelList(), webCsp(), licenses()],
  build: { target: 'esnext', chunkSizeWarningLimit: 4000 },
  // entries: scan only the real page, not index.html copies in agent worktrees under .claude/
  optimizeDeps: { entries: ['index.html'], esbuildOptions: { target: 'esnext' } },
  server: { port: 5199, watch: { ignored: ['**/.claude/**'] } },
});
