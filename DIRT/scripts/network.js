import http from 'node:http'
import net from 'node:net'
import crypto from 'node:crypto'
import dgram from 'node:dgram'
import os from 'node:os'

export const DEFAULT_LAN_PORT = 41235
export const LAN_DISCOVERY_PORT = 41234
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

export function getLocalIPv4() {
  const nets = os.networkInterfaces()
  const candidates = []
  for (const name of Object.keys(nets)) {
    for (const info of nets[name] || []) {
      if (info && info.family === 'IPv4' && !info.internal) {
        candidates.push(info.address)
      }
    }
  }
  const priv = candidates.find((ip) =>
    ip.startsWith('192.168.') || ip.startsWith('10.') || /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)
  )
  return priv || candidates[0] || '127.0.0.1'
}

export function parseServerAddress(rawInput) {
  let s = String(rawInput || '').trim()
  if (!s) return null
  s = s.replace(/^ws:\/\//i, '').replace(/\/.*$/, '').trim()
  let host = s
  let port = DEFAULT_LAN_PORT
  const colonIdx = s.lastIndexOf(':')
  if (colonIdx > 0 && s.indexOf(']') === -1) {
    host = s.slice(0, colonIdx).trim()
    const parsedPort = Number.parseInt(s.slice(colonIdx + 1), 10)
    if (Number.isFinite(parsedPort) && parsedPort >= 1 && parsedPort <= 65535) {
      port = parsedPort
    } else {
      return null
    }
  }
  if (!host) return null
  return { host, port }
}

function encodeWsFrame(opcode, payloadBuf, masked = false) {
  const len = payloadBuf.length
  let headerLen = 2
  if (len >= 126 && len < 65536) headerLen += 2
  else if (len >= 65536) headerLen += 8
  if (masked) headerLen += 4

  const frame = Buffer.allocUnsafe(headerLen + len)
  frame[0] = 0x80 | (opcode & 0x0f)
  let offset = 2
  if (len < 126) {
    frame[1] = (masked ? 0x80 : 0) | len
  } else if (len < 65536) {
    frame[1] = (masked ? 0x80 : 0) | 126
    frame.writeUInt16BE(len, 2)
    offset = 4
  } else {
    frame[1] = (masked ? 0x80 : 0) | 127
    frame.writeUInt32BE(Math.floor(len / 0x100000000), 2)
    frame.writeUInt32BE(len >>> 0, 6)
    offset = 10
  }

  if (masked) {
    const maskKey = crypto.randomBytes(4)
    maskKey.copy(frame, offset)
    offset += 4
    for (let i = 0; i < len; i++) {
      frame[offset + i] = payloadBuf[i] ^ maskKey[i & 3]
    }
  } else {
    payloadBuf.copy(frame, offset)
  }
  return frame
}

function attachWsStream(socket, { clientMasked = false, onMessage, onClose }) {
  let buf = Buffer.alloc(0)
  let fragChunks = []
  let fragOpcode = 0
  let closed = false

  const cleanup = (reason = 'closed') => {
    if (closed) return
    closed = true
    buf = Buffer.alloc(0)
    fragChunks = []
    try { socket.destroy() } catch { /* ignore */ }
    onClose?.(reason)
  }

  socket.on('data', (chunk) => {
    buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk])
    while (buf.length >= 2) {
      const b0 = buf[0]
      const b1 = buf[1]
      const fin = (b0 & 0x80) !== 0
      const opcode = b0 & 0x0f
      const isMasked = (b1 & 0x80) !== 0
      let payloadLen = b1 & 0x7f
      let offset = 2

      if (payloadLen === 126) {
        if (buf.length < 4) return
        payloadLen = buf.readUInt16BE(2)
        offset = 4
      } else if (payloadLen === 127) {
        if (buf.length < 10) return
        const hi = buf.readUInt32BE(2)
        const lo = buf.readUInt32BE(6)
        payloadLen = hi * 0x100000000 + lo
        offset = 10
      }

      if (payloadLen > 16 * 1024 * 1024) {
        cleanup('frame_too_large')
        return
      }
      const totalNeed = offset + (isMasked ? 4 : 0) + payloadLen
      if (buf.length < totalNeed) return

      let payload = Buffer.allocUnsafe(payloadLen)
      if (isMasked) {
        const maskOffset = offset
        offset += 4
        for (let i = 0; i < payloadLen; i++) {
          payload[i] = buf[offset + i] ^ buf[maskOffset + (i & 3)]
        }
      } else {
        buf.copy(payload, 0, offset, offset + payloadLen)
      }
      buf = buf.subarray(totalNeed)
      if (buf.length === 0) {
        buf = Buffer.alloc(0)
      } else if (buf.buffer.byteLength > 65536 && buf.length < 4096) {
        buf = Buffer.from(buf)
      }

      if (opcode === 0x8) {
        try { socket.write(encodeWsFrame(0x8, Buffer.alloc(0), clientMasked)) } catch { /* ignore */ }
        cleanup('remote_close')
        return
      }
      if (opcode === 0x9) {
        try { socket.write(encodeWsFrame(0xA, payload, clientMasked)) } catch { /* ignore */ }
        continue
      }
      if (opcode === 0xA) {
        continue
      }

      if (opcode === 0x1 || opcode === 0x2) {
        fragOpcode = opcode
        fragChunks = [payload]
      } else if (opcode === 0x0) {
        fragChunks.push(payload)
      }

      if (fin && fragChunks.length > 0) {
        const full = fragChunks.length === 1 ? fragChunks[0] : Buffer.concat(fragChunks)
        fragChunks = []
        if (fragOpcode === 0x1) {
          try {
            const parsed = JSON.parse(full.toString('utf8'))
            onMessage?.(parsed)
          } catch {
            // Ignore malformed JSON frames
          }
        }
      }
    }
  })

  socket.on('close', () => cleanup('socket_close'))
  socket.on('error', () => cleanup('socket_error'))

  return {
    sendJson(obj) {
      if (closed || socket.destroyed) return false
      try {
        const payload = Buffer.from(JSON.stringify(obj), 'utf8')
        socket.write(encodeWsFrame(0x1, payload, clientMasked))
        return true
      } catch {
        return false
      }
    },
    close() {
      if (closed) return
      try { socket.write(encodeWsFrame(0x8, Buffer.alloc(0), clientMasked)) } catch { /* ignore */ }
      cleanup('local_close')
    },
  }
}

