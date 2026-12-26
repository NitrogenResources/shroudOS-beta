export const sep = '/';
export const delimiter = ':';

export function normalize(raw: string): string {
  if (!raw) return '.';
  const isAbs = raw.startsWith('/');
  const trailingSlash = raw.length > 1 && raw.endsWith('/');
  const parts = raw.replace(/\\/g, '/').split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop();
      else if (!isAbs) out.push('..');
    } else {
      out.push(part);
    }
  }
  let res = out.join('/');
  if (!res && !isAbs) res = '.';
  if (res && trailingSlash) res += '/';
  return isAbs ? `/${res}` : res;
}

export function isAbsolute(p: string): boolean {
  return typeof p === 'string' && p.startsWith('/');
}

export function join(...segments: string[]): string {
  const valid = segments.filter((s) => typeof s === 'string' && s.length > 0);
  if (valid.length === 0) return '.';
  return normalize(valid.join('/'));
}

export function resolve(...segments: string[]): string {
  let resolved = '';
  let resolvedAbs = false;
  for (let i = segments.length - 1; i >= 0 && !resolvedAbs; i--) {
    const seg = segments[i];
    if (!seg) continue;
    resolved = resolved ? `${seg}/${resolved}` : seg;
    resolvedAbs = seg.startsWith('/');
  }
  if (!resolvedAbs) {
    resolved = `/${resolved}`;
  }
  const n = normalize(resolved);
  return n.length > 1 && n.endsWith('/') ? n.slice(0, -1) : n;
}

export function dirname(p: string): string {
  if (!p) return '.';
  const norm = p.replace(/\\/g, '/');
  const trimmed = norm.length > 1 && norm.endsWith('/') ? norm.slice(0, -1) : norm;
  const idx = trimmed.lastIndexOf('/');
  if (idx === -1) return '.';
  if (idx === 0) return '/';
  return trimmed.slice(0, idx);
}

export function basename(p: string, ext?: string): string {
  if (!p) return '';
  const norm = p.replace(/\\/g, '/');
  const trimmed = norm.length > 1 && norm.endsWith('/') ? norm.slice(0, -1) : norm;
  const idx = trimmed.lastIndexOf('/');
  let base = idx === -1 ? trimmed : trimmed.slice(idx + 1);
  if (ext && base.endsWith(ext)) {
    base = base.slice(0, base.length - ext.length);
  }
  return base;
}

export function extname(p: string): string {
  const base = basename(p);
  const idx = base.lastIndexOf('.');
  if (idx <= 0) return '';
  return base.slice(idx);
}

export function relative(from: string, to: string): string {
  const fromParts = resolve(from).split('/').filter(Boolean);
  const toParts = resolve(to).split('/').filter(Boolean);
  let i = 0;
  while (i < fromParts.length && i < toParts.length && fromParts[i] === toParts[i]) i++;
  const up = new Array(fromParts.length - i).fill('..');
  return [...up, ...toParts.slice(i)].join('/');
}

export const posix = {
  sep,
  delimiter,
  normalize,
  isAbsolute,
  join,
  resolve,
  dirname,
  basename,
  extname,
  relative,
};

export default {
  sep,
  delimiter,
  normalize,
  isAbsolute,
  join,
  resolve,
  dirname,
  basename,
  extname,
  relative,
  posix,
};
