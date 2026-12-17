// Orca's worker runs in Node. Its generated typings only cover the host API.
// @ts-expect-error Node built-in
import { readFileSync, watch } from 'node:fs'
// @ts-expect-error Node built-in
import { homedir, platform } from 'node:os'
// @ts-expect-error Node built-in
import { createHash } from 'node:crypto'
// @ts-expect-error Node built-in
import { getBuiltinModule } from 'node:process'
import { readWire, type Wire } from './kimi-wire'
import { cut, type Row } from './sessions'

export const KIMI_ROOT: string | null = platform() === 'darwin' ? `${homedir()}/Library/Application Support/kimi-desktop` : null
export const KIMI_DB = 'daimon-share/daimon/agents/main/sessions/hosted-logical/conversations.sqlite'
export const KIMI_PREFIX = 'kimi-work:'
export type KimiChange = { time: string; session: string; raw: string; state: string; reason: string }
const STATUS = 'conversation-statuses.json'
const FAILED = new Set(['failed', 'failure', 'error', 'cancelled', 'canceled', 'interrupted', 'stopped', 'aborted'])

const KNOWN = new Set([...FAILED, 'running', 'waiting', 'blocked', 'completed'])

// The panel and plugin storage only need an opaque id, never the original conversation key.
const keyOf = (key: string): string => KIMI_PREFIX + createHash('sha256').update(key).digest('hex')
export type Approvals = Map<string, { turn: string; ids: string[] }>

function label(s: unknown): string {
  if (typeof s !== 'string') return ''
  const first = s.split(/[\r\n]/, 1)[0].replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
  return cut(first.trim(), 80)
}

function readConversations(root: string) {
  const { DatabaseSync } = getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(`${root}/${KIMI_DB}`, { readOnly: true })
  const result = new Map<string, Pick<Row, 'key' | 'project' | 'title' | 'since'> & { file: unknown; session: unknown }>()
  try {
    // Older installations without a wire path can still report status and completion.
    const columns = new Set(db.prepare('PRAGMA table_info(conversations)').all().map((c: { name: string }) => c.name))
    const wire = columns.has('kernel_records_path') && columns.has('kernel_session_id') ? ', kernel_records_path, kernel_session_id' : ''
    const query = db.prepare('SELECT conversation_key, workspace_path, title, updated_at_ms' + wire + ' FROM conversations')
    for (const row of query.all()) {
      const key = row.conversation_key
      if (!key || typeof key !== 'string') continue
      const project = typeof row.workspace_path === 'string' ? row.workspace_path.split('/').filter(Boolean).at(-1) : ''
      result.set(key, {
        key: keyOf(key), project: label(project), title: label(row.title),
        file: row.kernel_records_path, session: row.kernel_session_id,
        since: Number.isSafeInteger(row.updated_at_ms) && row.updated_at_ms > 0 ? row.updated_at_ms : Date.now()
      })
    }
    return result
  } finally {
    db.close()
  }
}

