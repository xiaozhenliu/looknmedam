// @ts-expect-error Orca's generated types omit Node built-ins.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
// @ts-expect-error Node built-in
import { tmpdir } from 'node:os'
// @ts-expect-error Node built-in
import { DatabaseSync } from 'node:sqlite'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { DAM } from './characters'
import { listHtml } from './chips'
import { KIMI_DB } from './kimi'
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
  const tabs = [
    { tabId: 'front', title: 'Other', panes: { handle: 'other' } },
    { tabId: 'back', title: 'Renamed tab', panes: { handle: 'a', title: 'Native' } }
  ]
  CLI.run = async () => ({
    ok: true,
    json: { ok: true, result: { terminals: [], visualLayouts: [{ root: { activeTabId: 'front', tabs } }] } }
  })
  const start = async () => {
    const worker = await mountWorker({ default: (orca: OrcaWorkerApi) => activate(orca, root), deactivate }, { host })
    await worker.request('sessions.get')
    return worker
  }
  const notices = () => host.calls.filter((c) => c.method === 'notifications.show').map((c) => c.params)
  const close = async () => {
    await deactivate()
    CLI.run = run
    rmSync(root, { recursive: true, force: true })
    assert.deepEqual(host.refusals, [])
  }
  return { start, write, status, host, notices, root, dbPath, close }
}

async function until(check: () => Promise<boolean>) {
  const end = Date.now() + 4500
  while (!(await check())) {
    assert.ok(Date.now() < end, 'Timed out waiting for a Kimi Work change')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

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
    assert.ok(!/data-open|role="button"|Native|second line|Task B/.test(html))
    assert.ok(!JSON.stringify(rows).includes(f.root))
    assert.deepEqual((await w.request('report.diagnostics')).agents, { terminal: 1, chat: 0, noId: 0 })
    assert.deepEqual(await w.request('session.open', { key: a.key }), { opened: false })
    f.write({ b: 'waiting' })
    const snap = await w.request('sessions.refresh')
    assert.equal(snap.rows.find((r) => r.key === a.key)?.state, 'unknown')
    assert.equal(snap.counts.done, 0)
    assert.ok(listHtml(snap.rows, snap.counts, 'all', Date.now(), DAM, 'zh').includes('状态未知'))
    await w.command('looknmedam.nextWaiting')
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