export class LanServer {
  constructor(callbacks = {}) {
    this.callbacks = callbacks
    this.httpServer = null
    this.udpSocket = null
    this.beaconTimer = null
    this.clients = new Map() // id -> client record
    this.nextClientNum = 1
    this.port = DEFAULT_LAN_PORT
    this.ip = getLocalIPv4()
    this.running = false
    this.hostName = 'Explorer'
    this.worldName = 'Backrooms World'
    this.maxPlayers = 8
  }

  async start({ port = DEFAULT_LAN_PORT, hostName = 'Explorer', worldName = 'Backrooms World', maxPlayers = 8 } = {}) {
    if (this.running) return { ok: true, ip: this.ip, port: this.port }
    this.hostName = String(hostName || 'Explorer').slice(0, 16)
    this.worldName = String(worldName || 'Backrooms World').slice(0, 32)
    this.maxPlayers = maxPlayers
    this.ip = getLocalIPv4()

    const tryBindPort = (candidatePort) =>
      new Promise((resolve, reject) => {
        const srv = http.createServer((_req, res) => {
          res.writeHead(200, { 'Content-Type': 'text/plain' })
          res.end('Voxel Backrooms LAN Host')
        })
        srv.on('error', (err) => reject(err))
        srv.on('upgrade', (req, socket) => this.handleUpgrade(req, socket))
        srv.listen(candidatePort, '0.0.0.0', () => resolve(srv))
      })

    let boundSrv = null
    let chosenPort = port
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        boundSrv = await tryBindPort(port + attempt)
        chosenPort = port + attempt
        break
      } catch {
        // Try next port
      }
    }

    if (!boundSrv) {
      return { ok: false, error: 'bind_failed' }
    }

    this.httpServer = boundSrv
    this.port = chosenPort
    this.running = true
    this.startBeacon()
    return { ok: true, ip: this.ip, port: this.port }
  }

  handleUpgrade(req, socket) {
    const key = req.headers['sec-websocket-key']
    if (!key) {
      socket.destroy()
      return
    }
    if (this.clients.size >= Math.max(1, this.maxPlayers - 1)) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n')
      socket.destroy()
      return
    }

    try {
      socket.setNoDelay(true)
      socket.setKeepAlive(true, 10000)
    } catch { /* ignore */ }

    const accept = crypto.createHash('sha1').update(String(key) + WS_GUID).digest('base64')
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n')
    )

    const clientId = `p_${this.nextClientNum++}`
    const client = {
      id: clientId,
      name: `Explorer_${clientId}`,
      dimension: 'main',
      pos: [8, 4, 8],
      yaw: -90,
      pitch: 0,
      crouch: false,
      sprint: false,
      onGround: true,
      inWater: false,
      sleeping: false,
      heldItemId: null,
      heldItemActive: false,
      skin: '',
      welcomed: false,
      ws: null,
    }

    client.ws = attachWsStream(socket, {
      clientMasked: false,
      onMessage: (msg) => {
        this.callbacks.onMessage?.(client, msg)
      },
      onClose: () => {
        if (this.clients.has(clientId)) {
          this.clients.delete(clientId)
          this.callbacks.onClientLeave?.(client)
        }
      },
    })

    this.clients.set(clientId, client)
    this.callbacks.onClientConnect?.(client)
  }

  startBeacon() {
    try {
      const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true })
      udp.on('error', () => { /* non-fatal */ })
      udp.bind(() => {
        try { udp.setBroadcast(true) } catch { /* ignore */ }
      })
      this.udpSocket = udp

      const sendBeacon = () => {
        if (!this.running || !this.udpSocket) return
        const payload = Buffer.from(
          JSON.stringify({
            app: 'BACKROOMS_VOXEL_LAN',
            hostName: this.hostName,
            worldName: this.worldName,
            port: this.port,
            players: this.clients.size + 1,
            maxPlayers: this.maxPlayers,
          }),
          'utf8'
        )
        try {
          this.udpSocket.send(payload, 0, payload.length, LAN_DISCOVERY_PORT, '255.255.255.255')
        } catch {
          // Ignore transient UDP broadcast errors
        }
      }
      sendBeacon()
      this.beaconTimer = setInterval(sendBeacon, 1500)
    } catch {
      // LAN manual IP connection still works even if UDP broadcast is blocked
    }
  }

  sendTo(clientId, msg) {
    const client = this.clients.get(clientId)
    if (!client?.ws) return false
    return client.ws.sendJson(msg)
  }

  broadcast(msg, exceptClientId = null) {
    for (const [id, client] of this.clients.entries()) {
      if (id === exceptClientId) continue
      client.ws?.sendJson(msg)
    }
  }

  getPlayerCount() {
    return this.clients.size + 1
  }

  stop() {
    this.running = false
    if (this.beaconTimer) {
      clearInterval(this.beaconTimer)
      this.beaconTimer = null
    }
    if (this.udpSocket) {
      try { this.udpSocket.close() } catch { /* ignore */ }
      this.udpSocket = null
    }
    for (const client of this.clients.values()) {
      try { client.ws?.close() } catch { /* ignore */ }
    }
    this.clients.clear()
    if (this.httpServer) {
      try { this.httpServer.close() } catch { /* ignore */ }
      this.httpServer = null
    }
  }
}

