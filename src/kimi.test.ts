// @ts-expect-error Orca's generated types omit Node built-ins.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
// @ts-expect-error Node built-in
import { tmpdir } from 'node:os'
// @ts-expect-error Node built-in
import { DatabaseSync } from 'node:sqlite'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { DAM } from './characters'
import { listHtml } from './chips'
import { KIMI_DB } from './kimi'
import { KIMI_SESSIONS } from './kimi-wire'
import activate, { CLI, deactivate } from './worker'

function fixture() {
  const root: string = mkdtempSync(`${tmpdir()}/dam-kimi-`)
  const project = `${root}/project`
  const dbPath = `${root}/${KIMI_DB}`
  const status = `${root}/kimi-agent/conversation-statuses.json`
  mkdirSync(dbPath.slice(0, dbPath.lastIndexOf('/')), { recursive: true })
  mkdirSync(`${root}/kimi-agent`)
  const db = new DatabaseSync(dbPath)
  db.exec('CREATE TABLE conversations (conversation_key TEXT PRIMARY KEY, workspace_path TEXT, title TEXT, updated_at_ms INTEGER)')
  const put = db.prepare('INSERT INTO conversations VALUES (?, ?, ?, ?)')
  put.run('a', project, 'Task <A>\nsecond line', Date.now())
  put.run('b', project, 'Task B', Date.now())
  put.run('old', `${root}/other`, 'Old task', Date.now() - 10 * 86_400_000)
  db.close()
  const write = (value: unknown) => {
    writeFileSync(status + '.tmp', typeof value === 'string' ? value : JSON.stringify(value))
    renameSync(status + '.tmp', status)
  }
  const host = mockHost({
    storage: { locale: 'zh-CN' },
    results: {
      'workspace.list': { workspaces: [{ id: 'w', kind: 'folder', name: 'project', path: project, branch: null, hostId: 'local' }], truncated: false },
      'agents.list': { agents: [{ terminalId: 'a', agent: 'claude', state: 'working', stateStartedAt: Date.now(), title: 'Native' }] }
    }
  })
  // The native terminal deliberately shares its id with a Kimi conversation.
  const run = CLI.run
  const open = CLI.openKimi
  let launches = 0
  CLI.openKimi = async () => { launches++; return true }
  const tabs = [
    { tabId: 'front', title: 'Other', panes: { handle: 'other' } },
    { tabId: 'back', title: 'Renamed tab', panes: { handle: 'a', leafId: 'l', title: 'Native' } }
  ]
  // `orca agent list` gives tab names since 0.16.1; `orca terminal list` gives the layout
  CLI.run = async (args) => args[0] === 'agent'
    ? { ok: true, json: { ok: true, result: { truncated: false, agents: [{ kind: 'terminal', paneKey: 'back:l', title: 'Renamed tab' }] } } }
    : { ok: true, json: { ok: true, result: { terminals: [], visualLayouts: [{ root: { activeTabId: 'front', tabs } }] } } }
  const start = async () => {
    const worker = await mountWorker({ default: (orca: OrcaWorkerApi) => activate(orca, root), deactivate }, { host })
    await worker.request('sessions.get')
    return worker
  }
  const notices = () => host.calls.filter((c) => c.method === 'notifications.show').map((c) => c.params)
  const close = async () => {
    await deactivate()
    CLI.run = run
    CLI.openKimi = open
    rmSync(root, { recursive: true, force: true })
    assert.deepEqual(host.refusals, [])
  }
  const wires = () => {
    const db = new DatabaseSync(dbPath)
    db.exec('ALTER TABLE conversations ADD COLUMN kernel_records_path TEXT; ALTER TABLE conversations ADD COLUMN kernel_session_id TEXT')
    const path = (key: string) => `${root}/${KIMI_SESSIONS}/project/s-${key}/agents/main/wire.jsonl`
    for (const key of ['a', 'b']) {
      const file = path(key)
      mkdirSync(file.slice(0, file.lastIndexOf('/')), { recursive: true })
      db.prepare('UPDATE conversations SET kernel_records_path = ?, kernel_session_id = ? WHERE conversation_key = ?').run(file, 's-' + key, key)
    }
    db.close()
    return { a: path('a'), b: path('b') }
  }
  return { start, write, status, host, notices, root, dbPath, close, wires, launches: () => launches }
}

