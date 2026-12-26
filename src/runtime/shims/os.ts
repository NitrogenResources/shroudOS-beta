export function availableParallelism(): number {
  return Math.max(1, typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2);
}

export function cpus() {
  const n = availableParallelism();
  return Array.from({ length: n }, () => ({ model: 'Web', speed: 0, times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 } }));
}

export function platform(): string {
  return 'browser';
}

export function arch(): string {
  return 'wasm';
}

export function tmpdir(): string {
  return '/tmp';
}

export function homedir(): string {
  return '/';
}

export function endianness(): 'LE' | 'BE' {
  const buf = new ArrayBuffer(2);
  new Uint8Array(buf)[0] = 1;
  return new Uint16Array(buf)[0] === 1 ? 'LE' : 'BE';
}

export function networkInterfaces() {
  return {};
}

export default {
  availableParallelism,
  cpus,
  platform,
  arch,
  tmpdir,
  homedir,
  endianness,
  networkInterfaces,
};
