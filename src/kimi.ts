// Orca's worker runs in Node. Its generated typings only cover the host API.
// @ts-expect-error Node built-in
import { readFileSync, watch } from 'node:fs'
// @ts-expect-error Node built-in
import { homedir, platform } from 'node:os'
// @ts-expect-error Node built-in
import { createHash } from 'node:crypto'
// @ts-expect-error Node built-in
import { getBuiltinModule } from 'node:process'
import { cut, type Row } from './sessions'

export const KIMI_ROOT: string | null = platform() === 'darwin' ? `${homedir()}/Library/Application Support/kimi-desktop` : null
export const KIMI_DB = 'daimon-share/daimon/agents/main/sessions/hosted-logical/conversations.sqlite'
export const KIMI_PREFIX = 'kimi-work:'
const STATUS = 'conversation-statuses.json'
const FAILED = new Set(['failed', 'failure', 'error', 'cancelled', 'canceled', 'interrupted', 'stopped', 'aborted'])

// The panel and plugin storage only need an opaque id, never the original conversation key.
const keyOf = (key: string): string => KIMI_PREFIX + createHash('sha256').update(key).digest('hex')
function label(s: unknown): string {
  if (typeof s !== 'string') return ''
  const first = s.split(/[\r\n]/, 1)[0].replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
  return cut(first.trim(), 80)
}

function readConversations(root: string) {
  const { DatabaseSync } = getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(`${root}/${KIMI_DB}`, { readOnly: true })
  const result = new Map<string, Pick<Row, 'key' | 'project' | 'title' | 'since'>>()
  try {
    const query = db.prepare('SELECT conversation_key, workspace_path, title, updated_at_ms FROM conversations')
    for (const row of query.all()) {
      const key = row.conversation_key
      if (!key || typeof key !== 'string') continue
      const project = typeof row.workspace_path === 'string' ? row.workspace_path.split('/').filter(Boolean).at(-1) : ''
      result.set(key, {
        key: keyOf(key), project: label(project), title: label(row.title),
        since: Number.isSafeInteger(row.updated_at_ms) && row.updated_at_ms > 0 ? row.updated_at_ms : Date.now()
      })
    }
    return result
  } finally {
    db.close()
  }
}

/** Watch the directory so atomic replacements work. Re-read by path after missed events or partial writes. */
export function watchKimi(root: string, armed: Set<string>, receive: (rows: Row[], completed: Set<string>) => void) {
  const dir = `${root}/kimi-agent`
  let conversations: ReturnType<typeof readConversations> | undefined
  let lastText = ''
  let watcher: ReturnType<typeof watch> | undefined
  const refresh = (force = true) => {
    let statuses: Record<string, unknown>
    let text: string
    try {
      text = readFileSync(`${dir}/${STATUS}`, 'utf8')
      if (!force && text === lastText) return
      statuses = JSON.parse(text)
      if (!statuses || typeof statuses !== 'object' || Array.isArray(statuses)) return
    } catch {
      return // A missing or incomplete snapshot says nothing about a turn ending.
    }
    try {
      conversations = readConversations(root)
      lastText = text
    } catch {
      lastText = '' // Retry even if the JSON stays the same. Existing sessions still have their metadata.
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
    const rows: Row[] = []
    for (const [key, meta] of conversations ?? []) {
      const status = statuses[key]
      const stopped = typeof status === 'string' && FAILED.has(status)
      const state = status === 'running' ? 'working' : status === 'completed' || stopped ? 'done'
        : status === 'waiting' || status === 'blocked' ? 'waiting' : 'unknown'
      rows.push({
        ...meta, external: 'kimi-work', agent: 'Kimi Work', workspaceName: 'Kimi Work',
        terminalId: null, workspaceId: null, state, stopped, dismissed: false
      })
    }
    receive(rows, completed)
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
    refresh,
    close() {
      clearInterval(timer)
      watcher?.close()
    }
  }
}
