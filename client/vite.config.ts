import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createReadStream, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';

function pdfAssets(): Plugin {
  const require = createRequire(import.meta.url);
  const root = dirname(require.resolve('pdfjs-dist/package.json'));
  const assets = new Map<string, string>();
  for (const directory of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    for (const file of readdirSync(join(root, directory), { withFileTypes: true })) {
      if (file.isFile()) assets.set('pdf-assets/' + directory + '/' + file.name, join(root, directory, file.name));
    }
  }
  return {
    name: 'local-pdf-assets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split('?')[0] ?? '';
        if (!path.startsWith(server.config.base)) return next();
        const source = assets.get(path.slice(server.config.base.length));
        if (!source) return next();
        const extension = extname(source);
        response.setHeader('Content-Type', extension === '.wasm' ? 'application/wasm' : extension === '.js' ? 'text/javascript' : 'application/octet-stream');
        createReadStream(source).pipe(response);
      });
    },
    generateBundle() {
      for (const [fileName, source] of assets) this.emitFile({ type: 'asset', fileName, source: readFileSync(source) });
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfAssets()],
  server: { proxy: { '/api': 'http://localhost:3000' } },
});
