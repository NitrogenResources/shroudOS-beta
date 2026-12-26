export function spawn() {
  throw new Error('child_process unavailable in browser build');
}

export function execFileSync() {
  throw new Error('child_process unavailable in browser build');
}

export default { spawn, execFileSync };
