// In both Vite dev and production single-chunk bundles (including GitHub Pages subpaths),
// DIRT/scripts/*.js calls path.dirname(fileURLToPath(import.meta.url)) and then
// path.resolve(__dirname, '../assets|data|recipes|texts|saves|logs').
// Returning '/scripts/module.js' guarantees every module resolves against the VFS root.

export function fileURLToPath(input: string | URL): string {
  const raw = typeof input === 'string' ? input : input?.href || '';
  if (raw.includes('/DIRT/scripts/')) {
    const idx = raw.indexOf('/DIRT/scripts/');
    return raw.slice(idx + '/DIRT'.length);
  }
  if (raw.includes('/DIRT/index.js')) {
    return '/index.js';
  }
  return '/scripts/module.js';
}

export function pathToFileURL(p: string): URL {
  const clean = p.startsWith('/') ? p : `/${p}`;
  return new URL(`file://${clean}`);
}

export default { fileURLToPath, pathToFileURL };
