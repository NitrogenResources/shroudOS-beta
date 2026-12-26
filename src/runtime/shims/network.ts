// Browser stub for desktop UDP/WebSocket LAN multiplayer (unavailable on static GitHub Pages hosting).

export const DEFAULT_LAN_PORT = 41235;
export const LAN_DISCOVERY_PORT = 41234;

export function getLocalIPv4(): string {
  return '127.0.0.1';
}

export function parseServerAddress(raw: string): { host: string; port: number } {
  const trimmed = String(raw || '').trim();
  const [host = 'localhost', portStr] = trimmed.split(':');
  const port = Number(portStr) || DEFAULT_LAN_PORT;
  return { host, port };
}

export class LanDiscovery {
  servers: unknown[] = [];
  start(): void {}
  stop(): void {}
  refresh(): void {}
  getServers(): unknown[] {
    return [];
  }
  dispose(): void {}
}

export class LanServer {
  port = DEFAULT_LAN_PORT;
  running = false;
  start(): Promise<void> {
    return Promise.reject(new Error('LAN hosting is only available in the desktop version.'));
  }
  stop(): void {}
  close(): void {}
  broadcast(): void {}
  getClients(): unknown[] {
    return [];
  }
}

export class LanClient {
  connected = false;
  connect(): Promise<void> {
    return Promise.reject(new Error('LAN multiplayer is only available in the desktop version.'));
  }
  send(): void {}
  close(): void {}
  disconnect(): void {}
}