export class LanClient {
  constructor(callbacks = {}) {
    this.callbacks = callbacks
    this.socket = null
    this.ws = null
    this.connected = false
    this.connecting = false
    this.playerId = null
    this.serverAddress = ''
  }

  connect(host, port = DEFAULT_LAN_PORT) {
    this.disconnect()
    this.connecting = true
    this.connected = false
    this.serverAddress = `${host}:${port}`

    const key = crypto.randomBytes(16).toString('base64')
    const expectedAccept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64')

    const socket = net.createConnection({ host, port })
    this.socket = socket

    const connectTimer = setTimeout(() => {
      if (this.connecting) {
        this.connecting = false
        try { socket.destroy() } catch { /* ignore */ }
        this.callbacks.onError?.('timeout')
      }
    }, 5000)

    let upgraded = false
    let headerBuf = ''

    const onHandshakeData = (chunk) => {
      headerBuf += chunk.toString('utf8')
      const endIdx = headerBuf.indexOf('\r\n\r\n')
      if (endIdx === -1) return

      clearTimeout(connectTimer)
      socket.off('data', onHandshakeData)

      const head = headerBuf.slice(0, endIdx)
      const restStr = headerBuf.slice(endIdx + 4)
      const firstLine = head.split('\r\n')[0] || ''
      const acceptMatch = head.match(/sec-websocket-accept:\s*([^\r\n]+)/i)
      if (!firstLine.includes('101') || !acceptMatch || acceptMatch[1].trim() !== expectedAccept) {
        this.connecting = false
        try { socket.destroy() } catch { /* ignore */ }
        this.callbacks.onError?.('handshake_failed')
        return
      }

      upgraded = true
      this.connecting = false
      this.connected = true
      this.ws = attachWsStream(socket, {
        clientMasked: true,
        onMessage: (msg) => this.callbacks.onMessage?.(msg),
        onClose: (reason) => {
          this.connected = false
          this.connecting = false
          this.callbacks.onClose?.(reason)
        },
      })

      this.callbacks.onOpen?.()
      if (restStr.length > 0) {
        socket.emit('data', Buffer.from(restStr, 'utf8'))
      }
    }

    socket.on('connect', () => {
      try {
        socket.setNoDelay(true)
        socket.setKeepAlive(true, 10000)
      } catch { /* ignore */ }
      const req = [
        'GET / HTTP/1.1',
        `Host: ${host}:${port}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
        '',
        '',
      ].join('\r\n')
      socket.write(req)
    })

    socket.on('data', onHandshakeData)
    socket.on('error', (err) => {
      clearTimeout(connectTimer)
      if (!upgraded) {
        this.connecting = false
        this.connected = false
        this.callbacks.onError?.(err?.code || 'connect_failed')
      }
    })
  }

  send(msg) {
    if (!this.connected || !this.ws) return false
    return this.ws.sendJson(msg)
  }

  disconnect() {
    this.connected = false
    this.connecting = false
    this.playerId = null
    if (this.ws) {
      this.ws.close()
      this.ws = null
    }
    if (this.socket) {
      try { this.socket.destroy() } catch { /* ignore */ }
      this.socket = null
    }
  }
}

export class LanDiscovery {
  constructor() {
    this.socket = null
    this.servers = new Map() // key -> server info
    this.active = false
  }

  start() {
    if (this.active) return
    this.active = true
    this.servers.clear()
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true })
      sock.on('error', () => { /* non-fatal */ })
      sock.on('message', (buf, rinfo) => {
        try {
          const msg = JSON.parse(buf.toString('utf8'))
          if (msg?.app !== 'BACKROOMS_VOXEL_LAN' || !msg.port) return
          const ip = rinfo.address
          const port = Number(msg.port) || DEFAULT_LAN_PORT
          const key = `${ip}:${port}`
          this.servers.set(key, {
            key,
            ip,
            port,
            address: key,
            hostName: String(msg.hostName || 'Explorer').slice(0, 16),
            worldName: String(msg.worldName || 'Backrooms World').slice(0, 32),
            players: Number(msg.players) || 1,
            maxPlayers: Number(msg.maxPlayers) || 8,
            lastSeen: Date.now(),
          })
        } catch {
          // Ignore non-game UDP traffic
        }
      })
      sock.bind(LAN_DISCOVERY_PORT)
      this.socket = sock
    } catch {
      this.active = false
    }
  }

  getServers() {
    const now = Date.now()
    for (const [k, s] of this.servers.entries()) {
      if (now - s.lastSeen > 5000) this.servers.delete(k)
    }
    return [...this.servers.values()].sort((a, b) => a.hostName.localeCompare(b.hostName))
  }

  stop() {
    this.active = false
    this.servers.clear()
    if (this.socket) {
      try { this.socket.close() } catch { /* ignore */ }
      this.socket = null
    }
  }
}