/** Watch the directory so atomic replacements work. Re-read by path after missed events or partial writes. */
export function watchKimi(root: string, armed: Set<string>, receive: (rows: Row[], completed: Set<string>, approvals: Approvals) => void) {
  const dir = `${root}/kimi-agent`
  let conversations: ReturnType<typeof readConversations> | undefined
  const log: KimiChange[] = []
  let previous: Map<string, string> | undefined
  let lastText = ''
  let wires = new Map<string, Wire>()
  let watcher: ReturnType<typeof watch> | undefined
  const refresh = (force = true) => {
    let statuses: Record<string, unknown>
    let text: string
    try {
      text = readFileSync(`${dir}/${STATUS}`, 'utf8')
      statuses = JSON.parse(text)
      if (!statuses || typeof statuses !== 'object' || Array.isArray(statuses)) return
    } catch {
      return // A missing or incomplete snapshot says nothing about a turn ending.
    }
    let changed = force || text !== lastText
    if (changed) {
      try {
        conversations = readConversations(root)
        lastText = text
      } catch {
        lastText = '' // Retry even if the JSON stays the same. Existing sessions still have their metadata.
      }
    }
    // A status can arrive before SQLite has the new title or even the new conversation.
    const completed = new Set<string>()
    for (const [key, status] of Object.entries(statuses)) {
      const id = conversations?.get(key)?.key ?? keyOf(key)
      if (status === 'running') armed.add(id)
      if (typeof status === 'string' && FAILED.has(status)) armed.delete(id)
      if (status === 'completed' && conversations?.has(key) && armed.delete(id)) completed.add(id)
      if (!conversations?.has(key) && armed.has(id)) lastText = ''
    }
    const decisions = new Map<string, string>()
    const rows: Row[] = []
    const active = new Map<string, Wire>()
    const approvals: Approvals = new Map()
    for (const [key, { file, session, ...meta }] of conversations ?? []) {
      const status = statuses[key]
      let stopped = typeof status === 'string' && FAILED.has(status)
      let awaitingInput = status === 'waiting' || status === 'blocked'
      let since = Infinity
      const live = status === 'running' || awaitingInput
      const prev = wires.get(key)
      if (live || completed.has(meta.key) || (status === 'completed' && prev?.turn?.ended === 'failed')) {
        const wire = live || completed.has(meta.key) ? readWire(root, file, session, prev) : prev
        if (wire !== prev) changed = true
        if (wire?.turn?.ended === 'failed') {
          stopped = true
          awaitingInput = false
          armed.delete(meta.key)
          completed.delete(meta.key)
        }
        if (wire && (live || stopped)) active.set(key, wire)
        if (live && wire?.turn) {
          const ids: string[] = []
          for (const [id, at] of wire.turn.requests) {
            if (at === 'question') awaitingInput = true
            if (typeof at !== 'number') continue
            ids.push(keyOf(id))
            since = Math.min(since, at)
          }
          if (ids.length) approvals.set(meta.key, { turn: keyOf(JSON.stringify([session, wire.turn.id])), ids })
        }
      }
      const pending = since !== Infinity
      const state = pending ? 'waiting' : status === 'completed' || stopped ? 'done'
        : status === 'running' && !awaitingInput ? 'working' : 'unknown'
      const raw = typeof status === 'string' && KNOWN.has(status) ? status : status === undefined ? 'missing' : 'other'
      const final = stopped ? 'stopped' : awaitingInput && !pending ? 'awaiting-input' : state
      const reason = pending ? 'approval' : stopped && !FAILED.has(raw) ? 'turn-failed'
        : awaitingInput && status === 'running' ? 'question' : 'client'
      const decision = raw + '/' + final
      decisions.set(meta.key, decision)
      if (previous && previous.get(meta.key) !== decision) {
        log.unshift({ time: new Date().toISOString(), session: meta.key.slice(-12), raw, state: final, reason })
        if (log.length > 200) log.pop()
      }
      rows.push({
        ...meta, external: 'kimi-work', agent: 'Kimi Work', workspaceName: 'Kimi Work',
        ...(pending ? { since } : awaitingInput ? { awaitingInput: true } : {}),
        terminalId: null, workspaceId: null, state, stopped, dismissed: false
      })
    }
    if (conversations) previous = decisions
    wires = active
    if (changed || completed.size) receive(rows, completed, approvals)
  }
  const check = () => {
    if (!watcher) {
      try {
        watcher = watch(dir, { persistent: false }, (_event: string, name: string | null) => {
          if (!name || name === STATUS) refresh(false)
        })
        watcher.on('error', () => { watcher?.close(); watcher = undefined })
      } catch {} // Kimi Work might not be installed yet.
    }
    refresh(false)
  }
  check()
  const timer = setInterval(check, 2_000)
  ;(timer as { unref?: () => void }).unref?.()
  return {
    log,
    refresh,
    close() {
      clearInterval(timer)
      watcher?.close()
    }
  }
}
