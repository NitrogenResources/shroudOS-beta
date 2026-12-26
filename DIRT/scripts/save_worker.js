import fs from 'node:fs'
import path from 'node:path'
import { parentPort } from 'node:worker_threads'

function encodeRawLayers(entries) {
  const out = {}
  if (!Array.isArray(entries)) return out
  for (let i = 0; i < entries.length; i++) {
    const pair = entries[i]
    if (!pair) continue
    const key = pair[0]
    const buf = pair[1]
    if (key && buf && buf.byteLength > 0) {
      out[key] = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength).toString('base64')
    }
  }
  return out
}

parentPort.on('message', async (msg) => {
  if (!msg || typeof msg !== 'object') return

  if (msg.type === 'serialize_and_write') {
    const { jobId, worldId, seq, dir, meta, worldData } = msg
    const metaPath = path.join(dir, 'meta.json')
    const worldPath = path.join(dir, 'world.json')
    const metaTmp = `${metaPath}.async.tmp`
    const worldTmp = `${worldPath}.async.tmp`

    try {
      if (worldData && typeof worldData === 'object') {
        worldData.modifiedChunks = encodeRawLayers(worldData._rawModifiedChunks)
        worldData.modifiedFluids = encodeRawLayers(worldData._rawModifiedFluids)
        worldData.modifiedMeta = encodeRawLayers(worldData._rawModifiedMeta)
        delete worldData._rawModifiedChunks
        delete worldData._rawModifiedFluids
        delete worldData._rawModifiedMeta

        if (worldData.substructure && typeof worldData.substructure === 'object') {
          const sub = worldData.substructure
          if (sub._rawModifiedChunks !== undefined) {
            sub.modifiedChunks = encodeRawLayers(sub._rawModifiedChunks)
            delete sub._rawModifiedChunks
          }
          if (sub._rawModifiedFluids !== undefined) {
            sub.modifiedFluids = encodeRawLayers(sub._rawModifiedFluids)
            delete sub._rawModifiedFluids
          }
          if (sub._rawModifiedMeta !== undefined) {
            sub.modifiedMeta = encodeRawLayers(sub._rawModifiedMeta)
            delete sub._rawModifiedMeta
          }
        }
      }

      const metaJson = JSON.stringify(meta, null, 2)
      const worldJson = JSON.stringify(worldData)

      await fs.promises.writeFile(metaTmp, metaJson, 'utf8')
      await fs.promises.writeFile(worldTmp, worldJson, 'utf8')

      parentPort.postMessage({
        type: 'written',
        jobId,
        worldId,
        seq,
        metaTmp,
        worldTmp,
        metaPath,
        worldPath,
      })
    } catch (err) {
      await fs.promises.unlink(metaTmp).catch(() => {})
      await fs.promises.unlink(worldTmp).catch(() => {})
      parentPort.postMessage({
        type: 'error',
        jobId,
        worldId,
        seq,
        error: err?.message || String(err),
      })
    }
  }
})