async function until(check: () => Promise<boolean>) {
  const end = Date.now() + 4500
  while (!(await check())) {
    assert.ok(Date.now() < end, 'Timed out waiting for a Kimi Work change')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

// Kimi 3.2.33's bundled kernel emits these top-level events. No real approval was manufactured.
const line = (record: object) => JSON.stringify({ ...record, time: Date.now() }) + '\n'
const prompt = (turnId: number) => line({ type: 'turn.prompt', agentId: 'main', input: 'PRIVATE', origin: {}, turnId, trigger: 'normal' })
const end = (turnId: number) => line({ type: 'turn.ended', agentId: 'main', turnId, reason: 'completed' })
const resolved = (id: string) => line({ type: 'interaction.resolved', agentId: 'main', id, response: { output: 'PRIVATE' } })
function request(id: string, turnId: number, sessionId = 's-a', kind = 'approval') {
  const toolCallId = 'call_1'
  const request = kind === 'approval'
    ? { id, sessionId, agentId: 'main', turnId, toolCallId, toolName: 'Tool', action: 'PRIVATE', display: {} }
    : { turnId, toolCallId, questions: [] }
  return line({ type: 'interaction.request', agentId: 'main', id, kind, toolCallId, request })
}

test('Kimi permission requests update without status changes, pair by id and turn and do not alert twice after restart', async () => {
  const f = fixture()
  try {
    const { a, b } = f.wires()
    f.write({ a: 'running', b: 'blocked' })
    writeFileSync(a, prompt(0) + request('user_tool_1', 0, 's-a', 'user_tool') +
      line({ type: 'context.append_loop_event', event: JSON.parse(request('approval_fake', 0)) }) +
      line({ type: 'context.append_message', content: 'x'.repeat(70000) }))
    writeFileSync(b, prompt(0) + request('question_1', 0, 's-b', 'question'))
    let w = await f.start()
    const snap = () => w.request('sessions.refresh')
    const first = await snap()
    assert.equal(first.counts.working, 2)
    assert.equal(first.counts.waiting, 0)
    assert.ok(listHtml(first.rows, first.counts, 'all', Date.now(), DAM, 'zh').includes('等待输入'))
    const req = request('approval_one', 0)
    appendFileSync(a, request('approval_other', 1) + request('approval_wrong', 0, 's-b') + req.slice(0, -1))
    assert.equal((await snap()).counts.waiting, 0)
    assert.equal(f.notices().length, 0)
    appendFileSync(a, '\n' + req + resolved('approval_other'))
    await until(async () => (await w.request('sessions.get')).counts.waiting === 1 && f.notices().length === 1)
    const row = (await snap()).rows.find((r) => r.state === 'waiting')!
    assert.equal(row.since, JSON.parse(req).time)
    assert.ok(!row.preview && !row.terminalId && !row.workspaceId)
    assert.deepEqual(f.notices(), [{ title: '需要批准 — Kimi Work', body: '在 Looknme Dam 侧栏的「待批准」中点击 Kimi Work 卡片，再按标题选择会话。' }])
    assert.equal(await w.command('looknmedam.nextWaiting'), '已打开 Kimi Work，请按标题选择会话。')
    assert.equal(await w.command('looknmedam.statusPress'), '已打开 Kimi Work，请按标题选择会话。')
    assert.equal(f.launches(), 2)
    assert.ok(!f.host.calls.some((c) => ['terminal.focus', 'terminal.read', 'workspace.open'].includes(c.method)))
    await w.deactivate()
    w = await f.start()
    assert.equal((await snap()).counts.waiting, 1)
    assert.equal(f.notices().length, 1)
    appendFileSync(a, request('approval_two', 0) + resolved('approval_one') + req)
    assert.equal((await snap()).counts.waiting, 1)
    await until(async () => f.notices().length === 2)
    appendFileSync(a, resolved('approval_two') + req)
    assert.equal((await snap()).counts.waiting, 0)
    appendFileSync(a, prompt(1) + request('approval_one', 1))
    assert.equal((await snap()).counts.waiting, 1)
    await until(async () => f.notices().length === 3)
    appendFileSync(a, end(1) + prompt(1) + request('approval_late', 1))
    assert.equal((await snap()).counts.waiting, 0)
    assert.ok(!/PRIVATE|approval_one|s-a|wire\.jsonl|call_1/.test(JSON.stringify([await snap(), f.host.data().storage, w.logs, f.notices()])))
    await w.deactivate()
  } finally { await f.close() }
})

test('A matching failed turn clears pending Kimi requests and suppresses a trailing completion', async () => {
  const f = fixture()
  try {
    const { a } = f.wires()
    f.write({ a: 'running' })
    writeFileSync(a, prompt(0) + request('question_first', 0, 's-a', 'question'))
    const w = await f.start()
    assert.ok((await w.request('sessions.get')).rows.some((r) => r.awaitingInput))
    appendFileSync(a, resolved('question_first') + request('approval_fail', 0) +
      line({ type: 'turn.ended', agentId: 'main', turnId: 0, reason: 'failed' }))
    f.write({ a: 'completed' })
    assert.equal((await w.request('sessions.refresh')).counts.stopped, 1)
    assert.deepEqual(f.notices(), [])
    appendFileSync(a, prompt(1))
    f.write({ a: 'running' })
    assert.equal((await w.request('sessions.refresh')).counts.working, 2)
    appendFileSync(a, end(1))
    f.write({ a: 'completed' })
    await w.request('sessions.refresh')
    await until(async () => f.notices().length === 1)
    await w.deactivate()
  } finally { await f.close() }
})

test('Kimi ignores unsafe paths, closed turns, questions, incomplete files and muted replays across sessions', async () => {
  const f = fixture()
  try {
    const { a, b } = f.wires()
    const outside = f.root + '/outside'
    const stale = prompt(1) + request('approval_stale', 1) + end(1)
    writeFileSync(outside, prompt(1) + request('approval_symlink', 1))
    symlinkSync(outside, a)
    writeFileSync(b, prompt(1) + request('approval_old', 1, 's-b') + resolved('approval_old'))
    f.write({ a: 'waiting', b: 'running' })
    const w = await f.start()
    const snap = () => w.request('sessions.refresh')
    assert.equal((await snap()).counts.waiting, 0)
    renameSync(a, a + '.link')
    writeFileSync(a, stale + prompt(2) + request('question_1', 2, 's-a', 'question'))
    assert.equal((await snap()).counts.waiting, 0)
    assert.equal(f.notices().length, 0)
    f.host.respond('settings.get', { settings: { notifyWaiting: false } })
    const req = request('approval_same', 2)
    appendFileSync(a, req)
    appendFileSync(b, prompt(2) + request('approval_same', 2, 's-b'))
    assert.equal((await snap()).counts.waiting, 2)
    await w.deactivate()
    f.host.respond('settings.get', { settings: { notifyWaiting: true } })
    const restarted = await f.start()
    appendFileSync(b, resolved('approval_same'))
    writeFileSync(a + '.new', prompt(2) + req)
    renameSync(a + '.new', a)
    assert.equal((await restarted.request('sessions.refresh')).counts.waiting, 1)
    writeFileSync(a, prompt(3))
    assert.equal((await restarted.request('sessions.refresh')).counts.waiting, 0)
    f.write({ a: 'failed', b: 'cancelled' })
    assert.equal((await restarted.request('sessions.refresh')).counts.stopped, 2)
    await restarted.deactivate()
    assert.equal(f.notices().length, 0)
  } finally { await f.close() }
})

test('The oldest approval wins across Orca and Kimi, without a terminal fallback on a failed app launch', async () => {
  const f = fixture()
  try {
    const { a } = f.wires()
    f.write({ a: 'blocked' })
    writeFileSync(a, prompt(0) + request('approval_pending', 0))
    f.host.respond('agents.list', { agents: [{ terminalId: 'a', agent: 'claude', state: 'waiting', stateStartedAt: Date.now() - 5000, title: 'Native' }] })
    f.host.respond('terminal.focus', { focused: true })
    f.host.respond('terminal.read', { lines: [] })
    const w = await f.start()
    assert.equal((await w.request('sessions.get')).counts.waiting, 2)
    await w.command('looknmedam.nextWaiting')
    assert.equal(f.launches(), 0)
    await w.emit('agent.status.changed', { workspaceId: 'w', paneKey: 'p', terminalId: 'a', state: 'working', receivedAt: Date.now() })
    CLI.openKimi = async () => false
    assert.equal(await w.command('looknmedam.statusPress'), '无法跳转：Kimi Work')
    assert.equal(f.host.calls.filter((c) => c.method === 'terminal.focus').length, 1)
    assert.ok(!f.host.calls.some((c) => c.method === 'workspace.open'))
    appendFileSync(a, resolved('approval_pending'))
    assert.equal(await w.command('looknmedam.nextWaiting'), '没有等待批准的会话')
    await w.deactivate()
  } finally { await f.close() }
})

test('Kimi Work joins by key, reuses filters and retention, and cannot navigate to a terminal', async () => {
  const f = fixture()
  try {
    const before = readFileSync(f.dbPath)
    f.write({ a: 'completed', b: 'running', old: 'completed', orphan: 'completed' })
    const w = await f.start()
    await w.emit('workspace.changed', { context: { workspaceId: 'w', branch: 'main', displayName: 'project', terminals: [{ id: 'a', title: 'Native' }] } })
    const { rows, counts } = await w.request('sessions.refresh')
    assert.deepEqual(counts, { all: 3, working: 2, done: 1, waiting: 0, stopped: 0, idle: 0 })
    const native = rows.find((r) => r.key === 'a')!
    assert.deepEqual([native.title, native.here, native.behind], ['Renamed tab', true, true])
    assert.ok(rows.filter((r) => r.external).every((r) => !r.here && !r.behind))
    const a = rows.find((r) => r.external && r.state === 'done')!
    assert.deepEqual([a.project, a.title, a.workspaceName, a.terminalId, a.workspaceId], ['project', 'Task <A>', 'Kimi Work', null, null])
    const html = listHtml(rows, counts, 'done', Date.now(), DAM, 'zh')
    assert.ok(html.includes('Task &#60;A&#62;') && html.includes('Kimi Work') && html.includes('data-dismiss') && html.includes('data-hide'))
    assert.ok(html.includes(`data-open="${a.key}" role="button" tabindex="0"`) && html.includes('打开 Kimi Work'))
    assert.ok(!/Native|second line|Task B/.test(html))
    assert.ok(!JSON.stringify(rows).includes(f.root))
    assert.deepEqual((await w.request('report.diagnostics')).agents, { terminal: 1, chat: 0, noId: 0 })
    assert.deepEqual(await w.request('session.open', { key: a.key }), { opened: true })
    assert.equal((await w.request('sessions.get')).counts.done, 1)
    assert.deepEqual(await w.request('session.open', { key: 'kimi-work://chat/untrusted' }), { opened: false })
    f.write({ b: 'waiting' })
    const snap = await w.request('sessions.refresh')
    assert.equal(snap.rows.find((r) => r.key === a.key)?.state, 'unknown')
    assert.equal(snap.counts.done, 0)
    assert.ok(listHtml(snap.rows, snap.counts, 'all', Date.now(), DAM, 'zh').includes('状态未知'))
    await w.command('looknmedam.nextWaiting')
    assert.equal(f.launches(), 1)
    assert.ok(!f.host.calls.some((c) => ['terminal.focus', 'terminal.read', 'workspace.open'].includes(c.method)))
    assert.deepEqual(f.notices(), [])
    assert.deepEqual(readFileSync(f.dbPath), before)
    await w.deactivate()
  } finally { await f.close() }
})

test('Kimi Work watches atomic replacements without panel refresh, ignores silence and corrupt files, and rearms per turn', async () => {
  const f = fixture()
  try {
    f.write({ a: 'completed', b: 'completed' })
    const w = await f.start()
    const state = async () => (await w.request('sessions.get')).counts
    const a = (await w.request('sessions.get')).rows.find((r) => r.title === 'Task <A>')!
    await w.request('session.hide', { key: a.key })
    f.write({ a: 'running', b: 'running' })
    await until(async () => (await state()).working === 3)
    for (const bad of ['{', 'null', '[]']) {
      f.write(bad)
      assert.equal((await w.request('sessions.refresh')).counts.working, 3)
    }
    renameSync(f.status, f.status + '.away')
    assert.equal((await w.request('sessions.refresh')).counts.working, 3)
    assert.deepEqual(f.notices(), [])
    f.write({ a: 'completed', b: 'failed' })
    await until(async () => (await state()).stopped === 1 && f.notices().length === 1)
    assert.deepEqual(f.notices(), [{ title: '已完成 — Kimi Work', body: '请在 Looknme Dam 侧栏查看已完成的会话。' }])
    await w.request('session.dismiss', { key: a.key })
    f.write({ a: 'completed', b: 'completed' })
    assert.equal((await w.request('sessions.refresh')).counts.idle, 1)
    assert.equal(f.notices().length, 1)
    f.write({ a: 'running', b: 'running' })
    await w.request('sessions.refresh')
    f.write({ b: 'completed', a: 'completed' })
    await until(async () => f.notices().length === 3)
    f.write({ a: 'completed', b: 'completed' })
    await w.request('sessions.refresh')
    await w.deactivate()
    assert.equal(f.notices().length, 3)
    assert.deepEqual(f.host.data().storage.kimiRunning, [])
  } finally { await f.close() }
})

test('Kimi Work recovers an observed run across restarts, without replaying history or muted completions', async () => {
  const f = fixture()
  try {
    f.write({ a: 'running', b: 'completed' })
    let w = await f.start()
    await w.deactivate()
    assert.match(JSON.stringify(f.host.data().storage.kimiRunning), /^\["kimi-work:[a-f0-9]{64}"\]$/)
    f.write({ a: 'completed', b: 'completed' })
    w = await f.start()
    await until(async () => f.notices().length === 1)
    await w.deactivate()
    w = await f.start()
    assert.equal(f.notices().length, 1)
    f.host.respond('settings.get', { settings: { notifyDone: true, notifyKimiDone: false } })
    f.write({ a: 'running', b: 'running' })
    await w.request('sessions.refresh')
    f.write({ a: 'completed', b: 'cancelled' })
    await w.request('sessions.refresh')
    await w.deactivate()
    f.host.respond('settings.get', { settings: { notifyKimiDone: true } })
    w = await f.start()
    await w.request('sessions.refresh')
    assert.equal(f.notices().length, 1)
    assert.equal((await w.request('sessions.get')).counts.stopped, 1)
    await w.deactivate()
  } finally { await f.close() }
})

test('Kimi Work does not create missing databases and tolerates delayed or temporarily unavailable metadata', async () => {
  const f = fixture()
  try {
    renameSync(f.dbPath, f.dbPath + '.backup')
    f.write({ a: 'running', b: 'completed' })
    const w = await f.start()
    assert.equal((await w.request('sessions.get')).counts.all, 1)
    assert.ok(!existsSync(f.dbPath))
    f.write({ a: 'completed', b: 'completed' })
    await w.request('sessions.refresh')
    renameSync(f.dbPath + '.backup', f.dbPath)
    await w.request('sessions.refresh')
    await until(async () => f.notices().length === 1)
    renameSync(f.dbPath, f.dbPath + '.backup')
    writeFileSync(f.dbPath, 'not a database')
    f.write({ a: 'running', b: 'failed' })
    assert.equal((await w.request('sessions.refresh')).counts.working, 2)
    f.write({ a: 'failed', b: 'completed' })
    await w.request('sessions.refresh')
    assert.equal(f.notices().length, 1)
    assert.deepEqual(w.logs, [])
    await w.deactivate()
  } finally { await f.close() }
})

test('Kimi Work publishes in the background and never treats inactivity or a title change as completion', async () => {
  const f = fixture()
  try {
    f.write({ a: 'completed', b: 'completed', old: 'running' })
    const w = await f.start()
    const db = new DatabaseSync(f.dbPath)
    db.exec("UPDATE conversations SET title = 'Updated' WHERE conversation_key = 'old'")
    db.close()
    const snap = await w.request('sessions.refresh')
    assert.ok(snap.rows.some((r) => r.title === 'Updated' && r.state === 'working'))
    assert.equal(snap.counts.working, 2)
    assert.deepEqual(f.notices(), [])
    f.write({ a: 'completed', b: 'completed', old: 'completed' })
    await until(async () => w.posts.some((p) => p.event === 'sessions.changed' && (p.payload as typeof snap).counts.done === 3))
    assert.equal(f.notices().length, 1)
    assert.ok(f.host.calls.some((c) => c.method === 'statusBar.update' && JSON.stringify(c.params).includes('已完成 3')))
    await w.deactivate()
  } finally { await f.close() }
})

test('Kimi log is private, bounded across sessions, and reset by worker restart', async () => {
  const f = fixture()
  try {
    const { a } = f.wires()
    f.write({ a: 'running' })
    const w = await f.start()
    const log = () => w.request('kimi.log')
    assert.deepEqual(await log(), [])
    writeFileSync(a, prompt(1) + request('approval_PRIVATE', 1))
    f.write({ a: 'running', b: '/PRIVATE/path' })
    await w.request('sessions.refresh')
    await w.request('sessions.refresh')
    const entries = await log()
    assert.equal(entries.length, 2)
    assert.ok(entries.some(e => e.raw === 'running' && e.state === 'waiting' && e.reason === 'approval'))
    assert.ok(entries.some(e => e.raw === 'other'))
    assert.ok(entries.every(e => /^[a-f0-9]{12}$/.test(e.session)))
    assert.ok(!/PRIVATE|project|Task|Native|kimi-work/.test(JSON.stringify(entries)))
    for (let i = 0; i < 101; i++) {
      const status = i % 2 ? 'blocked' : 'waiting'
      f.write({ a: status, b: status })
      await w.request('sessions.refresh')
    }
    const full = await log()
    assert.equal(full.length, 200)
    assert.equal(full[0].raw, 'waiting')
    assert.equal(full[199].raw, 'blocked')
    assert.deepEqual(await log(), full)
    await w.deactivate()
    assert.deepEqual(await (await f.start()).request('kimi.log'), [])
  } finally {
    await f.close()
  }
})
