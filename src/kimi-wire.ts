// @ts-expect-error Orca's generated types omit Node built-ins.
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs'
// @ts-expect-error Node built-in
import { Buffer } from 'node:buffer'

export const KIMI_SESSIONS = 'daimon-share/daimon/runtime/kimi-code/home/sessions'
const PROMPT = '{"type":"turn.prompt","agentId":"main",'
const PREFIX = Buffer.from('{"type":"')
const CHUNK = 64 * 1024
// shortcut: a cold start needs a turn boundary in the last 8 MiB, widen if Kimi starts spanning larger turns.
const LIMIT = 8 * 1024 * 1024

type Turn = {
  id: number
  ended?: 'failed' | 'closed'
  // A resolved id stays closed even if a writer repeats the request in the same turn.
  requests: Map<string, number | 'question' | null>
}
export type Wire = {
  path: string
  ino: number
  size: number
  mtime: number
  offset: number
  turn?: Turn
}

// Kimi 3.2.33 puts metadata before each payload. Decode only the prefix, excluding the payload.
function fields(line: Buffer, before: string, start = 0) {
  const end = line.indexOf(before, start)
  if (end < start || end - start > 1024) return
  try {
    return JSON.parse(line.toString('utf8', start, end) + '}')
  } catch { return }
}

function consume(wire: Wire, line: Buffer, session: string) {
  if (!line.subarray(0, PREFIX.length).equals(PREFIX) || line.at(-1) !== 125) return
  const type = line.toString('utf8', PREFIX.length, line.subarray(0, 40).indexOf(34, PREFIX.length))
  if (type === 'turn.prompt' && line.indexOf(PROMPT) === 0) {
    const start = line.lastIndexOf(',"turnId":')
    const tail = start < 0 || line.length - start > 100 ? '' : line.toString('utf8', start)
    const id = Number(/^,"turnId":(\d+),(?:"trigger":"(?:normal|notify|continue)",)?"time":\d+}$/.exec(tail)?.[1])
    if (!Number.isSafeInteger(id)) wire.turn = undefined
    else if (!wire.turn || id > wire.turn.id) wire.turn = { id, requests: new Map() }
    return
  }
  const turn = wire.turn
  if (!turn || turn.ended || (type !== 'turn.ended' && type !== 'interaction.request' && type !== 'interaction.resolved')) return
  if (type === 'turn.ended') {
    const end = fields(line, ',"reason":')
    if (end?.agentId === 'main' && end.turnId === turn.id) {
      const start = line.indexOf(',"reason":"') + ',"reason":"'.length
      const reason = line.toString('utf8', start, line.indexOf(34, start))
      turn.ended = reason === 'failed' || reason === 'cancelled' ? 'failed' : 'closed'
      turn.requests.clear()
    }
    return
  }
  const event = fields(line, type === 'interaction.resolved' ? ',"response":' : ',"request":')
  if (event?.agentId !== 'main' || typeof event.id !== 'string' || !/^(approval|question)_[\w-]+$/.test(event.id)) return
  const { id, kind } = event
  if (type === 'interaction.resolved') {
    turn.requests.set(id, null)
    return
  }
  if (turn.requests.has(id) || (kind !== 'approval' && kind !== 'question') || !id.startsWith(kind + '_')) return
  const request = fields(line, ',"toolCallId":', line.indexOf(',"request":') + ',"request":'.length)
  if (request?.turnId !== turn.id) return
  if (kind === 'question') turn.requests.set(id, 'question')
  else if (request.id === id && request.sessionId === session && request.agentId === 'main') {
    const start = line.lastIndexOf(',"time":')
    if (start < 0 || line.length - start > 32) return
    const time = Number(/^,"time":(\d+)}$/.exec(line.toString('utf8', start))?.[1])
    if (Number.isSafeInteger(time) && time > 0) turn.requests.set(id, time)
  }
}

/** Read only active sessions. Keep a complete-line cursor and metadata, never log bytes. */
export function readWire(root: string, file: unknown, session: unknown, prev?: Wire): Wire | undefined {
  if (typeof file !== 'string' || !file.startsWith('/') || typeof session !== 'string' || !/^[\w-]+$/.test(session)) return
  let fd
  try {
    const path: string = realpathSync(file)
    if (!path.startsWith(`${realpathSync(root)}/${KIMI_SESSIONS}/`) || !path.endsWith(`/${session}/agents/main/wire.jsonl`)) return
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const stat = fstatSync(fd)
    if (!stat.isFile()) return
    const { ino, size, mtimeMs: mtime } = stat
    const same = prev && prev.path === path && prev.ino === ino
    if (same && prev.size === size && prev.mtime === mtime) return prev
    const append = same && prev.size < size && size - prev.offset <= LIMIT
    let start = append ? prev.offset : Math.max(0, size - CHUNK)
    let bytes: Buffer
    // On restart, grow the tail only until the current turn boundary is known.
    for (;;) {
      bytes = Buffer.allocUnsafe(size - start)
      if (readSync(fd, bytes, 0, bytes.length, start) !== bytes.length) return
      if (append || !start || bytes.length >= LIMIT || bytes.includes('\n' + PROMPT)) break
      start = Math.max(0, size - bytes.length * 2)
    }
    let i = !start || append ? 0 : bytes.indexOf(10) + 1
    const wire: Wire = { path, ino, size, mtime, offset: start + i, turn: append ? prev.turn : undefined }
    for (let end = bytes.indexOf(10, i); end >= 0; end = bytes.indexOf(10, i)) {
      consume(wire, bytes.subarray(i, end), session)
      i = end + 1
      wire.offset = start + i
    }
    return wire
  } catch {
    return // Missing, rotated or inaccessible logs cannot prove a pending approval.
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}
