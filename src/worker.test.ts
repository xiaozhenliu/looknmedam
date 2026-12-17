// src/worker.ts 의 activate(orca) 를 가짜 Orca 위에서 돌린다.
import { assert, hostError, mockHost, mountWorker, test, type MockHost } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import type { CliResult } from './cli'
import activate, { CLI, deactivate, PREVIEW_LINES, projectOf, TIMING, WAIT_LINES } from './worker'

// Keep Orca-only tests independent of any Kimi Work installation on this Mac.
const main = { default: (orca: OrcaWorkerApi) => activate(orca, null), deactivate }

// 테스트는 실제 orca 명령을 실행하지 않는다. 기본은 "명령을 못 찾음" (= 0.15.1 과 같은 동작).
// 탭 정보를 쓰는 테스트는 이 안에서 CLI.run 을 바꿨다가 끝에서 NO_CLI 로 되돌린다
const NO_CLI = async (): Promise<CliResult> => ({ ok: false, reason: 'none', message: '' })
CLI.run = NO_CLI

test('프로젝트 이름: Orca 가 준 project 만 쓰고, 없으면 비워 둔다', () => {
  assert.equal(projectOf({ project: ' gbike-core-api-server ' }), 'gbike-core-api-server')
  assert.equal(projectOf({ project: null }), '')
  assert.equal(projectOf({}), '')
})

const WS = {
  workspaces: [
    { id: 'w1', kind: 'worktree', name: 'my-app', path: '/x', branch: 'main', hostId: 'local', status: { state: 'working', unread: false, terminalCount: 2, lastActivityAt: 1 } },
    { id: 'w2', kind: 'folder', name: 'idle-folder', path: '/y', branch: null, hostId: 'local', status: { state: 'inactive', unread: false, terminalCount: 0, lastActivityAt: null } }
  ],
  truncated: false
}

/** 문구를 확인하는 테스트는 한국어로 고정 (패널이 알려 준 언어가 저장돼 있는 상태) */
const KO = { locale: 'ko-KR' }

/** 테스트 시작 시각. 완료는 7일이 지나면 목록에서 빠지므로 시각은 지금 기준으로 잡는다 */
const T0 = Date.now()
const agent = (terminalId: string, state: string, title: string, at = T0) => ({
  terminalId, title, agent: 'claude', state, stateStartedAt: at
})

function host(agents: ReturnType<typeof agent>[], extra: Record<string, unknown> = {}) {
  return mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (params: { workspaceId?: string }) => ({ agents: params?.workspaceId === 'w1' ? agents : [] }),
      'terminal.focus': { focused: true },
      ...extra
    },
    settings: { notifyWaiting: true, notifyDone: false },
    storage: KO
  })
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const paramsOf = (h: MockHost, method: string): any[] => h.calls.filter((c) => c.method === method).map((c) => c.params)

// 워커는 상태 표시줄·패널 갱신을 1초씩 모아서 보낸다
const wait = () => new Promise((r) => setTimeout(r, 1100))

test('시작하면 모든 워크스페이스 세션을 모으고 상태 표시줄을 맞춘다 (시작 때는 알림 없음)', async () => {
  const h = host([agent('t1', 'blocked', 'API 수정'), agent('t2', 'working', '테스트')])
  const worker = await mountWorker(main, { host: h })
  const snap = await worker.request('sessions.get')
  assert.equal(snap.rows.length, 2)
  assert.equal(snap.rows[0].key, 't1') // 승인이 맨 위
  assert.equal(snap.rows[0].workspaceName, 'my-app')
  assert.deepEqual(snap.counts, { all: 2, waiting: 1, stopped: 0, done: 0, working: 1, idle: 0 })
  // 쉬는 워크스페이스(터미널 0개)는 처음 한 번 훑고, 2분 안의 다시 읽기에서는 건너뛴다
  const idleReads = () => paramsOf(h, 'agents.list').filter((p) => p?.workspaceId === 'w2').length
  assert.equal(idleReads(), 1)
  await worker.request('sessions.refresh')
  assert.equal(idleReads(), 1)
  await wait()
  const bar = paramsOf(h, 'statusBar.update').at(-1)
  assert.equal(bar.text, '승인 대기: API 수정') // 승인 대기가 있으면 그 세션 이름
  assert.equal(bar.tone, 'warning')
  assert.equal(paramsOf(h, 'notifications.show').length, 0)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('승인 대기로 바뀌면 알리고, 완료는 설정이 꺼져 있으면 알리지 않는다', async () => {
  const h = host([agent('t1', 'working', 'API 수정')])
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', terminalId: 't1', title: 'API 수정', state: 'waiting', receivedAt: T0 + 2000 })
  await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', terminalId: 't1', title: 'API 수정', state: 'done', receivedAt: T0 + 3000 })
  await wait()
  const shown = paramsOf(h, 'notifications.show')
  assert.equal(shown.length, 1)
  assert.equal(shown[0].title, '승인 필요 — my-app')
  const snap = await worker.request('sessions.get')
  assert.equal(snap.counts.done, 1)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('열면 그 터미널로 가고 완료 표시가 지워지며, 확인 표시는 저장된다', async () => {
  const h = host([agent('t1', 'done', '끝난 작업'), agent('t2', 'done', '또 끝난 작업')])
  const worker = await mountWorker(main, { host: h, })
  await worker.request('sessions.get')
  const opened = await worker.request('session.open', { key: 't1' })
  assert.equal(paramsOf(h, 'terminal.focus').length, 1)
  assert.equal(paramsOf(h, 'terminal.focus')[0].terminalId, 't1')
  assert.equal(typeof opened.opened, 'boolean')
  let snap = await worker.request('sessions.get')
  assert.deepEqual([snap.counts.done, snap.counts.idle], [1, 1])
  await worker.request('sessions.dismissDone')
  snap = await worker.request('sessions.get')
  assert.deepEqual([snap.counts.done, snap.counts.idle], [0, 2])
  assert.deepEqual(Object.keys(h.data().storage.dismissed as Record<string, number>).sort(), ['t1', 't2']) // 키 → 확인한 시각
  // 다시 작업하면 확인 표시는 풀린다
  await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', terminalId: 't1', state: 'working', receivedAt: T0 + 5000 })
  snap = await worker.request('sessions.get')
  assert.equal(snap.counts.working, 1)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('워커가 다시 시작돼도 완료 확인 표시가 남는다 (옛 형식인 키 배열로 저장된 표시도 읽고, 키 → 확인한 시각으로 다시 저장한다)', async () => {
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [agent('t1', 'done', '끝')] : [] })
    },
    storage: { dismissed: ['t1', 'gone'] }
  })
  const worker = await mountWorker(main, { host: h })
  const snap = await worker.request('sessions.get')
  assert.equal(snap.rows[0].dismissed, true)
  const saved = h.data().storage.dismissed as Record<string, number>
  assert.deepEqual(Object.keys(saved), ['t1']) // 사라진 세션 표시는 정리
  assert.ok(saved.t1 >= T0) // 옛 형식에는 시각이 없어, 읽은 때를 확인한 시각으로 둔다
  assert.equal(paramsOf(h, 'storage.set').filter((p) => p.key === 'dismissed').length, 1) // 새 형식으로 한 번만 다시 쓴다
  await worker.deactivate()
})

test('닫힌 터미널은 다시 읽을 때 목록에서 빠진다', async () => {
  let agents = [agent('t1', 'working', 'a'), agent('t2', 'working', 'b')]
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? agents : [] })
    }
  })
  const worker = await mountWorker(main, { host: h })
  assert.equal((await worker.request('sessions.get')).rows.length, 2)
  agents = [agent('t2', 'working', 'b')]
  const snap = await worker.request('sessions.refresh')
  assert.deepEqual(snap.rows.map((r) => r.key), ['t2'])
  await worker.deactivate()
})

test('단축키·상태 표시줄: 가장 오래 기다린 승인 세션으로 가고, 없으면 사이드바를 연다', async () => {
  let agents = [agent('t1', 'working', '빌드', 1), agent('t2', 'blocked', '나중 승인', 900), agent('t3', 'waiting', '먼저 승인', 500)]
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? agents : [] }),
      'terminal.focus': { focused: true },
      'commands.run': { ran: true }
    },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  assert.equal(await worker.command('looknmedam.nextWaiting'), '승인 대기로 이동: 먼저 승인')
  assert.equal(paramsOf(h, 'terminal.focus').at(-1).terminalId, 't3')
  await wait()
  const bar = paramsOf(h, 'statusBar.update').at(-1)
  assert.equal(bar.text, '승인 대기: 먼저 승인 외 1')
  assert.equal(bar.icon, 'warning')

  agents = [agent('t1', 'working', '빌드', 1)]
  await worker.request('sessions.refresh')
  await worker.request('panel.alive', { id: 'p1', mountedAt: Date.now() }) // 패널이 떠 있으면 한 번만 뒤집는다 (닫기)
  assert.equal(await worker.command('looknmedam.statusPress'), '승인을 기다리는 세션이 없어요')
  assert.deepEqual(paramsOf(h, 'commands.run').map((p) => p.action), ['sidebar.right.toggle'])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

/**
 * 오른쪽 사이드바 흉내: sidebar.right.toggle 로 열고 닫히고, 열리면 새 패널이 delays 순서대로 늦게 신호를 보낸다.
 * open 이 처음 상태 (멈춘 패널이 떠 있으면 true)
 */
async function sidebarWorker(open: boolean, delays: number[] = []) {
  const side = { open, toggles: 0 }
  let worker: Awaited<ReturnType<typeof mountWorker>> | null = null
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': { agents: [] },
      'commands.run': () => {
        side.toggles++
        side.open = !side.open
        if (side.open) {
          const mountedAt = Date.now()
          const id = `mount-${side.toggles}`
          // 테스트가 끝난 뒤 도착한 신호는 버린다 (진짜 패널도 실패를 삼킨다)
          setTimeout(() => void worker?.request('panel.alive', { id, mountedAt }).catch(() => {}), delays.shift() ?? 50)
        }
        return { ran: true }
      }
    },
    storage: KO
  })
  worker = await mountWorker(main, { host: h })
  return { side, worker }
}

test('멈춘 패널 다시 띄우기: 신호가 끊긴 채 열려 있으면 닫았다 열고, 새 패널 신호가 오면 멈춘다', async () => {
  const { side, worker } = await sidebarWorker(true)
  await worker.command('looknmedam.statusPress')
  assert.equal(side.toggles, 2) // 닫기(신호 없음) → 열기(새 패널 신호)
  assert.ok(side.open)
  await worker.command('looknmedam.statusPress') // 이제 살아 있으니 그냥 닫기
  assert.equal(side.toggles, 3)
  assert.ok(!side.open)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('멈춘 패널 다시 띄우기: 새 패널 신호가 늦게 와 그사이 닫았으면 한 번 더 열어 열린 채 끝난다', async () => {
  // 닫혀 있음 → 열기(패널 신호 2.5초 뒤) → 기다리다 닫기 → 그때 늦은 신호 도착 → 다시 열기
  const { side, worker } = await sidebarWorker(false, [2_500, 50])
  await worker.command('looknmedam.statusPress')
  assert.equal(side.toggles, 3)
  assert.ok(side.open)
  await worker.deactivate()
})

test('팔레트 Reload the panel: 패널이 살아 있어도 닫았다 다시 열고, 겹쳐 눌러도 한 번만 돈다', async () => {
  const { side, worker } = await sidebarWorker(true)
  await worker.request('panel.alive', { id: 'first', mountedAt: Date.now() })
  await Promise.all([worker.command('looknmedam.reloadPanel'), worker.command('looknmedam.reloadPanel')])
  assert.equal(side.toggles, 2)
  assert.ok(side.open)
  await worker.deactivate()
})

test('완료 칩의 ✓: 그 세션만 대기로 옮긴다', async () => {
  const h = host([agent('t1', 'done', 'a'), agent('t2', 'done', 'b')])
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await worker.request('session.dismiss', { key: 't2' })
  const snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => [r.key, r.dismissed]), [['t1', false], ['t2', true]])
  await worker.deactivate()
})

test('답이 끝났는데 백그라운드 셸만 도는 작업 중은 따로 표시하고, 다시 일하면 되돌린다', async () => {
  const OLD = T0 - 5 * 60_000
  const FOOTER = ['✻ Baked for 8m 52s · done 9:59 AM · 1 shell still running', '────', '❯', '────', '  ⏵⏵ auto mode on · 1 shell · ↓ to manage']
  const BUSY = ['✻ Thinking… (esc to interrupt)', '────', '❯', '────', '  ⏵⏵ auto mode on · 1 shell · ↓ to manage']
  let screen = FOOTER
  let agents = [agent('t1', 'working', '페이지 서버', OLD), agent('t2', 'working', '방금 시작', T0)]
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? agents : [] }),
      'terminal.read': () => ({ lines: screen, truncated: false })
    },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await new Promise((r) => setTimeout(r, 100))
  let snap = await worker.request('sessions.get')
  assert.equal(snap.rows.find((r) => r.key === 't1')?.background, 1)
  assert.equal(snap.rows.find((r) => r.key === 't2')?.background, undefined) // 1분이 안 된 작업 중은 읽지 않음
  assert.equal(paramsOf(h, 'terminal.read').length, 1)
  await wait()
  assert.equal(paramsOf(h, 'statusBar.update').at(-1).text, '작업 1 · 백그라운드 1')
  // 같은 작업 중이 이어지면 1분 안에는 다시 읽지 않는다
  await worker.request('sessions.refresh')
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(paramsOf(h, 'terminal.read').length, 1)
  // 새 지시로 상태가 바뀌면(완료→작업 중) 표시를 지운다
  agents = [agent('t1', 'done', '페이지 서버', T0 + 1), agents[1]]
  await worker.request('sessions.refresh')
  agents = [agent('t1', 'working', '페이지 서버', T0 + 2), agents[1]]
  screen = BUSY
  snap = await worker.request('sessions.refresh')
  assert.equal(snap.rows.find((r) => r.key === 't1')?.background, undefined)
  await worker.deactivate()
})

test('이벤트가 계속 오는 세션도 다시 읽기에서 제목·에이전트·채팅 표시를 받는다', async () => {
  const chatAgent = { terminalId: null, title: 'claude', agent: 'claude', state: 'working', stateStartedAt: T0, sessionId: 'sess-x' }
  let emitDuringList: (() => Promise<void>) | null = null
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': async (p: { workspaceId?: string }) => {
        if (p?.workspaceId !== 'w1') return { agents: [] }
        const during = emitDuringList
        emitDuringList = null // 한 번만 (이벤트가 다시 읽기를 부르고 그게 또 이벤트를 부르는 고리를 막음)
        if (during) {
          void during() // 목록을 읽는 사이 상태 이벤트가 온다 (기다리면 가짜 Orca 가 서로 막힌다)
          await new Promise((r) => setTimeout(r, 20))
        }
        return { agents: [chatAgent] }
      },
      'agent.listSessions': {
        sessions: [{ sessionId: 'sess-x', agent: 'claude', title: '훅 경로 오류 해결', workspaceId: 'w1', hostId: 'local', branch: null, createdAt: 1, updatedAt: 2, messageCount: 3, totalTokens: 4, running: true }],
        truncated: false
      }
    },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  // 처음 보는 세션이 이벤트로 먼저 들어옴 (에이전트·채팅 정보 없음)
  await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p-x', state: 'working', receivedAt: T0, sessionId: 'sess-x' })
  emitDuringList = () => worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p-x', state: 'working', receivedAt: T0 + 5, sessionId: 'sess-x' })
  await worker.request('sessions.refresh')
  await new Promise((r) => setTimeout(r, 100))
  const row = (await worker.request('sessions.get')).rows.find((r) => r.key === 's:sess-x')
  assert.equal(row?.agent, 'claude')
  assert.equal(row?.chat, true)
  assert.equal(row?.title, '훅 경로 오류 해결')
  await worker.deactivate()
})

test('워크스페이스 이름을 바꾸면 다음 다시 읽기에서 칩의 워크스페이스 이름도 바뀐다 (터미널·채팅만 있는 워크스페이스 모두)', async () => {
  const ws = (a: string, b: string) => ({
    workspaces: [
      { id: 'w1', kind: 'worktree', name: a, path: '/x', branch: 'main', hostId: 'local', status: { state: 'working', unread: false, terminalCount: 1, lastActivityAt: 1 } },
      // 채팅 창만 있는 워크스페이스 (Orca 는 inactive·터미널 0개로 보낸다)
      { id: 'wc', kind: 'folder', name: b, path: '/c', branch: null, hostId: null, status: { state: 'inactive', unread: false, terminalCount: 0, lastActivityAt: null } }
    ],
    truncated: false
  })
  let list = ws('새 워크스페이스', '채팅 워크스페이스')
  const h = mockHost({
    results: {
      'workspace.list': () => list,
      'agents.list': (p: { workspaceId?: string }) => ({
        agents: p?.workspaceId === 'w1'
          ? [agent('t1', 'working', '작업')]
          : p?.workspaceId === 'wc'
            ? [{ terminalId: null, title: null, agent: 'claude', state: 'working', stateStartedAt: Date.now(), sessionId: 'sess-c' }]
            : []
      }),
      'agent.listSessions': { sessions: [], truncated: false }
    },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  const names = async (name: 'sessions.get' | 'sessions.refresh') =>
    Object.fromEntries((await worker.request(name)).rows.map((r) => [r.key, r.workspaceName]))
  assert.deepEqual(await names('sessions.get'), { t1: '새 워크스페이스', 's:sess-c': '채팅 워크스페이스' })
  list = ws('결제 리팩터링', '운영 채팅')
  // 이벤트가 먼저 와도 (상태만 바뀜) 다시 읽기가 이름을 맞춘다
  await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', terminalId: 't1', state: 'done', receivedAt: Date.now() })
  assert.deepEqual(await names('sessions.refresh'), { t1: '결제 리팩터링', 's:sess-c': '운영 채팅' })
  await worker.deactivate()
})

test('Orca 탭 제목을 바꾸면 다음 다시 읽기에서 목록 제목도 바뀐다', async () => {
  let agents = [agent('t1', 'working', '예전 제목')]
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? agents : [] })
    },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  assert.equal((await worker.request('sessions.get')).rows[0].title, '예전 제목')
  agents = [agent('t1', 'working', '새 탭 이름')]
  assert.equal((await worker.request('sessions.refresh')).rows[0].title, '새 탭 이름')
  // 탭 제목이 에이전트 이름뿐이면(제목 없음) 아는 제목을 그대로 둔다
  agents = [{ ...agent('t1', 'working', 'claude') }]
  assert.equal((await worker.request('sessions.refresh')).rows[0].title, '새 탭 이름')
  await worker.deactivate()
})

test('누른 동작(열기·✓)은 1초 모으기를 기다리지 않고 패널에 바로 보낸다', async () => {
  const h = host([agent('t1', 'done', 'a'), agent('t2', 'done', 'b')])
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await wait() // 시작 때 목록은 보낸 상태에서
  const before = worker.posts.length
  await worker.request('session.open', { key: 't1' })
  await new Promise((r) => setTimeout(r, 50))
  const last = worker.posts.at(-1)?.payload as { rows: { key: string; dismissed: boolean }[] }
  assert.ok(worker.posts.length > before, '50ms 안에 패널 갱신이 나가야 함')
  assert.equal(last.rows.find((r) => r.key === 't1')?.dismissed, true)
  await worker.deactivate()
})

const WS2 = {
  workspaces: [
    { id: 'w1', kind: 'worktree', name: 'my-app', path: '/x', branch: 'main', hostId: 'local', status: { state: 'working', unread: false, terminalCount: 1, lastActivityAt: 1 } },
    { id: 'w3', kind: 'folder', name: '홈페이지', path: '/z', branch: null, hostId: 'local', status: { state: 'working', unread: false, terminalCount: 1, lastActivityAt: 1 } }
  ],
  truncated: false
}

test('한 워크스페이스를 못 읽어도 그 세션과 완료 확인 표시는 남는다', async () => {
  let failW3 = false
  const h = mockHost({
    results: {
      'workspace.list': WS2,
      'agents.list': (p: { workspaceId?: string }) => {
        if (p?.workspaceId === 'w3') {
          if (failW3) throw hostError('rate_limited', '요청이 너무 많습니다', 500)
          return { agents: [agent('t3', 'done', '홈페이지 작업')] }
        }
        return { agents: [agent('t1', 'working', 'a')] }
      }
    },
    storage: { dismissed: ['t3'] }
  })
  const worker = await mountWorker(main, { host: h })
  assert.equal((await worker.request('sessions.get')).rows.length, 2)
  failW3 = true
  const snap = await worker.request('sessions.refresh')
  assert.deepEqual(snap.rows.map((r) => r.key).sort(), ['t1', 't3'])
  assert.equal(snap.rows.find((r) => r.key === 't3')?.dismissed, true)
  assert.deepEqual(Object.keys(h.data().storage.dismissed as Record<string, number>), ['t3'])
  await worker.deactivate()
})

test('터미널 id 없이 온 이벤트도 같은 세션 줄로 모이고, 알림은 한 번만', async () => {
  const h = host([agent('t1', 'working', 'API 수정')])
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', terminalId: 't1', state: 'working', receivedAt: T0 + 1500 })
  await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', title: '⠋ spinner', state: 'waiting', receivedAt: T0 + 2000 })
  const snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => [r.key, r.state, r.title]), [['t1', 'waiting', 'API 수정']])
  await wait()
  assert.equal(paramsOf(h, 'notifications.show').length, 1)
  await worker.deactivate()
})

test('메인 에이전트의 턴이 끝나도 서브에이전트가 돌고 있으면 작업 중으로 둔다 (issue #2)', async () => {
  // Orca 는 메인 에이전트가 멈춰도 백그라운드 서브에이전트가 남아 있으면 줄의 상태(state)를 working 으로 두고,
  // 메인 에이전트만의 상태는 mainAgent 에 따로 싣는다. Orca 화면은 합친 상태를 보여 주므로 목록도 그것을 따른다
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [agent('t1', 'working', '코드 리뷰')] : [] })
    },
    settings: { notifyWaiting: true, notifyDone: true },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  const pane = { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', terminalId: 't1' }
  const lead = { state: 'done', outcome: 'success', stateStartedAt: T0 + 60_000 } as const
  // 메인 에이전트는 끝났고(mainAgent.done) 서브에이전트는 아직 돈다(state working)
  await worker.emit('agent.status.changed', { ...pane, state: 'working', receivedAt: T0 + 60_000, mainAgent: lead })
  let snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => [r.key, r.state, r.since]), [['t1', 'working', T0]]) // 상태가 그대로니 시작 시각도 그대로
  // 다시 읽어도 (agents.list 는 합친 상태 working 을 준다) 완료로 돌아가지 않는다
  snap = await worker.request('sessions.refresh')
  assert.deepEqual(snap.rows.map((r) => [r.key, r.state]), [['t1', 'working']])
  await wait()
  assert.equal(paramsOf(h, 'notifications.show').length, 0) // 아직 끝나지 않았으니 완료 알림도 없다
  // 서브에이전트까지 끝나면 그때 완료
  await worker.emit('agent.status.changed', { ...pane, state: 'done', receivedAt: T0 + 300_000, mainAgent: lead })
  snap = await worker.request('sessions.get')
  // 완료 시각은 줄이 완료로 바뀐 때 (메인 에이전트가 먼저 끝난 시각이 아니다)
  assert.deepEqual(snap.rows.map((r) => [r.key, r.state, r.since]), [['t1', 'done', T0 + 300_000]])
  await wait()
  assert.equal(paramsOf(h, 'notifications.show').length, 1)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('서브에이전트가 승인을 기다리면 승인 필요로 보이고, 허용한 뒤에는 늦게 읽힌 목록이 되돌리지 못한다', async () => {
  let agents = [agent('t1', 'working', '코드 리뷰')]
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? agents : [] }),
      'terminal.read': { lines: [], truncated: false }
    },
    settings: { notifyWaiting: true, notifyDone: false },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  const pane = { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', terminalId: 't1' }
  const lead = { state: 'working', stateStartedAt: T0 } as const // 메인 에이전트는 처음부터 계속 일하는 중
  await worker.emit('agent.status.changed', { ...pane, state: 'blocked', receivedAt: T0 + 50_000, mainAgent: lead })
  let snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => [r.key, r.state, r.since]), [['t1', 'blocked', T0 + 50_000]])
  // 허용: 다시 작업 중. 시작 시각은 메인 에이전트의 옛 시각(T0)으로 되돌아가지 않는다
  await worker.emit('agent.status.changed', { ...pane, state: 'working', receivedAt: T0 + 70_000, mainAgent: lead })
  snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => [r.key, r.state, r.since]), [['t1', 'working', T0 + 70_000]])
  // 목록이 아직 예전 승인 대기를 준다 → 이벤트가 알려 준 더 새 상태를 지킨다
  agents = [agent('t1', 'blocked', '코드 리뷰', T0 + 50_000)]
  snap = await worker.request('sessions.refresh')
  assert.deepEqual(snap.rows.map((r) => [r.key, r.state]), [['t1', 'working']])
  await wait()
  assert.equal(paramsOf(h, 'notifications.show').length, 1) // 승인 필요 알림 한 번
  await worker.deactivate()
})

// ── issue #4: 허용을 눌렀는데 승인 필요로 남는다 ──
// Orca 는 승인 창에서 허용을 눌러도, 허용한 도구가 끝날 때까지 상태를 waiting 으로 둔다.
// 아래 화면은 실제 Claude Code 에서 딴 줄이다 (승인 창 / 허용 뒤 도구 실행 중 / 쉬는 중)
const ASK_SCREEN = [
  ' Bash command', ' git push origin main', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No',
  ' tab to amend · ctrl+x r to report unwanted prompt · esc to cancel'
]
const RUN_SCREEN = ['⏺ Pushing · 11s', '  ⎿  $ git push origin main (3s)', '✢ Ideating… (8s · ↓ 409 tokens)', '────', '❯', '────', '  ⏸ manual mode on · esc to interrupt']
const IDLE_SCREEN = ['⏺ 끝났습니다', '────', '❯', '────', '  ⏸ manual mode on']
const PANE = { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', terminalId: 't1' }
const PANE2 = { ...PANE, paneKey: 'p2', terminalId: 't2' }
type ReadParams = { terminalId: string; maxLines?: number }

const REAL_TIMING = { ...TIMING }
const live: Mounted[] = []
/** 워커를 띄우고, 테스트가 끝나면(실패해도) 멈추도록 적어 둔다 */
async function mount(h: MockHost) {
  const worker = await mountWorker(main, { host: h })
  live.push(worker)
  return worker
}
/** 실제 간격(3초마다 읽기 등)을 줄여 놓고 돌리는 테스트. 끝나면(실패해도) 워커를 멈추고 간격을 되돌린다 */
function quick(name: string, fn: () => Promise<void>, over: Partial<typeof TIMING> = {}) {
  test(name, async () => {
    Object.assign(TIMING, { waitCheck: 150, waitSlowAfter: 60_000, waitSlow: 150, renotifyAfter: 0 }, over)
    try {
      await fn()
    } finally {
      for (const worker of live.splice(0)) {
        try {
          await worker.deactivate()
        } catch {
          // 이미 멈춘 워커
        }
      }
      Object.assign(TIMING, REAL_TIMING)
    }
  })
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** 조건이 맞을 때까지(최대 5초) 기다린다 */
const until = async (ok: () => boolean, ms = 5000) => {
  const end = Date.now() + ms
  while (!ok() && Date.now() < end) await pause(20)
}

/** 화면을 바꿔 가며 보는 가짜 Orca: t1·t2 는 처음에 작업 중. read 를 주면 화면 읽기를 그 함수가 대신한다 */
function waitHost(read?: (p: ReadParams, screen: string[]) => unknown) {
  const s = {
    screen: ASK_SCREEN,
    agents: [agent('t1', 'working', '배포'), agent('t2', 'working', '빌드')],
    /** 화면을 읽은 시각: 승인 대기 화면 다시 보기 / 미리보기 */
    reads: { wait: [] as number[], preview: [] as number[] }
  }
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? s.agents : [] }),
      'terminal.read': (p: ReadParams) => {
        ;(p.maxLines === WAIT_LINES ? s.reads.wait : s.reads.preview).push(Date.now())
        return read ? read(p, s.screen) : { lines: s.screen, truncated: false }
      }
    },
    settings: { notifyWaiting: true, notifyDone: false },
    storage: KO
  })
  return { h, s }
}
type Mounted = Awaited<ReturnType<typeof mountWorker>>
const waitReads = (h: MockHost) => paramsOf(h, 'terminal.read').filter((p) => p.maxLines === WAIT_LINES).length
const alerts = (h: MockHost) => paramsOf(h, 'notifications.show').length
/** 그 줄이 그 상태가 될 때까지(최대 8초) 기다렸다가 그 줄을 돌려준다 */
async function untilState(worker: Mounted, state: string, key = 't1') {
  const end = Date.now() + 8000
  for (;;) {
    const row = (await worker.request('sessions.get')).rows.find((r) => r.key === key)
    if (row?.state === state || Date.now() > end) return row
    await pause(50)
  }
}
/** t1 이 승인 대기가 되고, 워커가 그 승인 창을 본 상태까지 만든다. 승인 대기가 된 시각을 돌려준다 */
async function askOn(worker: Mounted, s: ReturnType<typeof waitHost>['s'], state: 'waiting' | 'blocked' = 'waiting') {
  await worker.request('sessions.get')
  const asked = Date.now()
  const before = s.reads.wait.length
  await worker.emit('agent.status.changed', { ...PANE, state, receivedAt: asked })
  s.agents = [agent('t1', state, '배포', asked), s.agents[1]] // Orca 목록도 승인 대기
  await until(() => s.reads.wait.length > before) // 화면을 한 번 다시 읽을 때까지 (승인 창이 떠 있으면 그것을 본다)
  await pause(50) // 읽은 결과가 반영되게
  return asked
}

quick('허용을 눌러 승인 창이 사라지고 일하는 표시가 보이면, Orca 가 아직 승인 대기여도 작업 중으로 바꾼다 (issue #4)', async () => {
  const { h, s } = waitHost()
  const worker = await mount(h)
  await askOn(worker, s)
  await wait() // 미리보기(0.7초 뒤 읽기)가 붙는다
  let row = await untilState(worker, 'waiting')
  assert.equal(row?.state, 'waiting')
  assert.deepEqual(row?.preview, ['Bash command', 'git push origin main', 'Do you want to proceed?'])
  // 허용: 승인 창이 사라지고 도구가 돈다. Orca 는 이벤트를 보내지 않는다
  s.screen = RUN_SCREEN
  const approved = Date.now()
  row = await untilState(worker, 'working')
  assert.equal(row?.state, 'working')
  assert.ok((row?.since ?? 0) >= approved, '작업 중이 된 시각은 알아챈 때')
  assert.equal(row?.preview, undefined)
  // 다시 읽은 목록이 아직 그 승인 대기를 줘도 되돌리지 않는다
  let snap = await worker.request('sessions.refresh')
  assert.equal(snap.rows.find((r) => r.key === 't1')?.state, 'working')
  assert.equal(snap.counts.waiting, 0)
  // 도구가 끝나 Orca 가 작업 중을 알린다: 그대로이고, 그 뒤로는 화면을 더 읽지 않는다
  const since = row?.since
  await worker.emit('agent.status.changed', { ...PANE, state: 'working', receivedAt: Date.now() })
  s.agents = [agent('t1', 'working', '배포', Date.now()), s.agents[1]]
  snap = await worker.request('sessions.get')
  assert.deepEqual([snap.rows.find((r) => r.key === 't1')?.state, snap.rows.find((r) => r.key === 't1')?.since], ['working', since])
  await pause(300) // 돌고 있던 읽기가 끝나게
  const reads = waitReads(h)
  await pause(600)
  assert.equal(waitReads(h), reads)
  await wait()
  assert.equal(alerts(h), 1) // 승인 필요 알림은 처음 한 번
  assert.deepEqual(worker.refusals, [])
})

quick('작업 중으로 바꾼 뒤 승인 창이 다시 뜨거나 Orca 목록이 새 승인 대기를 주면 승인 필요로 되돌린다', async () => {
  const { h, s } = waitHost()
  const worker = await mount(h)
  await askOn(worker, s, 'blocked')
  s.screen = RUN_SCREEN
  let row = await untilState(worker, 'working')
  assert.equal(row?.state, 'working')
  // 같은 턴의 다음 도구가 또 승인을 묻는다 (Orca 는 계속 승인 대기라 새 이벤트가 없다)
  s.screen = ASK_SCREEN
  row = await untilState(worker, 'blocked')
  assert.equal(row?.state, 'blocked') // 처음에 받은 상태(blocked)로 되돌린다
  await wait()
  assert.equal(alerts(h), 2) // 한참 뒤에 다시 뜬 승인은 다시 알린다 (여기서는 간격 0)
  row = await untilState(worker, 'blocked')
  assert.deepEqual(row?.preview, ['Bash command', 'git push origin main', 'Do you want to proceed?'])
  // 또 허용 → 작업 중
  s.screen = RUN_SCREEN
  row = await untilState(worker, 'working')
  assert.equal(row?.state, 'working')
  // 목록이 그 뒤에 시작된 새 승인 대기를 준다 → Orca 를 따른다 (화면은 아직 승인 창을 그리기 전)
  s.agents = [agent('t1', 'waiting', '배포', Date.now() + 500), s.agents[1]]
  const snap = await worker.request('sessions.refresh')
  assert.equal(snap.rows.find((r) => r.key === 't1')?.state, 'waiting')
  // 새 대기에서는 승인 창을 아직 못 봤으므로, 일하는 표시만으로는 바꾸지 않는다
  await pause(800)
  row = await untilState(worker, 'waiting')
  assert.equal(row?.state, 'waiting')
  assert.deepEqual(worker.refusals, [])
})

quick('방금 허용한 직후에 승인 창이 또 뜨면 승인 필요로 되돌리되 알림은 다시 띄우지 않는다', async () => {
  const { h, s } = waitHost()
  const worker = await mount(h)
  await askOn(worker, s)
  s.screen = RUN_SCREEN
  assert.equal((await untilState(worker, 'working'))?.state, 'working')
  s.screen = ASK_SCREEN // 연달아 묻는 다음 승인
  assert.equal((await untilState(worker, 'waiting'))?.state, 'waiting')
  await wait()
  assert.equal(alerts(h), 1)
}, { renotifyAfter: 60_000 })

quick('작업 중으로 바꾼 줄에 Orca 가 같은 승인 대기를 다시 알려도 그대로 두고, 화면에 승인 창이 다시 떴을 때만 되돌린다', async () => {
  const { h, s } = waitHost()
  const worker = await mount(h)
  await askOn(worker, s)
  s.screen = RUN_SCREEN
  const flipped = await untilState(worker, 'working')
  assert.equal(flipped?.state, 'working')
  await pause(1300) // 느린 간격으로 넘어갈 때까지 (이 테스트에서는 1초 뒤부터 60초마다)
  // 허용한 도구가 도는 동안에도 Orca 는 훅이 올 때마다 승인 대기를 그대로 다시 보낸다
  for (let i = 0; i < 3; i++) {
    await worker.emit('agent.status.changed', { ...PANE, state: 'waiting', receivedAt: Date.now() })
    await pause(150)
  }
  let row = await untilState(worker, 'working')
  assert.deepEqual([row?.state, row?.since], ['working', flipped?.since])
  await wait()
  assert.equal(alerts(h), 1)
  // 승인 창이 다시 떴지만 느린 간격이라 아직 읽지 않았다
  s.screen = ASK_SCREEN
  await pause(500)
  assert.equal((await untilState(worker, 'working'))?.state, 'working')
  // Orca 가 승인 대기를 다시 알리면 바로 화면을 봐서 되돌린다
  await worker.emit('agent.status.changed', { ...PANE, state: 'waiting', receivedAt: Date.now() })
  row = await untilState(worker, 'waiting')
  assert.equal(row?.state, 'waiting')
  await wait()
  assert.equal(alerts(h), 2)
  assert.deepEqual(worker.refusals, [])
}, { waitSlowAfter: 1000, waitSlow: 60_000 })

quick('작업 중으로 바꾼 뒤 일하는 표시도 승인 창도 안 보이면, 알림 없이 Orca 가 알려 준 승인 대기로 되돌린다', async () => {
  const { h, s } = waitHost()
  const worker = await mount(h)
  const asked = await askOn(worker, s)
  s.screen = RUN_SCREEN
  assert.equal((await untilState(worker, 'working'))?.state, 'working')
  // 일하는 표시가 사라졌다 (모르는 모양의 창이 떴을 수도 있다). 한 번은 넘어가고 두 번째에 되돌린다
  s.screen = IDLE_SCREEN
  const row = await untilState(worker, 'waiting')
  assert.deepEqual([row?.state, row?.since], ['waiting', asked]) // 같은 대기이므로 시각도 원래대로
  await wait()
  assert.equal(alerts(h), 1)
  // 다시 일하는 표시가 보이면 작업 중으로 (승인 창은 이미 봤다)
  s.screen = RUN_SCREEN
  assert.equal((await untilState(worker, 'working'))?.state, 'working')
  assert.deepEqual(worker.refusals, [])
})

quick('작업 중으로 바꾼 줄에 Orca 가 승인 대기를 다시 알렸는데 일하는 표시가 안 보이면, 한 번만 보고 바로 승인 필요로 되돌린다', async () => {
  const { h, s } = waitHost()
  const worker = await mount(h)
  const asked = await askOn(worker, s)
  s.screen = RUN_SCREEN
  assert.equal((await untilState(worker, 'working'))?.state, 'working')
  await pause(1300) // 느린 간격(여기서는 60초)으로 넘어가, 저절로는 다시 읽지 않는다
  s.screen = IDLE_SCREEN
  await pause(500)
  assert.equal((await untilState(worker, 'working'))?.state, 'working')
  const reads = s.reads.wait.length
  await worker.emit('agent.status.changed', { ...PANE, state: 'waiting', receivedAt: Date.now() })
  const row = await untilState(worker, 'waiting')
  assert.deepEqual([row?.state, row?.since], ['waiting', asked])
  assert.equal(s.reads.wait.length, reads + 1) // 읽기 한 번으로 되돌렸다
  await wait()
  assert.equal(alerts(h), 1)
}, { waitSlowAfter: 1000, waitSlow: 60_000 })

quick('일하는 표시가 안 보여 한 번 더 확인할 때는 느린 간격을 기다리지 않는다', async () => {
  const { h, s } = waitHost()
  const worker = await mount(h)
  await askOn(worker, s)
  s.screen = RUN_SCREEN
  assert.equal((await untilState(worker, 'working'))?.state, 'working')
  await pause(1000) // 느린 간격(여기서는 2.5초마다)으로 넘어간다
  s.screen = IDLE_SCREEN
  const from = Date.now()
  assert.equal((await untilState(worker, 'waiting'))?.state, 'waiting')
  const after = s.reads.wait.filter((at) => at >= from)
  assert.ok(after.length >= 2 && after[1] - after[0] < 1200, '두 번째 읽기는 2.5초를 기다리지 않는다')
  assert.equal(alerts(h), 1)
}, { waitSlowAfter: 800, waitSlow: 2500 })

quick('승인 창을 본 적이 없는 승인 대기는 일하는 표시가 보여도 승인 필요로 두고, 워커가 멈추면 읽기도 멈춘다', async () => {
  // 승인을 터미널이 아닌 곳(Orca 화면 등)에서 받는 대기: 터미널에는 일하는 표시만 보인다
  const { h, s } = waitHost()
  s.screen = RUN_SCREEN
  const worker = await mount(h)
  await askOn(worker, s)
  await until(() => s.reads.wait.length >= 2)
  const row = await untilState(worker, 'waiting')
  assert.equal(row?.state, 'waiting')
  assert.ok(waitReads(h) >= 2, '승인 대기 동안에는 화면을 다시 읽는다')
  await worker.deactivate()
  const reads = waitReads(h)
  await pause(500)
  assert.equal(waitReads(h), reads)
})

quick('옛 화면을 늦게 읽어 온 결과는 버린다 (작업 중으로 바꾼 뒤 도착한 승인 창 화면)', async () => {
  // 미리보기 읽기는 승인 창을 찍어 둔 채 0.6초 늦게 돌아오고, 다시 보기는 지금 화면을 바로 준다
  const { h, s } = waitHost(async (p, screen) => {
    if (p.maxLines !== PREVIEW_LINES) return { lines: screen, truncated: false }
    await pause(600)
    return { lines: ASK_SCREEN, truncated: false }
  })
  const worker = await mount(h)
  await askOn(worker, s) // 다시 보기가 승인 창을 봤다
  await until(() => s.reads.preview.length >= 1) // 미리보기 읽기가 시작됐고, 0.6초 뒤에야 돌아온다
  s.screen = RUN_SCREEN
  assert.equal((await untilState(worker, 'working'))?.state, 'working')
  await pause(900) // 늦은 미리보기 읽기가 돌아온다
  assert.equal((await untilState(worker, 'working'))?.state, 'working')
  await wait()
  assert.equal(alerts(h), 1)
})

quick('화면 다시 보기: 한도에 걸리면 그 바퀴를 멈추고 쉬었다 돌며, 못 읽는 터미널이 있어도 나머지는 본다', async () => {
  let mode: 'ok' | 'limited' | 't1-closed' = 'ok'
  let limited = 0
  const { h, s } = waitHost((p, screen) => {
    if (p.maxLines === WAIT_LINES && mode === 'limited') {
      limited += 1
      throw hostError('rate_limited', '요청이 너무 많습니다', 3000)
    }
    if (p.maxLines === WAIT_LINES && mode === 't1-closed' && p.terminalId === 't1') throw hostError('not_found', '터미널이 없습니다')
    return { lines: screen, truncated: false }
  })
  const worker = await mount(h)
  await worker.request('sessions.get')
  // 두 터미널이 함께 승인 대기
  const asked = Date.now()
  await worker.emit('agent.status.changed', { ...PANE, state: 'waiting', receivedAt: asked })
  await worker.emit('agent.status.changed', { ...PANE2, state: 'waiting', receivedAt: asked })
  s.agents = [agent('t1', 'waiting', '배포', asked), agent('t2', 'waiting', '빌드', asked)]
  await wait() // 둘 다 승인 창을 봤고, 미리보기 읽기도 끝났다 (미리보기 읽기도 화면을 보므로 끝난 뒤에 화면을 바꾼다)
  await pause(400)
  // 둘 다 허용했지만 Orca 가 호출을 거절한다: 첫 터미널에서 멈추고(두 번째는 부르지 않음) 3초 쉰다
  s.screen = RUN_SCREEN
  mode = 'limited'
  await pause(900)
  assert.equal(limited, 1)
  assert.equal((await untilState(worker, 'waiting', 't1'))?.state, 'waiting')
  // t1 은 닫혀서 못 읽고 t2 는 읽힌다 → t2 만 작업 중
  mode = 't1-closed'
  assert.equal((await untilState(worker, 'working', 't2'))?.state, 'working')
  assert.equal((await untilState(worker, 'waiting', 't1'))?.state, 'waiting')
  // 다시 읽히면 t1 도 따라온다
  mode = 'ok'
  assert.equal((await untilState(worker, 'working', 't1'))?.state, 'working')
  assert.deepEqual(worker.refusals, [])
})

quick('오래 이어진 승인 대기는 화면을 드물게 읽는다', async () => {
  const { h, s } = waitHost()
  const worker = await mount(h)
  await askOn(worker, s)
  await until(() => s.reads.wait.length >= 2) // 처음에는 짧은 간격으로 읽는다
  assert.ok(waitReads(h) >= 2)
  await pause(1300) // 1.2초가 지나면 느린 간격(여기서는 60초)으로 바뀐다
  const reads = waitReads(h)
  await pause(700)
  assert.equal(waitReads(h), reads)
  assert.equal((await untilState(worker, 'waiting'))?.state, 'waiting')
}, { waitCheck: 100, waitSlowAfter: 1200, waitSlow: 60_000 })

test('워크스페이스 변경 이벤트가 몰려도 다시 읽기는 한 번, 저장은 바뀔 때만', async () => {
  const h = host([agent('t1', 'working', 'a')])
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  const before = paramsOf(h, 'workspace.list').length
  for (let i = 0; i < 10; i++) await worker.emit('workspace.changed', { context: null })
  for (let i = 0; i < 5; i++) await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', terminalId: 't1', state: 'working', receivedAt: T0 + 2000 + i })
  await wait()
  await worker.request('sessions.get')
  assert.equal(paramsOf(h, 'workspace.list').length - before, 1)
  assert.equal(paramsOf(h, 'storage.set').length, 0) // 완료 확인 표시가 바뀐 적 없음
  await worker.deactivate()
})

test('채팅 창만 있는 워크스페이스(터미널 0개)의 에이전트도 목록에 남는다', async () => {
  const ws = {
    workspaces: [
      // 채팅 창만 쓰는 워크스페이스: 터미널은 0개지만 쉬는 중은 아니다
      { id: 'wc', kind: 'worktree', name: 'n2', path: '/c', branch: 'main', hostId: 'local', status: { state: 'done', unread: false, terminalCount: 0, lastActivityAt: 1 } },
      // 실제 Orca 는 채팅 창만 있는 워크스페이스를 inactive·터미널 0개로 보낸다 (빈 워크스페이스와 같다)
      { id: 'wi', kind: 'folder', name: 'quiet', path: '/q', branch: null, hostId: 'local', status: { state: 'inactive', unread: false, terminalCount: 0, lastActivityAt: null } },
      { id: 'we', kind: 'folder', name: 'empty', path: '/e', branch: null, hostId: 'local', status: { state: 'inactive', unread: false, terminalCount: 0, lastActivityAt: null } }
    ],
    truncated: false
  }
  const chatIn = (id: string) => ({ terminalId: null, title: null, agent: 'claude', state: 'working', stateStartedAt: Date.now(), sessionId: `sess-${id}` })
  const h = mockHost({
    results: {
      'workspace.list': ws,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'wc' ? [chatIn('c')] : p?.workspaceId === 'wi' ? [chatIn('i')] : [] }),
      'agent.listSessions': { sessions: [], truncated: false }
    }
  })
  const worker = await mountWorker(main, { host: h })
  const reads = (id: string) => paramsOf(h, 'agents.list').filter((p) => p?.workspaceId === id).length
  // 처음 다시 읽기는 쉬는 워크스페이스까지 모두 훑는다
  let snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => r.key).sort(), ['s:sess-c', 's:sess-i'])
  // 2분 안의 다시 읽기: 줄이 있는 쉬는 워크스페이스(wi)는 계속 읽어 줄을 지키고, 빈 곳(we)은 건너뛴다
  const [wiBefore, weBefore] = [reads('wi'), reads('we')]
  snap = await worker.request('sessions.refresh')
  assert.deepEqual(snap.rows.map((r) => r.key).sort(), ['s:sess-c', 's:sess-i'])
  assert.equal(reads('wi'), wiBefore + 1)
  assert.equal(reads('we'), weBefore)
  await worker.deactivate()
})

test('탭 제목이 "Claude Code" 기본값인 터미널은 세션 기록 제목으로, 기록도 없으면 비워 둔다', async () => {
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({
        agents: p?.workspaceId === 'w1'
          ? [
              { ...agent('t1', 'working', '✳ Claude Code', 1), sessionId: 'sess-1' },
              { ...agent('t2', 'blocked', 'Claude Code', 2), sessionId: 'sess-2' },
              { ...agent('t3', 'working', '⠋ 결제 리팩터링', 3), sessionId: 'sess-3' },
              // Orca 탭 기본 이름. 이 세션은 전체 최근 기록(200개)에서 밀려나 워크스페이스별 기록에만 있다
              { ...agent('t4', 'working', 'Terminal 3', 4), sessionId: 'sess-4' }
            ]
          : []
      }),
      'agent.listSessions': (p: { workspaceId?: string }) => ({
        sessions: [
          { sessionId: 'sess-1', agent: 'claude', title: '결제 버그 수정\n둘째 줄', workspaceId: 'w1', hostId: 'local', branch: null, createdAt: 1, updatedAt: 2, messageCount: 3, totalTokens: 4, running: true },
          { sessionId: 'sess-3', agent: 'claude', title: '기록 제목 (탭 제목이 좋으면 안 씀)', workspaceId: 'w1', hostId: 'local', branch: null, createdAt: 1, updatedAt: 2, messageCount: 3, totalTokens: 4, running: true },
          ...(p?.workspaceId === 'w1'
            ? [{ sessionId: 'sess-4', agent: 'claude', title: '오래된 세션', workspaceId: 'w1', hostId: 'local', branch: null, createdAt: 1, updatedAt: 2, messageCount: 3, totalTokens: 4, running: true }]
            : [])
        ],
        truncated: false
      })
    }
  })
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await wait()
  const snap = await worker.request('sessions.get')
  const title = (k: string) => snap.rows.find((r) => r.key === k)?.title
  assert.equal(title('t1'), '결제 버그 수정')
  assert.equal(title('t2'), '') // 패널이 에이전트 이름으로 채운다 (displayTitle)
  assert.equal(title('t3'), '⠋ 결제 리팩터링')
  assert.equal(title('t4'), '오래된 세션')
  await worker.deactivate()
})

test('채팅 창 에이전트는 세션 기록의 제목으로, 승인 대기 터미널은 마지막 줄 미리보기를 붙인다', async () => {
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({
        agents: p?.workspaceId === 'w1'
          ? [
              { terminalId: null, title: 'claude', agent: 'claude', state: 'working', stateStartedAt: 1, sessionId: 'sess-1' },
              { ...agent('t9', 'blocked', '배포 승인', 5), sessionId: 'sess-9' }
            ]
          : []
      }),
      'agent.listSessions': {
        sessions: [
          { sessionId: 'sess-1', agent: 'claude', title: '룩앤미 플러그인 작업\n두 번째 줄은 제목에 안 들어감', workspaceId: 'w1', hostId: 'local', branch: null, createdAt: 1, updatedAt: 2, messageCount: 3, totalTokens: 4, running: true },
          { sessionId: 'sess-9', agent: 'claude', title: '기록 제목 (터미널 줄에는 쓰지 않음)', workspaceId: 'w1', hostId: 'local', branch: null, createdAt: 1, updatedAt: 2, messageCount: 3, totalTokens: 4, running: true }
        ],
        truncated: false
      },
      'terminal.read': { lines: ['│ Do you want to proceed? │', '│ ❯ 1. Yes │', '╰───╯'], truncated: false }
    }
  })
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await wait()
  const snap = await worker.request('sessions.get')
  // 실제 Orca 는 undefined 값이 든 응답을 거절한다 (가짜 Orca 는 통과시키므로 여기서 막는다)
  for (const r of snap.rows) assert.ok(!(Object.values(r) as unknown[]).includes(undefined), `undefined 필드: ${r.key}`)
  const chat = snap.rows.find((r) => r.key === 's:sess-1')
  assert.equal(chat?.chat, true)
  assert.equal(chat?.title, '룩앤미 플러그인 작업')
  assert.deepEqual(snap.rows.find((r) => r.key === 't9')?.preview, ['Do you want to proceed?'])
  assert.equal(snap.rows.find((r) => r.key === 't9')?.title, '배포 승인')
  const previewReads = () => paramsOf(h, 'terminal.read').filter((p) => p.maxLines === PREVIEW_LINES).length
  assert.equal(previewReads(), 1) // 같은 승인 대기의 미리보기는 한 번만 읽는다
  await worker.request('sessions.refresh')
  assert.equal(previewReads(), 1)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('미리보기: 한도에 걸리면 기다렸다 다시 읽고, 질문이 안 보이면 한 번 더 읽는다', async () => {
  let reads = 0
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [agent('t1', 'blocked', '승인', 5)] : [] }),
      'terminal.read': (p: { maxLines?: number }) => {
        // 미리보기 읽기만 센다. 승인 대기 화면 다시 보기(3초마다)는 따로 돈다
        if (p?.maxLines !== PREVIEW_LINES) return { lines: ['Do you want to proceed?', '❯ 1. Yes'], truncated: false }
        reads += 1
        if (reads === 1) throw hostError('rate_limited', '요청이 너무 많습니다', 100)
        if (reads === 2) return { lines: ['⏺ 도구 실행 중'], truncated: false } // 승인 창이 아직 안 그려짐
        return { lines: ['git push origin main', 'Do you want to proceed?', '❯ 1. Yes'], truncated: false }
      }
    }
  })
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  for (let i = 0; i < 4 && reads < 3; i++) await wait()
  await wait()
  const snap = await worker.request('sessions.get')
  assert.equal(reads, 3)
  assert.deepEqual(snap.rows[0].preview, ['git push origin main', 'Do you want to proceed?'])
  await worker.request('sessions.refresh')
  await wait()
  assert.equal(reads, 3) // 질문을 찾았으면 더 읽지 않는다
  await worker.deactivate()
})

test('× 로 지운 완료는 목록에서 빠지고 다시 일하면 돌아오며, 보관 기간이 지난 완료는 빠진다', async () => {
  const DAY = 86_400_000
  let agents = [agent('t1', 'done', '방금 끝남', Date.now()), agent('t2', 'done', '8일 전 끝남', Date.now() - 8 * DAY), agent('t3', 'waiting', '오래된 승인', Date.now() - 30 * DAY)]
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? agents : [] })
    },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  let snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => r.key).sort(), ['t1', 't3']) // 7일 지난 완료(t2)는 빠짐, 승인 대기는 남음
  await worker.request('session.hide', { key: 't1' })
  snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => r.key), ['t3'])
  assert.equal(snap.counts.all, 1)
  assert.ok((h.data().storage.hidden as Record<string, number>).t1 > 0)
  // 승인 대기는 지울 수 없다
  await worker.request('session.hide', { key: 't3' })
  assert.equal((await worker.request('sessions.get')).rows.length, 1)
  // 다시 일하면 다시 보인다
  agents = [agent('t1', 'working', '다시 일함', Date.now()), agents[1], agents[2]]
  snap = await worker.request('sessions.refresh')
  assert.deepEqual(snap.rows.map((r) => r.key).sort(), ['t1', 't3'])
  await worker.deactivate()
})

test('× 로 지운 완료는 워커가 다시 시작돼도 숨겨진 채로 남는다', async () => {
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [agent('t1', 'done', '끝', T0 - 60_000), agent('t2', 'done', '다른 것', T0)] : [] })
    },
    storage: { ...KO, hidden: { t1: T0 - 60_000 } }
  })
  const worker = await mountWorker(main, { host: h })
  const snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => r.key), ['t2'])
  assert.ok('t1' in (h.data().storage.hidden as Record<string, number>))
  await worker.deactivate()
})

/** 꺼져 있다가 다시 시작한 워커: 저장해 둔 표시(storage)와, 그때 Orca 가 알려 주는 세션 하나로 띄운다 */
const restarted = async (now: ReturnType<typeof agent> | ReturnType<typeof agent>[], storage: Record<string, unknown>) => {
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [now].flat() : [] })
    },
    storage: { ...KO, ...storage }
  })
  const worker = await mountWorker(main, { host: h })
  const snap = await worker.request('sessions.get')
  await worker.deactivate()
  return {
    snap,
    stored: h.data().storage as { hidden?: Record<string, number>; dismissed?: Record<string, number>; stopped?: Record<string, number> },
    /** 저장소에 쓴 key 들 (쓴 순서대로) */
    wrote: paramsOf(h, 'storage.set').map((p) => p.key as string)
  }
}

test('× 로 지운 세션이 워커가 꺼져 있던 사이 다시 일하는 중이면, 다시 시작한 뒤 보인다', async () => {
  const { snap, stored } = await restarted(agent('t1', 'working', '다시 일함', T0), { hidden: { t1: T0 - 60_000 } })
  assert.deepEqual(snap.rows.map((r) => r.key), ['t1'])
  assert.deepEqual(stored.hidden, {})
})

test('× 로 지운 세션이 워커가 꺼져 있던 사이 승인을 기다리게 됐으면, 다시 시작한 뒤 승인 필요로 보인다', async () => {
  const { snap } = await restarted(agent('t1', 'waiting', '허용할까요', T0), { hidden: { t1: T0 - 60_000 } })
  assert.deepEqual(snap.rows.map((r) => r.key), ['t1'])
  assert.equal(snap.counts.waiting, 1)
})

test('× 로 지운 세션이 워커가 꺼져 있던 사이 새로 끝났으면(지운 뒤의 완료), 다시 시작한 뒤 완료로 보인다', async () => {
  const { snap, stored } = await restarted(agent('t1', 'done', '새로 끝남', T0), { hidden: { t1: T0 - 60_000 } })
  assert.deepEqual(snap.rows.map((r) => r.key), ['t1'])
  assert.equal(snap.counts.done, 1)
  assert.deepEqual(stored.hidden, {})
})

test('확인한 세션이 워커가 꺼져 있던 사이 새로 끝났으면(확인한 뒤의 완료), 다시 시작한 뒤 완료로 보인다', async () => {
  const { snap, stored } = await restarted(agent('t1', 'done', '새로 끝남', T0), { dismissed: { t1: T0 - 60_000 } })
  assert.deepEqual([snap.counts.done, snap.counts.idle], [1, 0])
  assert.deepEqual(stored.dismissed, {})
})

test('확인한 세션이 그대로면(확인하기 전의 완료), 다시 시작한 뒤에도 확인함이다', async () => {
  const { snap, stored, wrote } = await restarted(agent('t1', 'done', '그대로', T0 - 60_000), { dismissed: { t1: T0 } })
  assert.deepEqual([snap.counts.done, snap.counts.idle], [0, 1])
  assert.deepEqual(stored.dismissed, { t1: T0 })
  assert.deepEqual(wrote, []) // 바뀐 것이 없으면 다시 쓰지 않는다
})

test('표시한 뒤 달라진 게 없으면, Orca 목록의 완료 시각이 이벤트로 들은 시각보다 조금 늦어도 × 와 확인함이 남는다', async () => {
  // 원격(SSH) 세션은 완료 시각을 그쪽 시계로 적어, 이 컴퓨터가 이벤트를 받은 시각과 어긋날 수 있다 → 표시한 시각을 기준으로 가린다
  const heard = Date.now() - 10_000
  const agents = [agent('t1', 'working', '원격 작업 1', heard - 60_000), agent('t2', 'working', '원격 작업 2', heard - 60_000)]
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? agents : [] })
    },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  for (const [paneKey, terminalId] of [['p1', 't1'], ['p2', 't2']]) {
    await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey, terminalId, state: 'done', receivedAt: heard })
  }
  await worker.request('session.hide', { key: 't1' })
  await worker.request('session.dismiss', { key: 't2' })
  const saved = JSON.parse(JSON.stringify(h.data().storage)) as Record<string, unknown>
  await worker.deactivate()
  const { snap } = await restarted([agent('t1', 'done', '원격 작업 1', heard + 3_000), agent('t2', 'done', '원격 작업 2', heard + 3_000)], saved)
  assert.deepEqual(snap.rows.map((r) => r.key), ['t2'])
  assert.deepEqual([snap.counts.done, snap.counts.idle], [0, 1])
})

test('완료 시각을 앞선 시계로 적는 원격 세션: 끝나자마자 표시해도, 한 번 다시 읽은 뒤에는 재시작해도 × 와 확인함이 남는다', async () => {
  const ahead = Date.now() + 60_000 // 원격 호스트 시계가 1분 빠르다 → 목록의 완료 시각이 표시한 시각보다 뒤다
  let agents = [agent('t1', 'working', '원격 작업 1', T0 - 60_000), agent('t2', 'working', '원격 작업 2', T0 - 60_000)]
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? agents : [] })
    },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  for (const [paneKey, terminalId] of [['p1', 't1'], ['p2', 't2']]) {
    await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey, terminalId, state: 'done', receivedAt: Date.now() })
  }
  await worker.request('session.hide', { key: 't1' })
  await worker.request('session.dismiss', { key: 't2' })
  agents = [agent('t1', 'done', '원격 작업 1', ahead), agent('t2', 'done', '원격 작업 2', ahead)]
  await worker.request('sessions.refresh') // 목록이 같은 완료를 알려 준다 → 표시 시각을 그 완료 시각에 맞춰 둔다
  const saved = JSON.parse(JSON.stringify(h.data().storage)) as Record<string, unknown>
  await worker.deactivate()
  const { snap } = await restarted(agents, saved)
  assert.deepEqual(snap.rows.map((r) => r.key), ['t2'])
  assert.deepEqual([snap.counts.done, snap.counts.idle], [0, 1])
})

test('완료 시각을 앞선 시계로 적는 원격 세션: 목록으로 알게 된 완료를 표시하고 곧바로 재시작해도 × 와 확인함이 남는다', async () => {
  const ahead = Date.now() + 60_000
  const agents = [agent('t1', 'done', '원격 작업 1', ahead), agent('t2', 'done', '원격 작업 2', ahead)]
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? agents : [] })
    },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await worker.request('session.hide', { key: 't1' })
  await worker.request('session.dismiss', { key: 't2' })
  const saved = JSON.parse(JSON.stringify(h.data().storage)) as Record<string, unknown>
  await worker.deactivate()
  const { snap } = await restarted(agents, saved)
  assert.deepEqual(snap.rows.map((r) => r.key), ['t2'])
  assert.deepEqual([snap.counts.done, snap.counts.idle], [0, 1])
})

test('이번 실행에서 한 표시는 버리지 않는다: 이벤트로 먼저 알게 된 완료(앞선 시계)를 표시한 뒤 목록에 처음 나오면, 표시 시각을 그 완료 시각으로 올려 둔다', async () => {
  let agents = [agent('t1', 'working', '다른 작업')]
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? agents : [] })
    },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  // 방금 생긴 세션 두 개가 끝났다는 이벤트가 목록보다 먼저 온다
  for (const [paneKey, terminalId] of [['p8', 't8'], ['p9', 't9']]) {
    await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey, terminalId, state: 'done', receivedAt: Date.now() })
  }
  await worker.request('session.hide', { key: 't8' })
  await worker.request('session.dismiss', { key: 't9' })
  const ahead = Date.now() + 60_000
  agents = [agents[0], agent('t8', 'done', '원격 작업 8', ahead), agent('t9', 'done', '원격 작업 9', ahead)]
  const snap = await worker.request('sessions.refresh')
  assert.deepEqual(snap.rows.map((r) => r.key).sort(), ['t1', 't9'])
  assert.deepEqual([snap.counts.done, snap.counts.idle], [0, 1])
  const stored = h.data().storage as { dismissed: Record<string, number>; hidden: Record<string, number> }
  assert.deepEqual([stored.hidden.t8, stored.dismissed.t9], [ahead, ahead])
  await worker.deactivate()
})

test('다시 시작한 첫 바퀴에 못 읽은 쉬는 워크스페이스는 다음 바퀴에 다시 읽고, 그 세션의 확인함·× 표시를 그대로 따른다', async () => {
  let fail = true
  const chat = (id: string) => ({ terminalId: null, title: null, agent: 'claude', state: 'done', stateStartedAt: T0 - 60_000, sessionId: id })
  const h = mockHost({
    results: {
      'workspace.list': WS, // w2 는 쉬는(inactive·터미널 0개) 워크스페이스: 채팅 창만 있는 워크스페이스가 이렇게 보인다
      'agents.list': (p: { workspaceId?: string }) => {
        if (p?.workspaceId !== 'w2') return { agents: [agent('t1', 'working', 'a')] }
        if (fail) throw hostError('rate_limited', '요청이 너무 많습니다', 500)
        return { agents: [chat('c1'), chat('c2')] }
      },
      'agent.listSessions': { sessions: [], truncated: false }
    },
    storage: { ...KO, dismissed: { 's:c1': T0 }, hidden: { 's:c2': T0 } }
  })
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get') // 첫 바퀴: w2 를 못 읽었다
  fail = false
  // 둘째 바퀴: 쉬는 워크스페이스를 모두 읽는 때(2분마다)가 아니어도 못 읽었던 w2 는 다시 읽는다
  const snap = await worker.request('sessions.refresh')
  assert.deepEqual(snap.rows.map((r) => r.key + ':' + r.dismissed).sort(), ['s:c1:true', 't1:false']) // s:c2 는 지운 채로
  const stored = h.data().storage as { dismissed: Record<string, number>; hidden: Record<string, number> }
  assert.deepEqual(Object.keys(stored.dismissed), ['s:c1'])
  assert.deepEqual(Object.keys(stored.hidden), ['s:c2'])
  await worker.deactivate()
})

test('저장해 둔 표시를 다 읽기 전에 온 이벤트는 그 표시를 지우지 않는다 (읽은 뒤에 처리한다)', async () => {
  let open!: () => void
  const gate = new Promise<void>((r) => { open = r })
  const stored = { ...KO, dismissed: { t1: T0 }, hidden: { t2: T0 } }
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({
        agents: p?.workspaceId === 'w1' ? [agent('t1', 'done', '확인한 것', T0 - 60_000), agent('t2', 'done', '지운 것', T0 - 60_000), agent('t3', 'working', '일하는 중')] : []
      }),
      // 저장소 읽기가 늦게 끝난다 (워커가 막 떴을 때는 첫 이벤트가 이 읽기보다 먼저 올 수 있다)
      'storage.get': async (p: { key: string }) => {
        await gate
        return { value: (stored as Record<string, unknown>)[p.key] ?? null }
      }
    },
    storage: stored
  })
  const worker = await mountWorker(main, { host: h })
  // 이벤트는 emit 을 부르는 즉시 전달된다. emit 은 진행 중인 호스트 호출(막아 둔 저장소 읽기)까지 기다리므로 읽기를 풀어 준 뒤에 기다린다
  const early = [
    worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p3', terminalId: 't3', state: 'working', receivedAt: Date.now() }),
    worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', terminalId: 't1', state: 'done', receivedAt: Date.now() })
  ]
  open()
  await Promise.all(early)
  const snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => r.key + ':' + r.dismissed).sort(), ['t1:true', 't3:false']) // t2 는 지운 채로
  const now = h.data().storage as { dismissed: Record<string, number>; hidden: Record<string, number> }
  assert.deepEqual(Object.keys(now.dismissed), ['t1'])
  assert.deepEqual(Object.keys(now.hidden), ['t2'])
  await worker.deactivate()
})

test('저장값 하나를 못 읽어도 나머지 저장값을 다 읽은 뒤에 목록을 맞춘다 (늦게 읽힌 확인 표시가 지워지지 않는다)', async () => {
  let open!: () => void
  const gate = new Promise<void>((r) => { open = r })
  const stored = { dismissed: { t1: T0 } }
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [agent('t1', 'done', '확인한 것', T0 - 60_000)] : [] }),
      'storage.get': async (p: { key: string }) => {
        if (p.key === 'locale') throw hostError('internal', '저장소를 읽지 못했습니다')
        await gate // 확인 표시는 늦게 읽힌다
        return { value: (stored as Record<string, unknown>)[p.key] ?? null }
      }
    },
    storage: stored
  })
  const worker = await mountWorker(main, { host: h })
  const first = worker.request('sessions.get')
  await new Promise((r) => setTimeout(r, 30)) // 못 읽은 것만 보고 넘어갔다면 이 사이에 목록을 이미 맞췄다
  open()
  await first
  const snap = await worker.request('sessions.get')
  assert.deepEqual([snap.counts.done, snap.counts.idle], [0, 1])
  assert.deepEqual(Object.keys((h.data().storage as { dismissed: Record<string, number> }).dismissed), ['t1'])
  await worker.deactivate()
})

test('막 시작해 목록을 아직 못 읽은 때 온 확인·× 요청은, 읽은 뒤에 처리한다', async () => {
  let open!: () => void
  const gate = new Promise<void>((r) => { open = r })
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': async (p: { workspaceId?: string }) => {
        await gate
        return { agents: p?.workspaceId === 'w1' ? [agent('t1', 'done', '확인할 것', T0 - 60_000), agent('t2', 'done', '지울 것', T0 - 60_000)] : [] }
      }
    },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  // 패널은 워커가 다시 시작돼도 떠 있을 수 있다 (업데이트 직후 등): 예전 목록을 보고 누른 요청이 목록보다 먼저 온다
  const early = [worker.request('session.dismiss', { key: 't1' }), worker.request('session.hide', { key: 't2' })]
  await new Promise((r) => setTimeout(r, 20)) // 요청은 이미 워커에 닿았다
  open()
  await Promise.all(early)
  const snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => r.key + ':' + r.dismissed), ['t1:true'])
  const stored = h.data().storage as { dismissed: Record<string, number>; hidden: Record<string, number> }
  assert.deepEqual(Object.keys(stored.dismissed), ['t1'])
  assert.deepEqual(Object.keys(stored.hidden), ['t2'])
  await worker.deactivate()
})

test('다시 시작한 뒤 이벤트가 목록보다 먼저 와도, 확인한 뒤에 새로 끝난 세션은 완료로 보인다', async () => {
  let open!: () => void
  const gate = new Promise<void>((r) => { open = r })
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': async (p: { workspaceId?: string }) => {
        await gate
        return { agents: p?.workspaceId === 'w1' ? [agent('t1', 'done', '새로 끝남', T0)] : [] }
      }
    },
    storage: { ...KO, dismissed: { t1: T0 - 60_000 } }
  })
  const worker = await mountWorker(main, { host: h })
  await new Promise((r) => setTimeout(r, 20)) // 저장소는 다 읽었고 목록을 기다리는 중
  const early = worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p1', terminalId: 't1', state: 'done', receivedAt: Date.now() })
  open()
  await early
  const snap = await worker.request('sessions.get')
  assert.deepEqual([snap.counts.done, snap.counts.idle], [1, 0])
  await worker.deactivate()
})

test('0.12.0 까지의 저장값에서 올라올 때: × 에 적힌 시각이 Orca 목록의 완료 시각보다 일러도, 그때까지 끝난 세션의 × 와 확인함은 남는다', async () => {
  // 옛 형식: 확인함은 key 배열(시각 없음), × 는 그 완료를 처음 안 시각 (이벤트로 들은 시각이면 목록의 완료 시각과 다를 수 있다)
  const heard = T0 - 60_000
  const { snap, stored } = await restarted(
    [agent('t1', 'done', '지운 것', heard + 3000), agent('t2', 'done', '확인한 것', heard + 3000)],
    { dismissed: ['t2'], hidden: { t1: heard } }
  )
  assert.deepEqual(snap.rows.map((r) => r.key), ['t2'])
  assert.deepEqual([snap.counts.done, snap.counts.idle], [0, 1])
  assert.ok((stored.hidden?.t1 ?? 0) >= T0) // 읽은 때를 표시한 시각으로 다시 적는다
})

test('보관 기간: 음수는 0 처럼 계속 보관, 소수는 내림', async () => {
  const DAY = 86_400_000
  const run = async (keepDays: number, ageDays: number) => {
    const h = mockHost({
      results: {
        'workspace.list': WS,
        'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [agent('t1', 'done', 'x', T0 - ageDays * DAY)] : [] })
      },
      settings: { keepDays }
    })
    const worker = await mountWorker(main, { host: h })
    const n = (await worker.request('sessions.get')).rows.length
    await worker.deactivate()
    return n
  }
  assert.equal(await run(-3, 100), 1)
  assert.equal(await run(1.9, 1.5), 0) // 1.9 → 1일
})

test('보관 기간 0 이면 오래된 완료도 남는다', async () => {
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [agent('t1', 'done', '오래됨', 1)] : [] })
    },
    settings: { keepDays: 0 }
  })
  const worker = await mountWorker(main, { host: h })
  assert.equal((await worker.request('sessions.get')).rows.length, 1)
  await worker.deactivate()
})

test('언어: 패널이 알려 준 언어로 상태 표시줄·알림·명령 문구를 바꾸고 저장한다', async () => {
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [agent('t1', 'waiting', 'Deploy', 5)] : [] }),
      'terminal.focus': { focused: true },
      'terminal.read': { lines: [], truncated: false }
    },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await worker.request('panel.locale', { locale: 'ja-JP' })
  await wait()
  assert.equal(paramsOf(h, 'statusBar.update').at(-1).text, '承認待ち: Deploy')
  assert.equal(h.data().storage.locale, 'ja-JP')
  assert.equal(await worker.command('looknmedam.nextWaiting'), '移動しました: Deploy')
  await worker.request('panel.locale', { locale: 'en-US' })
  await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p2', terminalId: 't2', title: 'Push', state: 'blocked', receivedAt: Date.now() })
  await wait()
  assert.equal(paramsOf(h, 'notifications.show').at(-1).title, 'Needs approval — my-app')
  await worker.deactivate()
})

test('언어: 재시작 직후 패널이 알려 준 언어가 저장된 옛 언어보다 앞선다', async () => {
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [agent('t1', 'waiting', 'Deploy', 5)] : [] }),
      'terminal.read': { lines: [], truncated: false }
    },
    storage: { locale: 'ko-KR' }
  })
  const worker = await mountWorker(main, { host: h })
  // 첫 목록을 받기 전에 패널이 먼저 언어를 알려 준다
  await worker.request('panel.locale', { locale: 'en-US' })
  await worker.request('sessions.get')
  await wait()
  assert.equal(paramsOf(h, 'statusBar.update').at(-1).text, 'Approval: Deploy')
  assert.equal(h.data().storage.locale, 'en-US')
  await worker.deactivate()
})

// ── 멈춤: 실패·중단으로 끝난 턴 (issue #3) ───────────────────────────────
// Orca 는 토큰 소진 같은 실패로 턴이 끝나도 상태는 done 으로 두고, 어떻게 끝났는지는 이벤트의 mainAgent.outcome 에 싣는다
type Outcome = 'success' | 'failure' | 'cancellation' | 'superseded' | 'interruption' | 'unconfirmed'
const ended = (outcome: Outcome, at: number) => ({ state: 'done' as const, outcome, stateStartedAt: at })
const pane = (n: number) => ({ workspaceId: 'w1', workspaceListId: 'w1', paneKey: 'p' + n, terminalId: 't' + n })
/** 저장소에 적어 둔 멈춤 표시 (줄 키 → 시각) */
const stoppedIn = (h: MockHost) => h.data().storage.stopped as Record<string, number> | undefined

test('실패로 끝난 턴(토큰 소진 등)은 완료가 아니라 멈춤으로 보이고, 승인 알림 설정을 따라 알린다 (issue #3)', async () => {
  const h = host([agent('t1', 'working', '긴 작업')]) // 승인 알림 켜짐, 완료 알림 꺼짐
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await worker.emit('agent.status.changed', { ...pane(1), state: 'done', receivedAt: T0 + 60_000, mainAgent: ended('failure', T0 + 60_000) })
  const snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => [r.key, r.state, r.stopped]), [['t1', 'done', true]])
  assert.deepEqual(snap.counts, { all: 1, waiting: 0, stopped: 1, done: 0, working: 0, idle: 0 })
  await wait()
  assert.deepEqual(paramsOf(h, 'notifications.show').map((p) => p.title), ['멈춤 — my-app']) // 완료 알림은 꺼져 있어도 멈춤은 알린다
  const bar = paramsOf(h, 'statusBar.update').at(-1)
  assert.deepEqual([bar.text, bar.tone, bar.icon], ['멈춤 1', 'danger', 'error'])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('멈춤은 실패·중단일 때만: 사람이 멈춘 것·성공·판정이 없는 옛 Orca 의 완료는 완료다', async () => {
  const outcomes: Outcome[] = ['failure', 'interruption', 'cancellation', 'superseded', 'unconfirmed', 'success']
  const h = host([...outcomes.map((o, i) => agent('t' + i, 'working', o)), agent('t9', 'working', 'old-host')])
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  for (const [i, outcome] of outcomes.entries()) {
    await worker.emit('agent.status.changed', { ...pane(i), state: 'done', receivedAt: T0 + 1000 + i, mainAgent: ended(outcome, T0 + 1000 + i) })
  }
  await worker.emit('agent.status.changed', { ...pane(9), state: 'done', receivedAt: T0 + 2000 })
  const snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.filter((r) => r.stopped).map((r) => r.title), ['failure', 'interruption'])
  assert.deepEqual([snap.counts.stopped, snap.counts.done], [2, 5])
  assert.deepEqual(Object.keys(stoppedIn(h) ?? {}).sort(), ['t0', 't1'])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('메인 에이전트가 실패해도 서브에이전트가 도는 동안은 작업 중이고, 다 끝나면 멈춤이 된다', async () => {
  const h = host([agent('t1', 'working', '코드 리뷰')])
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  const lead = ended('failure', T0 + 60_000)
  await worker.emit('agent.status.changed', { ...pane(1), state: 'working', receivedAt: T0 + 60_000, mainAgent: lead })
  let snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => [r.state, !!r.stopped]), [['working', false]])
  assert.equal(stoppedIn(h)?.t1, undefined)
  await wait()
  assert.equal(paramsOf(h, 'notifications.show').length, 0)
  await worker.emit('agent.status.changed', { ...pane(1), state: 'done', receivedAt: T0 + 300_000, mainAgent: lead })
  snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => [r.state, !!r.stopped]), [['done', true]])
  // 같은 완료에 머무는 동안 판정이 실리지 않은 이벤트가 또 와도 멈춤은 그대로다
  await worker.emit('agent.status.changed', { ...pane(1), state: 'done', receivedAt: T0 + 301_000, mainAgent: { state: 'done', stateStartedAt: T0 + 60_000 } })
  await worker.emit('agent.status.changed', { ...pane(1), state: 'done', receivedAt: T0 + 302_000 })
  snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => [r.state, !!r.stopped]), [['done', true]])
  await wait()
  assert.deepEqual(paramsOf(h, 'notifications.show').map((p) => p.title), ['멈춤 — my-app'])
  await worker.deactivate()
})

test('멈춤은 목록을 다시 읽어도 남고(agents.list 에는 판정이 없다), 다시 일하면 풀린다', async () => {
  const heard = Date.now()
  const agents = [agent('t1', 'working', '긴 작업', heard - 60_000)]
  const h = host(agents)
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await worker.emit('agent.status.changed', { ...pane(1), state: 'done', receivedAt: heard, mainAgent: ended('failure', heard) })
  // 목록이 적은 완료 시각이 이벤트를 받은 시각보다 늦어도(원격 세션은 그쪽 시계로 적는다) 같은 완료다.
  // 차이는 넉넉히 둔다: 실행이 느려도 이 컴퓨터의 시계가 그 시각을 넘지 않게
  agents[0] = agent('t1', 'done', '긴 작업', heard + 60_000)
  let snap = await worker.request('sessions.refresh')
  assert.deepEqual(snap.rows.map((r) => [r.state, !!r.stopped]), [['done', true]])
  assert.deepEqual(stoppedIn(h), { t1: heard + 60_000 }) // 적어 둔 시각도 그 완료 시각으로 올린다 (다시 시작했을 때 같은 완료로 알아보게)
  // 다시 일하면 풀리고, 이번에 잘 끝나면 완료다
  await worker.emit('agent.status.changed', { ...pane(1), state: 'working', receivedAt: heard + 65_000, mainAgent: { state: 'working', stateStartedAt: heard + 65_000 } })
  snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => [r.state, !!r.stopped]), [['working', false]])
  assert.deepEqual(stoppedIn(h), {})
  await worker.emit('agent.status.changed', { ...pane(1), state: 'done', receivedAt: heard + 69_000, mainAgent: ended('success', heard + 69_000) })
  snap = await worker.request('sessions.get')
  assert.deepEqual([snap.counts.stopped, snap.counts.done], [0, 1])
  await worker.deactivate()
})

test('멈춤 표시는 저장해 두었다가, 다시 시작했을 때 그 완료가 그대로면 되살린다', async () => {
  const { snap, stored, wrote } = await restarted(agent('t1', 'done', '토큰 소진', T0 - 60_000), { stopped: { t1: T0 } })
  assert.deepEqual(snap.rows.map((r) => [r.key, r.stopped]), [['t1', true]])
  assert.deepEqual([snap.counts.stopped, snap.counts.done], [1, 0])
  assert.deepEqual(stored.stopped, { t1: T0 })
  assert.deepEqual(wrote, []) // 바뀐 것이 없으면 다시 쓰지 않는다
})

test('멈춘 세션이 워커가 꺼져 있던 사이 다시 일했으면(새로 끝났거나 일하는 중이거나 닫혔으면), 다시 시작한 뒤 멈춤 표시를 버린다', async () => {
  const finished = await restarted(agent('t1', 'done', '새로 끝남', T0), { stopped: { t1: T0 - 60_000 } })
  assert.deepEqual([finished.snap.counts.stopped, finished.snap.counts.done], [0, 1]) // 꺼져 있던 사이의 끝은 어떻게 끝났는지 알 수 없어 완료로 둔다
  assert.deepEqual(finished.stored.stopped, {})
  const working = await restarted(agent('t1', 'working', '다시 일함', T0), { stopped: { t1: T0 - 60_000 } })
  assert.deepEqual([working.snap.counts.stopped, working.snap.counts.working], [0, 1])
  assert.deepEqual(working.stored.stopped, {})
  const closed = await restarted([], { stopped: { t1: T0 - 60_000 } })
  assert.deepEqual(closed.stored.stopped, {})
})

test('확인하거나 × 로 지운 멈춤 세션은, 다시 시작한 뒤에도 확인함·지운 채로 남는다', async () => {
  const saved = { stopped: { t1: T0, t2: T0 }, dismissed: { t1: T0 }, hidden: { t2: T0 } }
  const { snap } = await restarted([agent('t1', 'done', '확인한 멈춤', T0 - 60_000), agent('t2', 'done', '지운 멈춤', T0 - 60_000)], saved)
  assert.deepEqual(snap.rows.map((r) => [r.key, r.dismissed, r.stopped]), [['t1', true, true]])
  assert.deepEqual([snap.counts.stopped, snap.counts.idle], [0, 1])
})

test('다시 시작한 뒤 판정 없는 이벤트가 목록보다 먼저 와도, 멈춘 뒤에 새로 끝난 세션은 완료로 보인다', async () => {
  let open!: () => void
  const gate = new Promise<void>((r) => { open = r })
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': async (p: { workspaceId?: string }) => {
        await gate
        return { agents: p?.workspaceId === 'w1' ? [agent('t1', 'done', '새로 끝남', T0)] : [] }
      }
    },
    storage: { ...KO, stopped: { t1: T0 - 60_000 } }
  })
  const worker = await mountWorker(main, { host: h })
  await new Promise((r) => setTimeout(r, 20)) // 저장소는 다 읽었고 목록을 기다리는 중
  const early = worker.emit('agent.status.changed', { ...pane(1), state: 'done', receivedAt: Date.now() })
  open()
  await early
  const snap = await worker.request('sessions.get')
  assert.deepEqual([snap.counts.stopped, snap.counts.done], [0, 1])
  assert.deepEqual(stoppedIn(h), {})
  await worker.deactivate()
})

test('멈춤 칩도 열거나 ✓ 를 누르면 확인함으로 가고 × 로 지운다. 완료 전체 읽음 처리는 멈춤을 건드리지 않는다', async () => {
  const h = host([1, 2, 3, 4].map((n) => agent('t' + n, 'working', '작업 ' + n)))
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  for (const n of [1, 2, 3]) await worker.emit('agent.status.changed', { ...pane(n), state: 'done', receivedAt: T0 + 1000 + n, mainAgent: ended('failure', T0 + 1000 + n) })
  await worker.emit('agent.status.changed', { ...pane(4), state: 'done', receivedAt: T0 + 1004, mainAgent: ended('success', T0 + 1004) })
  const counts = async () => {
    const c = (await worker.request('sessions.get')).counts
    return [c.stopped, c.done, c.idle]
  }
  assert.deepEqual(await counts(), [3, 1, 0])
  await worker.request('sessions.dismissDone') // 완료만 읽음 처리한다
  assert.deepEqual(await counts(), [3, 0, 1])
  await worker.request('session.open', { key: 't1' }) // 열어 보면 확인함
  await worker.request('session.dismiss', { key: 't2' }) // ✓
  assert.deepEqual(await counts(), [1, 0, 3])
  await worker.request('session.hide', { key: 't3' }) // ×
  assert.deepEqual(await counts(), [0, 0, 3])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('승인 알림을 꺼 두면 멈춤도 알리지 않는다 (완료 알림이 켜져 있어도 멈춤을 완료로 알리지 않는다)', async () => {
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [agent('t1', 'working', '긴 작업')] : [] })
    },
    settings: { notifyWaiting: false, notifyDone: true },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await worker.emit('agent.status.changed', { ...pane(1), state: 'done', receivedAt: T0 + 60_000, mainAgent: ended('interruption', T0 + 60_000) })
  await wait()
  assert.equal(paramsOf(h, 'notifications.show').length, 0)
  assert.equal((await worker.request('sessions.get')).counts.stopped, 1)
  await worker.deactivate()
})

test('다시 시작한 뒤 실패 판정이 실린 이벤트가 목록보다 먼저 오면, 예전 멈춤 표시가 남아 있어도 이번 완료를 멈춤으로 둔다', async () => {
  const heard = Date.now()
  let open!: () => void
  const gate = new Promise<void>((r) => { open = r })
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': async (p: { workspaceId?: string }) => {
        await gate
        return { agents: p?.workspaceId === 'w1' ? [agent('t1', 'done', '또 멈춤', heard - 1_000)] : [] }
      }
    },
    storage: { ...KO, stopped: { t1: T0 - 3_600_000 } } // 지난 실행에서 멈췄던 때의 표시 (그 뒤로 다시 일했다)
  })
  const worker = await mountWorker(main, { host: h })
  await new Promise((r) => setTimeout(r, 20)) // 저장소는 다 읽었고 목록을 기다리는 중
  const early = worker.emit('agent.status.changed', { ...pane(1), state: 'done', receivedAt: heard, mainAgent: ended('failure', heard - 1_000) })
  open()
  await early
  const snap = await worker.request('sessions.get')
  assert.deepEqual([snap.counts.stopped, snap.counts.done], [1, 0])
  assert.ok((stoppedIn(h)?.t1 ?? 0) >= heard) // 이번 멈춤을 안 시각으로 다시 적는다
  await worker.deactivate()
})

test('완료로 먼저 알려진 뒤 같은 완료에 실패 판정이 뒤따라 오면, 멈춤으로 바꾸고 그때 알린다 (한 번만)', async () => {
  const h = host([agent('t1', 'working', '긴 작업')]) // 승인 알림 켜짐, 완료 알림 꺼짐
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await worker.emit('agent.status.changed', { ...pane(1), state: 'done', receivedAt: T0 + 60_000 }) // 판정 없이 먼저 온 완료
  await wait()
  assert.equal(paramsOf(h, 'notifications.show').length, 0)
  const failed = { ...pane(1), state: 'done' as const, receivedAt: T0 + 60_100, mainAgent: ended('failure', T0 + 60_000) }
  await worker.emit('agent.status.changed', failed)
  const snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => [r.state, r.stopped]), [['done', true]])
  await wait()
  assert.deepEqual(paramsOf(h, 'notifications.show').map((p) => p.title), ['멈춤 — my-app'])
  await worker.emit('agent.status.changed', { ...failed, receivedAt: T0 + 60_200 }) // 같은 판정이 다시 와도 또 알리지 않는다
  await wait()
  assert.equal(paramsOf(h, 'notifications.show').length, 1)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('이미 확인했거나 × 로 지운 완료에 뒤늦게 실패 판정이 오면, 알리지 않는다', async () => {
  const h = host([agent('t1', 'done', '확인한 작업', T0 - 60_000), agent('t2', 'done', '지운 작업', T0 - 60_000), agent('t3', 'done', '그대로 둔 작업', T0 - 60_000)])
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await worker.request('session.dismiss', { key: 't1' })
  await worker.request('session.hide', { key: 't2' })
  for (const n of [1, 2, 3]) await worker.emit('agent.status.changed', { ...pane(n), state: 'done', receivedAt: T0 + n, mainAgent: ended('failure', T0 - 60_000) })
  await wait()
  assert.deepEqual(paramsOf(h, 'notifications.show').map((p) => String(p.body).includes('그대로 둔 작업')), [true])
  const snap = await worker.request('sessions.get')
  assert.deepEqual([snap.counts.stopped, snap.counts.idle], [1, 1])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('확인한 멈춤 세션이 다시 일했다가 또 멈추면, 다시 멈춤으로 올라오고 또 알린다', async () => {
  const h = host([agent('t1', 'working', '긴 작업')])
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await worker.emit('agent.status.changed', { ...pane(1), state: 'done', receivedAt: T0 + 1000, mainAgent: ended('failure', T0 + 1000) })
  await worker.request('session.dismiss', { key: 't1' })
  let snap = await worker.request('sessions.get')
  assert.deepEqual([snap.counts.stopped, snap.counts.idle], [0, 1])
  await worker.emit('agent.status.changed', { ...pane(1), state: 'working', receivedAt: T0 + 2000, mainAgent: { state: 'working', stateStartedAt: T0 + 2000 } })
  await worker.emit('agent.status.changed', { ...pane(1), state: 'done', receivedAt: T0 + 3000, mainAgent: ended('failure', T0 + 3000) })
  snap = await worker.request('sessions.get')
  assert.deepEqual(snap.rows.map((r) => [r.state, r.stopped, r.dismissed]), [['done', true, false]])
  assert.deepEqual([snap.counts.stopped, snap.counts.idle], [1, 0])
  await wait()
  assert.equal(paramsOf(h, 'notifications.show').length, 2)
  assert.deepEqual(Object.keys(h.data().storage.dismissed as Record<string, number>), [])
  assert.deepEqual(Object.keys(stoppedIn(h) ?? {}), ['t1'])
  await worker.deactivate()
})

test('다시 시작했을 때 한 워크스페이스를 못 읽어도 그 세션의 멈춤 표시는 지우지 않고, 읽히면 되살린다', async () => {
  let failW3 = true
  const h = mockHost({
    results: {
      'workspace.list': WS2,
      'agents.list': (p: { workspaceId?: string }) => {
        if (p?.workspaceId === 'w3') {
          if (failW3) throw hostError('rate_limited', '요청이 너무 많습니다', 500)
          return { agents: [agent('t3', 'done', '토큰 소진', T0 - 60_000)] }
        }
        return { agents: [agent('t1', 'working', 'a')] }
      }
    },
    storage: { ...KO, stopped: { t3: T0 } }
  })
  const worker = await mountWorker(main, { host: h })
  assert.deepEqual((await worker.request('sessions.get')).rows.map((r) => r.key), ['t1'])
  assert.deepEqual(stoppedIn(h), { t3: T0 }) // 못 읽은 동안은 저장해 둔 표시를 거르지 않는다
  failW3 = false
  const snap = await worker.request('sessions.refresh')
  assert.deepEqual(snap.rows.filter((r) => r.stopped).map((r) => r.key), ['t3'])
  assert.deepEqual(stoppedIn(h), { t3: T0 })
  await worker.deactivate()
})

test('승인 대기도 멈춤도 없으면 상태 표시줄 아이콘은 종이다 (사이드바 패널 아이콘과 같게)', async () => {
  const h = host([agent('t1', 'working', '테스트'), agent('t2', 'done', '끝난 작업')])
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await wait()
  const bar = paramsOf(h, 'statusBar.update').at(-1)
  assert.deepEqual([bar.text, bar.tone, bar.icon], ['완료 1 · 작업 1', 'success', 'bell'])
  await worker.deactivate()
})

// ── 지금 보고 있는 워크스페이스 (workspace.changed 의 context) ──────────────
const ctx = (workspaceId: string | undefined, ...ids: string[]) => ({
  context: { workspaceId, branch: 'main', displayName: 'x', terminals: ids.map((id) => ({ id, title: `tab ${id}` })) }
})
const hereOf = async (worker: Awaited<ReturnType<typeof mountWorker>>) => {
  const snap = await worker.request('sessions.get')
  return snap.rows
    .map((r: { key: string; here?: boolean }) => [r.key, 'here' in r ? r.here : 'none'])
    .sort((a: unknown[], b: unknown[]) => String(a[0]).localeCompare(String(b[0])))
}

test('보고 있는 워크스페이스: context 의 터미널이 있는 워크스페이스의 행만 here, 나머지는 here 키 자체가 없다', async () => {
  const worker = await mountWorker(main, { host: host([agent('t1', 'working', 'a'), agent('t2', 'done', 'b')]) })
  await worker.request('sessions.get')
  assert.deepEqual(await hereOf(worker), [['t1', 'none'], ['t2', 'none']])
  await worker.emit('workspace.changed', ctx('w1', 't1'))
  assert.deepEqual(await hereOf(worker), [['t1', true], ['t2', true]])
  await worker.deactivate()
})

test('보고 있는 워크스페이스: 다른 워크스페이스의 행은 표시되지 않는다', async () => {
  const ws = { workspaces: [...WS.workspaces.slice(0, 1), { ...WS.workspaces[0], id: 'w3', name: 'other' }], truncated: false }
  const h = host([], {
    'workspace.list': ws,
    'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [agent('t1', 'working', 'a')] : p?.workspaceId === 'w3' ? [agent('t3', 'working', 'c')] : [] })
  })
  const worker = await mountWorker(main, { host: h })
  await worker.emit('workspace.changed', ctx('w1', 't1'))
  assert.deepEqual(await hereOf(worker), [['t1', true], ['t3', 'none']])
  await worker.deactivate()
})

test('보고 있는 워크스페이스: context.workspaceId 가 목록 id 와 달라도 터미널로 이어서 찾는다', async () => {
  const worker = await mountWorker(main, { host: host([agent('t1', 'working', 'a')]) })
  await worker.request('sessions.get')
  await worker.emit('workspace.changed', ctx('not-in-list', 't1'))
  assert.deepEqual(await hereOf(worker), [['t1', true]])
  await worker.deactivate()
})

test('보고 있는 워크스페이스: 맞는 곳이 없는 context 나 null 이면 표시가 지워진다', async () => {
  const worker = await mountWorker(main, { host: host([agent('t1', 'working', 'a')]) })
  await worker.request('sessions.get')
  await worker.emit('workspace.changed', ctx('w1', 't1'))
  assert.deepEqual(await hereOf(worker), [['t1', true]])
  await worker.emit('workspace.changed', ctx('zzz', 'tz'))
  assert.deepEqual(await hereOf(worker), [['t1', 'none']])
  await worker.emit('workspace.changed', ctx('w1', 't1'))
  await worker.emit('workspace.changed', { context: null })
  assert.deepEqual(await hereOf(worker), [['t1', 'none']])
  await worker.deactivate()
})

test('보고 있는 워크스페이스가 바뀌면 1초 모으기를 기다리지 않고 패널에 보낸다. 같은 context 는 다시 보내지 않는다', async () => {
  const worker = await mountWorker(main, { host: host([agent('t1', 'working', 'a')]) })
  await worker.request('sessions.get')
  await wait() // 시작 때 목록은 보낸 상태에서
  const posted = () => worker.posts.filter((p) => p.event === 'sessions.changed').length
  const before = posted()
  await worker.emit('workspace.changed', ctx('w1', 't1'))
  await until(() => posted() === before + 1, 500) // 1초 모으기보다 짧게만 기다린다
  assert.equal(posted(), before + 1)
  const last = worker.posts.at(-1)?.payload as { rows: { here?: boolean }[] }
  assert.equal(last.rows[0].here, true)
  // 같은 내용(제목·브랜치만 다름)과 반복은 다시 보내지 않는다. 게시 여부는 lastPanel 비교에 가려지므로 snapshot 의 rev 로 본다
  // (터미널 순서만 바뀐 경우는 아래 터미널 둘짜리 테스트에서 본다)
  const revNow = () => (worker.posts.filter((p) => p.event === 'sessions.changed').at(-1)?.payload as { rev: number }).rev
  await wait() // 첫 이벤트가 부른 다시 읽기가 끝나 snapshot 이 더 불리지 않을 때까지
  const n = revNow()
  await worker.emit('workspace.changed', { context: { workspaceId: 'w1', branch: 'dev', displayName: 'y', terminals: [{ id: 't1', title: '다른 이름' }] } })
  await worker.emit('workspace.changed', ctx('w1', 't1'))
  await pause(50) // 아무것도 나가지 않는지 보는 곳이라 짧게만 기다린다
  assert.equal(posted(), before + 1)
  await worker.emit('workspace.changed', ctx('w3', 'tz'))
  await until(() => posted() === before + 2, 500)
  assert.equal(revNow(), n + 1, '같은 context 에서는 snapshot 을 만들지 않아야 함 (rev 가 한 번만 늘어난다)')
  await worker.emit('workspace.changed', ctx('w1', 't1'))
  await until(() => posted() === before + 3, 500)
  await worker.emit('workspace.changed', { context: null })
  await worker.emit('workspace.changed', { context: null })
  await until(() => posted() === before + 4, 500)
  await pause(50) // 두 번째 null 이 더 보내지 않는지
  assert.equal(posted(), before + 4) // w1, w3, 다시 w1, null 각각 한 번씩
  await worker.deactivate()
})

test('보고 있는 워크스페이스: 터미널 순서만 바뀐 context 는 snapshot 을 만들지 않고, 터미널이 바뀌어도 표시가 같으면 보내지 않는다', async () => {
  const worker = await mountWorker(main, { host: host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b')]) })
  await worker.request('sessions.get')
  await wait() // 시작 때 목록은 보낸 상태에서
  const sent = () => worker.posts.filter((p) => p.event === 'sessions.changed').map((p) => p.payload as { rev: number })
  const before = sent().length
  await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
  await until(() => sent().length === before + 1, 500)
  assert.equal(sent().length, before + 1)
  const n = sent().at(-1)!.rev
  // 순서만 다르다: 같은 곳을 보고 있으니 snapshot 도 만들지 않는다 (만들면 rev 가 하나 늘어난다)
  await worker.emit('workspace.changed', ctx('w1', 't2', 't1'))
  await pause(50) // 바로 다음 이벤트의 publish(0) 와 한 번으로 합쳐져 가려지지 않게
  // 터미널이 하나 줄었다: 고를 줄은 그대로(같은 워크스페이스)라 snapshot 은 만들지만 패널에는 보내지 않는다
  await worker.emit('workspace.changed', ctx('w1', 't2'))
  await pause(50) // 아무것도 나가지 않는지 보는 곳이라 짧게만 기다린다
  assert.equal(sent().length, before + 1, '표시가 같으면 패널에 다시 보내지 않는다')
  // 다른 곳으로 옮겨 표시를 바꾸면, 그때 나간 snapshot 의 rev 로 그 사이에 몇 번 만들었는지 본다
  await worker.emit('workspace.changed', ctx('w3', 'tz'))
  await until(() => sent().length === before + 2, 500)
  assert.equal(sent().at(-1)!.rev, n + 2, '순서만 바뀐 context 는 건너뛰고, 터미널이 바뀐 것과 w3 만 snapshot 을 만든다')
  await worker.deactivate()
})

test('보고 있는 워크스페이스: context 에 workspaceId 가 없어도 터미널로 찾고, 같은 워크스페이스의 채팅 행도 고른다', async () => {
  const chatIn = { terminalId: null, title: null, agent: 'claude', state: 'working', stateStartedAt: T0, sessionId: 'sess-c' }
  const ws = { workspaces: [...WS.workspaces.slice(0, 1), { ...WS.workspaces[0], id: 'w3', name: 'other' }], truncated: false }
  const h = host([], {
    'workspace.list': ws,
    'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [agent('t1', 'working', 'a'), chatIn] : p?.workspaceId === 'w3' ? [agent('t3', 'working', 'c')] : [] })
  })
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  await worker.emit('workspace.changed', ctx(undefined, 't1'))
  assert.deepEqual(await hereOf(worker), [['s:sess-c', true], ['t1', true], ['t3', 'none']])
  await worker.deactivate()
})

test('첫 sync 가 끝나기 전에 workspace.changed 가 와도 빈 목록은 나가지 않고, 첫 목록에 here 가 붙는다', async () => {
  let release: () => void = () => {}
  const gate = new Promise<void>((r) => { release = r })
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': async (p: { workspaceId?: string }) => {
        await gate
        return { agents: p?.workspaceId === 'w1' ? [agent('t1', 'working', 'a')] : [] }
      },
      'terminal.focus': { focused: true }
    },
    settings: { notifyWaiting: true, notifyDone: false },
    storage: KO
  })
  const worker = await mountWorker(main, { host: h })
  const early = worker.emit('workspace.changed', ctx('w1', 't1')) // 새 구독자는 현재 context 를 바로 받는다
  await new Promise((r) => setTimeout(r, 100))
  const sent = () => worker.posts.filter((p) => p.event === 'sessions.changed').map((p) => p.payload as { rows: { key: string; here?: boolean }[] })
  assert.equal(sent().length, 0, '첫 sync 전에 빈 목록이 나가면 패널이 "세션 없음"을 보여 준다')
  release()
  await early
  await worker.request('sessions.get')
  await wait()
  assert.deepEqual(sent()[0]?.rows.map((r) => [r.key, r.here]), [['t1', true]])
  await worker.deactivate()
})

// ── 탭 이름·앞에 있는 탭 (orca 명령, 자료는 지어낸 값) ──────────────────────
const termPane = (handle: string, title: string, paneTitle?: string) => ({
  type: 'terminal', handle, tabId: 'x', leafId: `leaf-${handle}`, title, ...(paneTitle === undefined ? {} : { paneTitle }), connected: true, active: true
})
type FakeTab = { tabId: string; title: string; panes: unknown }
/** orca terminal list 응답: 워크트리마다 탭 묶음 하나 */
const layoutJson = (...groups: { active: string; tabs: FakeTab[] }[]) => ({
  ok: true,
  result: {
    terminals: [],
    visualLayouts: groups.map((g, i) => ({ worktreeId: `wt${i}`, worktreePath: `/work/ws${i}`, root: { type: 'group', groupId: `g${i}`, activeTabId: g.active, tabs: g.tabs.map((x) => ({ ...x, activeLeafId: 'l' })) } }))
  }
})
/** 테스트가 줄였다 되돌릴 원래 간격 */
const { front: FRONT_MS, layoutFresh: LAYOUT_FRESH_MS } = TIMING
const CHAT_PANE = 'structured-agent-session-orca-1:chat-1'
/** 가짜 orca 명령이 받은 인자 전부 (0.16.0 에서 쓰던 워크트리 목록 명령을 더는 실행하지 않는지 본다) */
const cliArgs: string[][] = []
/** 명령 종류: terminal list = 배치, agent list = 탭 이름 (그 밖의 명령은 'other') */
const kindOf = (args: readonly string[]) => (args[0] === 'terminal' ? 'layout' : args[0] === 'agent' ? 'names' : 'other')
/** 배치 응답에서 Orca 처럼 에이전트 목록을 만든다: 터미널 창마다 paneKey `tabId:leafId` → 탭 이름 */
function namesFrom(layout: unknown): CliResult {
  const agents: { kind: string; paneKey: string; title: string }[] = []
  const panes = (node: unknown, tabId: string, title: string) => {
    if (!node || typeof node !== 'object') return
    const n = node as Record<string, unknown>
    if (typeof n.handle === 'string') return void agents.push({ kind: 'terminal', paneKey: `${tabId}:${String(n.leafId)}`, title })
    for (const v of Object.values(n)) panes(v, tabId, title)
  }
  const groups = ((layout as { result?: { visualLayouts?: { root: { tabs: FakeTab[] } }[] } })?.result?.visualLayouts ?? []).map((l) => l.root)
  for (const g of groups) for (const t of g.tabs) panes(t.panes, t.tabId, t.title)
  return { ok: true, json: { ok: true, result: { truncated: false, agents } } }
}
const NONE: CliResult = { ok: false, reason: 'none', message: '' }
/** 가짜 orca 명령. 명령마다 돌려줄 것을 함수로 받고, 실행한 명령을 적어 둔다.
 *  names 를 주지 않으면 배치 응답의 탭 이름으로 에이전트 목록을 만든다 (Orca 의 agent list 와 같게) */
function fakeCli(answers: { layout?: () => CliResult; names?: () => CliResult }) {
  const calls: string[] = []
  CLI.run = async (args) => {
    cliArgs.push([...args])
    const kind = kindOf(args)
    calls.push(kind)
    if (kind === 'layout') return answers.layout?.() ?? NONE
    if (kind === 'names') {
      if (answers.names) return answers.names()
      const l = answers.layout?.()
      return l?.ok ? namesFrom(l.json) : NONE
    }
    return NONE
  }
  return { count: (kind: 'layout' | 'names') => calls.filter((c) => c === kind).length }
}
const okJson = (json: unknown) => (): CliResult => ({ ok: true, json })
/** w1(my-app) 과 w3(other) 두 워크스페이스 */
const WS_TWO = { workspaces: [...WS.workspaces.slice(0, 1), { ...WS.workspaces[0], id: 'w3', name: 'other' }], truncated: false }
const rowOf = async (worker: Mounted, key: string) => (await worker.request('sessions.get')).rows.find((r) => r.key === key)

test('탭 이름: 사람이 바꾼 탭 이름이 칩 제목이 되고, 탭 이름이 기본값이면 기존 순서대로', async () => {
  fakeCli({
    layout: okJson(layoutJson({
      active: 'tab1',
      tabs: [
        { tabId: 'tab1', title: '결제 화면 고치기', panes: termPane('t1', '✳ Claude Code') },
        { tabId: 'tab2', title: 'Claude Code', panes: termPane('t2', 'Claude Code') }
      ]
    }))
  })
  try {
    const worker = await mountWorker(main, { host: host([agent('t1', 'working', '✳ Claude Code'), agent('t2', 'working', '테스트 작성')]) })
    assert.equal((await rowOf(worker, 't1'))?.title, '결제 화면 고치기')
    assert.equal((await rowOf(worker, 't2'))?.title, '테스트 작성')
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    CLI.run = NO_CLI
  }
})

test('탭 이름: 창을 나눈 탭은 창 제목, 작업 제목(task.title)은 탭 이름보다 우선', async () => {
  const split = { type: 'pane-split', direction: 'horizontal', first: termPane('t1', '왼쪽', '서버 로그'), second: termPane('t2', '오른쪽') }
  fakeCli({ layout: okJson(layoutJson({ active: 'tab1', tabs: [{ tabId: 'tab1', title: '나눈 탭', panes: split }] })) })
  try {
    const withTask = { ...agent('t2', 'working', '오른쪽'), task: { title: '작업 제목' } }
    const worker = await mountWorker(main, { host: host([agent('t1', 'working', '왼쪽'), withTask]) })
    assert.equal((await rowOf(worker, 't1'))?.title, '서버 로그')
    assert.equal((await rowOf(worker, 't2'))?.title, '작업 제목')
    await worker.deactivate()
  } finally {
    CLI.run = NO_CLI
  }
})

test('앞에 있는 탭: 보고 있는 워크스페이스의 뒤 탭 터미널만 behind. 앞 탭·채팅·다른 워크스페이스에는 없다', async () => {
  fakeCli({
    layout: okJson(layoutJson(
      { active: 'tab1', tabs: [{ tabId: 'tab1', title: 'a', panes: termPane('t1', 'a') }, { tabId: 'tab2', title: 'b', panes: termPane('t2', 'b') }] },
      { active: 'tab9', tabs: [{ tabId: 'tab3', title: 'c', panes: termPane('t3', 'c') }, { tabId: 'tab9', title: 'd', panes: termPane('t9', 'd') }] }
    ))
  })
  try {
    const chatIn = { terminalId: null, title: null, agent: 'claude', state: 'working', stateStartedAt: T0, sessionId: 'sess-c' }
    const h = host([], {
      'workspace.list': WS_TWO,
      'agents.list': (p: { workspaceId?: string }) => ({
        agents: p?.workspaceId === 'w1' ? [agent('t1', 'working', 'a'), agent('t2', 'working', 'b'), chatIn] : p?.workspaceId === 'w3' ? [agent('t3', 'working', 'c')] : []
      })
    })
    const worker = await mountWorker(main, { host: h })
    await worker.request('sessions.get')
    await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
    const marks = async () =>
      (await worker.request('sessions.get')).rows
        .map((r) => [r.key, 'here' in r ? r.here : 'none', 'behind' in r ? r.behind : 'none'])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    assert.deepEqual(await marks(), [['s:sess-c', true, 'none'], ['t1', true, 'none'], ['t2', true, true], ['t3', 'none', 'none']])
    await wait()
    const last = worker.posts.filter((p) => p.event === 'sessions.changed').at(-1)?.payload as { rows: { key: string; behind?: boolean }[] }
    assert.equal(last.rows.find((r) => r.key === 't2')?.behind, true)
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    CLI.run = NO_CLI
  }
})

test('앞에 있는 탭: 명령이 없거나 실패하면 behind 가 어디에도 없고, cliRetry 안에는 다시 실행하지 않으며 오류는 한 줄만', async () => {
  for (const reason of ['none', 'error'] as const) {
    const cli = fakeCli({ layout: () => ({ ok: false, reason, message: '지어낸 실패' }), names: () => ({ ok: false, reason, message: '지어낸 실패' }) })
    try {
      const worker = await mountWorker(main, { host: host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b')]) })
      await worker.request('sessions.get')
      await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
      await worker.request('sessions.refresh')
      const rows = (await worker.request('sessions.get')).rows
      assert.deepEqual(rows.map((r) => [r.key, r.here, 'behind' in r]).sort(), [['t1', true, false], ['t2', true, false]])
      assert.equal(cli.count('layout'), 1, reason)
      assert.equal(rows.find((r) => r.key === 't1')?.title, 'a') // 0.15.1 과 같은 제목
      const d = await worker.request('report.diagnostics')
      assert.equal(d.tabs, reason)
      assert.equal(d.errors.filter((x) => x.includes('탭 정보를 읽지 못함')).length, 1)
      await worker.deactivate()
    } finally {
      CLI.run = NO_CLI
    }
  }
})

test('앞에 있는 탭: 읽다가 실패로 바뀌면 behind 가 사라지고 패널에도 바로 보낸다', async () => {
  let fail = false
  const json = layoutJson({ active: 'tab1', tabs: [{ tabId: 'tab1', title: 'a', panes: termPane('t1', 'a') }, { tabId: 'tab2', title: 'b', panes: termPane('t2', 'b') }] })
  const cli = fakeCli({ layout: () => (fail ? { ok: false, reason: 'error', message: '지어낸 실패' } : { ok: true, json }) })
  try {
    const worker = await mountWorker(main, { host: host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b')]) })
    await worker.request('sessions.get')
    await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
    await until(() => cli.count('layout') >= 2)
    assert.equal((await rowOf(worker, 't2'))?.behind, true)
    await wait()
    fail = true
    TIMING.layoutFresh = 0
    await worker.request('sessions.refresh')
    assert.ok(!('behind' in ((await rowOf(worker, 't2')) ?? {})))
    await wait()
    const last = worker.posts.filter((p) => p.event === 'sessions.changed').at(-1)?.payload as { rows: { key: string; behind?: boolean }[] }
    assert.ok(last.rows.every((r) => !('behind' in r)))
    const n = cli.count('layout')
    await worker.request('sessions.refresh') // 실패한 뒤 cliRetry 동안은 다시 실행하지 않는다
    assert.equal(cli.count('layout'), n)
    assert.equal((await worker.request('report.diagnostics')).tabs, 'error')
    await worker.deactivate()
  } finally {
    CLI.run = NO_CLI
    TIMING.layoutFresh = LAYOUT_FRESH_MS
  }
})

test('채팅 이름: 이벤트로 paneKey 를 알게 된 뒤 다음 읽기에서 붙고, 저장해 둔 panes 로 다시 시작하자마자 붙는다', async () => {
  const chatIn = { terminalId: null, title: null, agent: 'claude', state: 'working', stateStartedAt: T0, sessionId: 'sess-c' }
  const chats = okJson({ ok: true, result: { agents: [{ kind: 'chat', paneKey: CHAT_PANE, title: '회의 메모 정리' }, { kind: 'terminal', paneKey: 'tab:leaf', title: '터미널' }] } })
  const cli = fakeCli({ layout: okJson(layoutJson()), names: chats })
  try {
    const h = host([], { 'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [chatIn] : [] }) })
    const worker = await mountWorker(main, { host: h })
    // paneKey 를 모르면 기존 제목 (agent list 도 실행하지 않는다)
    assert.equal((await rowOf(worker, 's:sess-c'))?.title, '')
    assert.equal(cli.count('names'), 0)
    await worker.emit('agent.status.changed', { workspaceId: 'w1', workspaceListId: 'w1', paneKey: CHAT_PANE, state: 'working', receivedAt: T0 + 10, sessionId: 'sess-c' })
    await worker.request('sessions.refresh')
    assert.equal((await rowOf(worker, 's:sess-c'))?.title, '회의 메모 정리')
    assert.equal(cli.count('names'), 1)
    assert.deepEqual(h.data().storage.panes, { 's:sess-c': CHAT_PANE })
    await worker.deactivate()

    // 다시 시작: 저장해 둔 panes 로 첫 목록부터 이름이 있다
    const h2 = mockHost({
      results: { 'workspace.list': WS, 'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [chatIn] : [] }) },
      settings: { notifyWaiting: true, notifyDone: false },
      storage: { ...KO, panes: { 's:sess-c': CHAT_PANE } }
    })
    const again = await mountWorker(main, { host: h2 })
    assert.equal((await rowOf(again, 's:sess-c'))?.title, '회의 메모 정리')
    assert.deepEqual(again.refusals, [])
    await again.deactivate()
  } finally {
    CLI.run = NO_CLI
  }
})

/** 탭 정보 테스트: 간격을 줄여 놓고 돌린다. 끝나면(실패해도) 워커를 멈추고 CLI.run·간격을 되돌린다 */
function tabTest(name: string, fn: () => Promise<void>, over: Partial<typeof TIMING> = {}) {
  test(name, async () => {
    Object.assign(TIMING, { focusSettle: 10 }, over)
    try {
      await fn()
    } finally {
      for (const worker of live.splice(0)) {
        try {
          await worker.deactivate()
        } catch {
          // 이미 멈춘 워커
        }
      }
      CLI.run = NO_CLI
      Object.assign(TIMING, REAL_TIMING)
    }
  })
}
/** 가짜 orca 명령 (바뀌는 응답용): 실행한 시각을 명령마다 적어 둔다 */
function liveCli(layout: () => CliResult, names?: () => CliResult) {
  const at = { layout: [] as number[], names: [] as number[], other: [] as number[] }
  CLI.run = async (args) => {
    cliArgs.push([...args])
    const kind = kindOf(args)
    at[kind].push(Date.now())
    if (kind === 'layout') return layout()
    if (kind === 'names') {
      if (names) return names()
      const l = layout()
      return l.ok ? namesFrom(l.json) : NONE
    }
    return NONE
  }
  return at
}
/** 탭 둘(tab1 = t1, tab2 = t2)짜리 배치. active 가 앞 탭, titles 는 탭 이름 */
const twoTabs = (active: string, titles: [string, string] = ['a', 'b'], live: [string, string] = ['a', 'b']) =>
  layoutJson({
    active,
    tabs: [
      { tabId: 'tab1', title: titles[0], panes: termPane('t1', live[0]) },
      { tabId: 'tab2', title: titles[1], panes: termPane('t2', live[1]) }
    ]
  })
const syncs = (h: MockHost) => paramsOf(h, 'workspace.list').length
const lastPost = (worker: Mounted) =>
  worker.posts.filter((p) => p.event === 'sessions.changed').at(-1)?.payload as { rows: { key: string; title: string; behind?: boolean }[] } | undefined

tabTest('앞 탭 빠른 확인: 패널 신호가 있고 보이며 보고 있는 워크스페이스에 터미널 행이 둘 이상일 때만 돈다', async () => {
  const at = liveCli(okJson(twoTabs('tab1')))
  const worker = await mount(host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b')]))
  await worker.request('sessions.get')
  await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
  await until(() => at.layout.length >= 2) // 시작할 때 한 번 + 워크스페이스를 바꾼 뒤 한 번
  // 패널 신호가 없으면 늘지 않는다
  const n0 = at.layout.length
  await pause(200)
  assert.equal(at.layout.length, n0)
  // 신호가 오면 돈다
  await worker.request('panel.alive', { id: 'p1', mountedAt: Date.now(), visible: true })
  await until(() => at.layout.length >= n0 + 3)
  assert.ok(at.layout.length >= n0 + 3, `${n0} → ${at.layout.length}`)
  // 패널이 안 보이면 멈춘다
  await worker.request('panel.alive', { id: 'p1', mountedAt: Date.now(), visible: false })
  await pause(100) // 돌고 있던 한 번이 끝나게
  const n2 = at.layout.length
  await pause(200)
  assert.equal(at.layout.length, n2)
}, { front: 30 })

tabTest('앞 탭 빠른 확인: 보고 있는 워크스페이스에 터미널 행이 하나뿐이면 돌지 않는다', async () => {
  const at = liveCli(okJson(layoutJson({ active: 'tab1', tabs: [{ tabId: 'tab1', title: 'a', panes: termPane('t1', 'a') }] })))
  const worker = await mount(host([agent('t1', 'working', 'a')]))
  await worker.request('sessions.get')
  await worker.emit('workspace.changed', ctx('w1', 't1'))
  await until(() => at.layout.length >= 2)
  await worker.request('panel.alive', { id: 'p1', mountedAt: Date.now() })
  const n = at.layout.length
  await pause(200)
  assert.equal(at.layout.length, n)
}, { front: 30 })

tabTest('앞 탭 빠른 확인: 바뀐 것이 없으면 다시 읽기(sync)를 하지 않고, 앞/뒤만 바뀌면 sync 없이 패널에 바로 나간다', async () => {
  let active = 'tab1'
  const at = liveCli(() => ({ ok: true, json: twoTabs(active) }))
  const h = host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b')])
  const worker = await mount(h)
  await worker.request('sessions.get')
  await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
  await worker.request('panel.alive', { id: 'p1', mountedAt: Date.now() })
  await until(() => at.layout.length >= 3)
  const s0 = syncs(h)
  const lists0 = paramsOf(h, 'agents.list').length
  const n0 = at.layout.length
  await until(() => at.layout.length >= n0 + 4)
  assert.ok(at.layout.length >= n0 + 4)
  assert.equal(syncs(h), s0)
  assert.equal(paramsOf(h, 'agents.list').length, lists0)
  // 앞 탭이 바뀌면 다음 빠른 확인에서 바로 패널에 나간다 (sync 없이)
  active = 'tab2'
  await until(() => lastPost(worker)?.rows.find((r) => r.key === 't1')?.behind === true)
  const rows = lastPost(worker)?.rows ?? []
  assert.equal(rows.find((r) => r.key === 't1')?.behind, true)
  assert.ok(!('behind' in (rows.find((r) => r.key === 't2') ?? {})))
  assert.equal(syncs(h), s0)
  assert.equal(paramsOf(h, 'agents.list').length, lists0)
}, { front: 30 })

tabTest('앞 탭 빠른 확인: 탭 이름이 연달아 바뀌어도 renameSync 안에는 다시 읽기(sync)를 한 번만 앞당긴다', async () => {
  let name = 'b'
  const at = liveCli(() => ({ ok: true, json: twoTabs('tab1', ['a', name]) }))
  const h = host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b')])
  const worker = await mount(h)
  await worker.request('sessions.get')
  await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
  await worker.request('panel.alive', { id: 'p1', mountedAt: Date.now() })
  await until(() => at.layout.length >= 3)
  const s0 = syncs(h)
  name = '이름 하나'
  await until(() => syncs(h) > s0) // 이름이 바뀌면 sync 를 앞당긴다 (1초 모아서)
  assert.equal(syncs(h), s0 + 1)
  assert.equal((await rowOf(worker, 't2'))?.title, '이름 하나')
  // 그 뒤 renameSync 안에 또 바뀌면 sync 를 더 부르지 않는다
  for (const next of ['이름 둘', '이름 셋']) {
    name = next
    const n = at.layout.length
    await until(() => at.layout.length >= n + 2)
  }
  await pause(1_200) // 앞당긴 sync 가 있었다면 돌 시간
  assert.equal(syncs(h), s0 + 1)
  // 제목이 바뀌어도 빠른 확인은 느려지므로(앞/뒤가 그대로), 이 테스트에서는 느려지지 않게 해 두고 읽기를 이어 간다
}, { front: 30, frontIdleAfter: 1_000 })

tabTest('앞 탭 빠른 확인: frontIdleAfter 번 내리 같으면 frontIdle 간격으로 늦추고, 바뀌면 front 간격으로 돌아온다', async () => {
  let active = 'tab1'
  const at = liveCli(() => ({ ok: true, json: twoTabs(active) }))
  const worker = await mount(host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b')]))
  await worker.request('sessions.get')
  await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
  await worker.request('panel.alive', { id: 'p1', mountedAt: Date.now() })
  await until(() => at.layout.length >= 8)
  const gap = (i: number) => at.layout[i] - at.layout[i - 1]
  const last = at.layout.length - 1
  assert.ok(gap(last) >= TIMING.frontIdle * 0.9, `늦춘 간격 ${gap(last)}ms`)
  // 앞 탭이 바뀌면: 그 읽기 다음은 다시 빠른 간격
  active = 'tab2'
  const changedAt = at.layout.length // 이 번호의 읽기가 바뀐 결과를 본다
  await until(() => at.layout.length >= changedAt + 2)
  assert.ok(gap(changedAt + 1) < TIMING.frontIdle, `돌아온 간격 ${gap(changedAt + 1)}ms`)
}, { front: 20, frontIdle: 300, frontIdleAfter: 3 })

tabTest('앞에 있는 탭: 배치 정보에 없는 터미널 행(방금 연 터미널)에는 behind 가 붙지 않는다', async () => {
  liveCli(okJson(twoTabs('tab1')))
  const worker = await mount(host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b'), agent('t3', 'working', 'c')]))
  await worker.request('sessions.get')
  await worker.emit('workspace.changed', ctx('w1', 't1', 't2', 't3'))
  const rows = (await worker.request('sessions.get')).rows
  assert.deepEqual(
    rows.map((r) => [r.key, r.here, 'behind' in r ? r.behind : 'none']).sort(),
    [['t1', true, 'none'], ['t2', true, true], ['t3', true, 'none']]
  )
})

tabTest('앞에 있는 탭: 배치 읽기는 되고 탭 이름 읽기만 실패하면 behind 와 이전 채팅 이름이 그대로, 진단 tabs 는 ok', async () => {
  let chatFail = false
  const chats = { ok: true, result: { agents: [{ kind: 'chat', paneKey: CHAT_PANE, title: '회의 메모 정리' }] } }
  const at = liveCli(okJson(twoTabs('tab1')), () => (chatFail ? { ok: false, reason: 'error', message: '지어낸 실패' } : { ok: true, json: chats }))
  const chatIn = { terminalId: null, title: null, agent: 'claude', state: 'working', stateStartedAt: T0, sessionId: 'sess-c' }
  const h = mockHost({
    results: { 'workspace.list': WS, 'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? [agent('t1', 'working', 'a'), agent('t2', 'working', 'b'), chatIn] : [] }) },
    settings: { notifyWaiting: true, notifyDone: false },
    storage: { ...KO, panes: { 's:sess-c': CHAT_PANE } }
  })
  const worker = await mount(h)
  assert.equal((await rowOf(worker, 's:sess-c'))?.title, '회의 메모 정리')
  await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
  chatFail = true
  TIMING.names = 0
  TIMING.layoutFresh = 0
  await worker.request('sessions.refresh')
  assert.equal(at.names.length, 2)
  assert.equal((await rowOf(worker, 's:sess-c'))?.title, '회의 메모 정리')
  assert.equal((await rowOf(worker, 't2'))?.behind, true)
  // 배치 읽기는 쉬지 않고, 탭 이름만 자기 재시도 시각까지 쉰다
  const n = at.layout.length
  await worker.request('sessions.refresh')
  assert.equal(at.layout.length, n + 1)
  assert.equal(at.names.length, 2)
  const d = await worker.request('report.diagnostics')
  assert.equal(d.tabs, 'ok')
  assert.equal(d.errors.filter((x) => x.includes('탭 이름을 읽지 못함')).length, 1)
  assert.equal(d.errors.filter((x) => x.includes('탭 정보를 읽지 못함')).length, 0)
})

tabTest('탭 이름: 배치 읽기가 한 번 실패해도 손으로 바꾼 탭 이름은 남고 behind 만 사라진다. namesKeep 이 지나면 이름도 사라진다', async () => {
  let fail = false
  liveCli(() => (fail ? { ok: false, reason: 'error', message: '지어낸 실패' } : { ok: true, json: twoTabs('tab1', ['결제 작업', 'b']) }))
  const worker = await mount(host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b')]))
  assert.equal((await rowOf(worker, 't1'))?.title, '결제 작업')
  await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
  assert.equal((await rowOf(worker, 't2'))?.behind, true)
  fail = true
  TIMING.layoutFresh = 0
  await worker.request('sessions.refresh')
  assert.equal((await rowOf(worker, 't1'))?.title, '결제 작업')
  assert.ok(!('behind' in ((await rowOf(worker, 't2')) ?? {})))
  assert.equal((await worker.request('report.diagnostics')).tabs, 'error')
  TIMING.namesKeep = 0
  await worker.request('sessions.refresh')
  assert.equal((await rowOf(worker, 't1'))?.title, 'a')
})

tabTest('앞에 있는 탭: 실패한 뒤 cliRetry 안에는 다시 읽지 않고, 지나면 다시 읽는다', async () => {
  const at = liveCli(() => ({ ok: false, reason: 'error', message: '지어낸 실패' }))
  const worker = await mount(host([agent('t1', 'working', 'a')]))
  await worker.request('sessions.get')
  assert.equal(at.layout.length, 1)
  await worker.request('sessions.refresh')
  assert.equal(at.layout.length, 1)
  const end = Date.now() + 5_000
  while (at.layout.length < 2 && Date.now() < end) {
    await pause(50)
    await worker.request('sessions.refresh')
  }
  assert.equal(at.layout.length, 2)
  assert.ok(at.layout[1] - at.layout[0] >= 150, `${at.layout[1] - at.layout[0]}ms`)
}, { cliRetry: 200 })

tabTest('채팅 이름: 저장해 둔 panes 의 사라진 행은 모든 워크스페이스를 읽어 낸 때에만 지운다', async () => {
  let failW3 = true
  const chatIn = { terminalId: null, title: null, agent: 'claude', state: 'working', stateStartedAt: T0, sessionId: 'sess-c' }
  liveCli(okJson(layoutJson()), okJson({ ok: true, result: { agents: [] } }))
  const h = mockHost({
    results: {
      'workspace.list': WS2,
      'agents.list': (p: { workspaceId?: string }) => {
        if (p?.workspaceId === 'w3') {
          if (failW3) throw hostError('rate_limited', '요청이 너무 많습니다', 500)
          return { agents: [] }
        }
        return { agents: [chatIn] }
      }
    },
    settings: { notifyWaiting: true, notifyDone: false },
    storage: { ...KO, panes: { 's:sess-c': CHAT_PANE, 's:gone': 'structured-agent-session-orca-2:chat-9' } }
  })
  const worker = await mount(h)
  await worker.request('sessions.get')
  assert.deepEqual(Object.keys((h.data().storage.panes ?? {}) as object).sort(), ['s:gone', 's:sess-c'])
  failW3 = false
  await worker.request('sessions.refresh')
  await until(() => !('s:gone' in ((h.data().storage.panes ?? {}) as object)))
  assert.deepEqual(h.data().storage.panes, { 's:sess-c': CHAT_PANE })
})

tabTest('멈춤: 명령이 도는 중에 멈춰도, 결과가 늦게 와서 뒤늦은 패널 갱신·호스트 호출이 없다', async () => {
  let hold: ((r: CliResult) => void) | null = null
  let holding = false
  const at = liveCli(() => ({ ok: true, json: twoTabs('tab1') }))
  const plain = CLI.run
  CLI.run = (args) => (holding && kindOf(args) === 'layout' ? new Promise<CliResult>((r) => (hold = r)) : plain(args))
  const h = host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b')])
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  holding = true
  await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
  await until(() => hold !== null)
  assert.ok(hold, '배치 읽기가 시작됐다')
  await worker.deactivate()
  const calls = h.calls.length
  const posts = worker.posts.length
  // 앞/뒤와 이름이 모두 바뀐 결과가 늦게 온다 (살아 있었다면 패널에 바로 보내고 sync 를 앞당겼을 것)
  ;(hold as unknown as (r: CliResult) => void)({ ok: true, json: twoTabs('tab2', ['새 이름', 'b']) })
  await pause(1_300)
  assert.equal(h.calls.length, calls)
  assert.equal(worker.posts.length, posts)
  assert.ok(at.layout.length >= 1)
})

tabTest('멈춤: focusSettle 을 기다리는 중에 멈추면 명령을 실행하지 않고 뒤늦은 호출도 없다', async () => {
  const at = liveCli(okJson(twoTabs('tab1')))
  const h = host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b')])
  const worker = await mountWorker(main, { host: h })
  await worker.request('sessions.get')
  const n = at.layout.length
  await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
  await worker.deactivate()
  const calls = h.calls.length
  const posts = worker.posts.length
  await pause(1_300)
  assert.equal(at.layout.length, n)
  assert.equal(h.calls.length, calls)
  assert.equal(worker.posts.length, posts)
}, { focusSettle: 200 })

tabTest('앞 탭 빠른 확인: frontStopAfter 번 더 같으면 멈추고, 앞/뒤가 바뀌거나 패널이 다시 보이면 처음 간격부터 다시 돈다', async () => {
  let active = 'tab1'
  const at = liveCli(() => ({ ok: true, json: twoTabs(active) }))
  const worker = await mount(host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b')]))
  await worker.request('sessions.get')
  await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
  await worker.request('panel.alive', { id: 'p1', mountedAt: Date.now() })
  /** 읽기가 150ms 동안 늘지 않을 때까지 기다린다 (간격은 많아야 20ms) */
  const untilQuiet = async () => {
    const end = Date.now() + 5_000
    for (let n = -1; n !== at.layout.length && Date.now() < end; ) {
      n = at.layout.length
      await pause(150)
    }
  }
  await untilQuiet()
  const stoppedAt = at.layout.length
  assert.ok(stoppedAt >= TIMING.frontIdleAfter + TIMING.frontStopAfter, `${stoppedAt}`)
  // 패널 신호(보이는 채로)로는 다시 돌지 않는다
  await worker.request('panel.alive', { id: 'p1', mountedAt: Date.now() })
  await pause(150)
  assert.equal(at.layout.length, stoppedAt)
  // sync 의 읽기에서 앞/뒤가 바뀐 것이 보이면 다시 돈다
  active = 'tab2'
  TIMING.layoutFresh = 0
  await worker.request('sessions.refresh')
  await until(() => at.layout.length >= stoppedAt + 4)
  assert.ok(at.layout.length >= stoppedAt + 4, `${stoppedAt} → ${at.layout.length}`)
  TIMING.layoutFresh = REAL_TIMING.layoutFresh
  await untilQuiet()
  // 패널이 가려졌다 다시 보이면 다시 돈다
  const again = at.layout.length
  await worker.request('panel.alive', { id: 'p1', mountedAt: Date.now(), visible: false })
  await worker.request('panel.alive', { id: 'p1', mountedAt: Date.now(), visible: true })
  await until(() => at.layout.length >= again + 3)
  assert.ok(at.layout.length >= again + 3, `${again} → ${at.layout.length}`)
}, { front: 10, frontIdle: 20, frontIdleAfter: 2, frontStopAfter: 5 })

/** agents.list 결과를 테스트가 바꿔 가며 주는 가짜 Orca (w1 에만 에이전트가 있다) */
const liveHost = (list: () => ReturnType<typeof agent>[]) =>
  mockHost({
    results: { 'workspace.list': WS, 'agents.list': (p: { workspaceId?: string }) => ({ agents: p?.workspaceId === 'w1' ? list() : [] }) },
    settings: { notifyWaiting: true, notifyDone: false },
    storage: KO
  })

tabTest('탭 이름 (0.16.0 결함 되풀이 방지): 창 title 이 터미널 제목 → 탭 이름 → 터미널 제목으로 오가도 행 제목은 매번 에이전트 목록의 탭 이름', async () => {
  // 창이 렌더러에 올라와 있으면 창 title 은 터미널 제목, 쉬고 있으면 탭 표시 이름이다 (플러그인 API 의 title 도 같다).
  // 0.16.0 은 가운데 상태에서 탭 이름을 '전에 본 터미널 제목'으로 기억해, 세 번째 상태에서 이름을 자동 이름으로 걸러 버렸다
  const scenarios: { live: string; paneTitle?: string }[][] = [
    [{ live: '✳ 터미널 제목' }, { live: 'Fix login' }, { live: '✳ 터미널 제목' }],
    [{ live: '✳ 터미널 제목' }, { live: 'Fix login', paneTitle: '창 제목' }, { live: '✳ 터미널 제목' }]
  ]
  for (const [n, states] of scenarios.entries()) {
    let i = 0
    liveCli(() => ({ ok: true, json: layoutJson({ active: 'tab1', tabs: [{ tabId: 'tab1', title: 'Fix login', panes: termPane('t1', states[i].live, states[i].paneTitle) }] }) }))
    const worker = await mount(liveHost(() => [agent('t1', 'working', states[i].live)]))
    TIMING.layoutFresh = 0
    for (i = 0; i < states.length; i++) {
      await worker.request('sessions.refresh')
      assert.equal((await rowOf(worker, 't1'))?.title, 'Fix login', `경우 ${n + 1}, 상태 ${i + 1}`)
    }
    // 워커의 deactivate 는 마지막으로 띄운 워커만 멈춘다 → 다음 경우를 띄우기 전에 멈춘다 (남은 워커가 뒤 테스트의 가짜 명령을 부르지 않게)
    await worker.deactivate()
  }
})

tabTest('탭 이름: 이름을 바꾸면 다음 sync 에 행 제목이 그 이름, 이름을 지우면 터미널 제목', async () => {
  let name = '터미널 제목' // 이름을 안 바꾼 탭: Orca 의 탭 표시 이름은 터미널 제목
  liveCli(() => ({ ok: true, json: layoutJson({ active: 'tab1', tabs: [{ tabId: 'tab1', title: name, panes: termPane('t1', '터미널 제목') }] }) }))
  const worker = await mount(liveHost(() => [agent('t1', 'working', '터미널 제목')]))
  assert.equal((await rowOf(worker, 't1'))?.title, '터미널 제목')
  TIMING.layoutFresh = 0
  name = 'Deploy check'
  await worker.request('sessions.refresh')
  assert.equal((await rowOf(worker, 't1'))?.title, 'Deploy check')
  name = '터미널 제목'
  await worker.request('sessions.refresh')
  assert.equal((await rowOf(worker, 't1'))?.title, '터미널 제목')
})

/** 에이전트 목록 응답: [paneKey, 이름][] (터미널 종류) */
const namesJson = (...items: [string, string][]): CliResult => ({
  ok: true,
  json: { ok: true, result: { truncated: false, agents: items.map(([paneKey, title]) => ({ kind: 'terminal', paneKey, title })) } }
})

tabTest('탭 이름: agent list 는 첫 sync 에 한 번, 바뀐 것이 없거나 행이 없는 터미널만 바뀌면 다시 읽지 않고, 행이 있는 터미널의 제목이 바뀌거나 터미널 행이 새로 생기면 다시 읽는다', async () => {
  let live1 = 'a'
  let live3 = 'c'
  let list = [agent('t1', 'working', 'a')]
  // 에이전트가 없는 터미널은 목록에 없다 (t3 은 에이전트가 생긴 뒤부터 목록에 있다)
  const at = liveCli(
    () => ({
      ok: true,
      json: layoutJson({ active: 'tab1', tabs: [{ tabId: 'tab1', title: 'Fix login', panes: termPane('t1', live1) }, { tabId: 'tab3', title: 'c', panes: termPane('t3', live3) }] })
    }),
    () => namesJson(['tab1:leaf-t1', 'Fix login'], ...(list.length > 1 ? [['tab3:leaf-t3', 'Deploy check'] as [string, string]] : []))
  )
  const worker = await mount(liveHost(() => list))
  await worker.request('sessions.get')
  assert.equal(at.names.length, 1)
  assert.equal((await rowOf(worker, 't1'))?.title, 'Fix login')
  TIMING.layoutFresh = 0
  await worker.request('sessions.refresh')
  assert.equal(at.names.length, 1) // 바뀐 것 없음 (TIMING.names 안)
  live3 = '✳ c 의 새 제목'
  await worker.request('sessions.refresh')
  assert.equal(at.names.length, 1) // 행이 없는 터미널의 제목만 바뀜
  live1 = '✳ a 의 새 제목'
  await worker.request('sessions.refresh')
  assert.equal(at.names.length, 2) // 행이 있는 터미널의 제목이 바뀜 → 배치를 읽은 그 sync 에서 이어서 읽는다
  list = [agent('t1', 'working', 'a'), agent('t3', 'working', 'c')]
  await worker.request('sessions.refresh')
  assert.equal(at.names.length, 2) // 이 sync 에서 행이 생겼다 (그 창의 이름은 아직 목록에 없다)
  assert.equal((await rowOf(worker, 't3'))?.title, 'c')
  await worker.request('sessions.refresh')
  assert.equal(at.names.length, 3) // 새 터미널 행 → 다음 sync 에 읽는다
  assert.equal((await rowOf(worker, 't3'))?.title, 'Deploy check') // agents.list 의 title('c')이 아니라 목록의 이름
})

tabTest('탭 이름: 배치의 탭 title 이 옛 이름에 머물러도 에이전트 목록의 이름을 paneKey(tabId:leafId)로 찾아 쓴다', async () => {
  liveCli(
    okJson(layoutJson({ active: 'tab1', tabs: [{ tabId: 'tab1', title: '옛 이름', panes: termPane('t1', '터미널 제목') }, { tabId: 'tab2', title: 'b', panes: termPane('t2', 'b') }] })),
    () => namesJson(['tab1:leaf-t1', 'Fix login'], ['tab2:leaf-t1', '다른 자리'], ['tab1:leaf-t2', '다른 자리'])
  )
  const worker = await mount(host([agent('t1', 'working', '터미널 제목'), agent('t2', 'working', 'b')]))
  assert.equal((await rowOf(worker, 't1'))?.title, 'Fix login')
  assert.equal((await rowOf(worker, 't2'))?.title, 'b') // 자기 paneKey(tab2:leaf-t2)는 목록에 없다
})

tabTest('탭 이름: 행이 있는 터미널의 창 title 만 읽을 때마다 바뀌어도 빠른 확인은 느려졌다 멈추고 sync 를 앞당기지 않으며, 다음 sync 에 목록을 다시 읽는다', async () => {
  let n = 0
  // 읽을 때마다 창 title 이 바뀐다 (에이전트가 제목을 자주 바꾸는 경우). 탭 title·자리·앞뒤는 그대로
  const at = liveCli(
    () => ({ ok: true, json: twoTabs('tab1', ['a', 'b'], [`✳ 작업 ${++n}`, 'b']) }),
    () => namesJson(['tab1:leaf-t1', 'Fix login'], ['tab2:leaf-t2', 'b'])
  )
  const h = host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b')])
  const worker = await mount(h)
  await worker.request('sessions.get')
  await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
  await worker.request('panel.alive', { id: 'p1', mountedAt: Date.now() })
  const lists0 = paramsOf(h, 'agents.list').length
  const names0 = at.names.length
  /** 읽기가 150ms 동안 늘지 않을 때까지 기다린다 (간격은 많아야 frontIdle) */
  const end = Date.now() + 5_000
  for (let k = -1; k !== at.layout.length && Date.now() < end; ) {
    k = at.layout.length
    await pause(150)
  }
  const stoppedAt = at.layout.length
  await pause(200)
  assert.equal(at.layout.length, stoppedAt, '빠른 확인이 멈췄다')
  assert.ok(stoppedAt >= TIMING.frontIdleAfter + TIMING.frontStopAfter, `${stoppedAt}`)
  // 느린 간격으로 늦춘 뒤 멈췄다: 마지막 간격은 frontIdle 쯤
  const last = at.layout.length - 1
  assert.ok(at.layout[last] - at.layout[last - 1] >= TIMING.frontIdle * 0.9, `${at.layout[last] - at.layout[last - 1]}ms`)
  assert.equal(paramsOf(h, 'agents.list').length, lists0, 'sync 를 앞당기지 않았다')
  assert.equal(at.names.length, names0, '목록은 sync 에서만 읽는다')
  await worker.request('sessions.refresh')
  assert.equal(at.names.length, names0 + 1, '다음 sync 에 목록을 다시 읽는다')
  assert.equal((await rowOf(worker, 't1'))?.title, 'Fix login')
}, { front: 10, frontIdle: 40, frontIdleAfter: 2, frontStopAfter: 5, renameSync: 0 })

tabTest('앞 탭 빠른 확인: 이름을 안 바꾼 탭의 탭 title 이 터미널 제목을 따라 읽을 때마다 바뀌어도 느려졌다 멈춘다 (앞/뒤가 그대로면 깨우지 않는다)', async () => {
  let n = 0
  // 이름을 안 바꾼 탭: 에이전트가 제목을 바꾸면 탭 title 과 창 title 이 함께 바뀐다. 자리·앞뒤는 그대로
  const at = liveCli(
    () => {
      const title = `작업 ${++n}`
      return { ok: true, json: twoTabs('tab1', [title, 'b'], [title, 'b']) }
    },
    () => namesJson(['tab1:leaf-t1', `작업 ${n}`], ['tab2:leaf-t2', 'b'])
  )
  const h = host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b')])
  const worker = await mount(h)
  await worker.request('sessions.get')
  const s0 = syncs(h)
  await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
  await worker.request('panel.alive', { id: 'p1', mountedAt: Date.now() })
  /** 읽기가 150ms 동안 늘지 않을 때까지 기다린다 (간격은 많아야 frontIdle) */
  const end = Date.now() + 5_000
  for (let k = -1; k !== at.layout.length && Date.now() < end; ) {
    k = at.layout.length
    await pause(150)
  }
  const stoppedAt = at.layout.length
  await pause(200)
  assert.equal(at.layout.length, stoppedAt, '빠른 확인이 멈췄다')
  assert.ok(stoppedAt >= TIMING.frontIdleAfter + TIMING.frontStopAfter, `${stoppedAt}`)
  const last = at.layout.length - 1
  assert.ok(at.layout[last] - at.layout[last - 1] >= TIMING.frontIdle * 0.9, `${at.layout[last] - at.layout[last - 1]}ms`)
  // 바뀐 제목은 sync 가 맞춘다: 탭이 바뀐 것을 보고 앞당긴 sync(와 워크스페이스를 바꿔 생긴 sync)가 돈 뒤, 다시 읽으면 그때의 이름
  await until(() => syncs(h) > s0)
  TIMING.layoutFresh = 0
  await worker.request('sessions.refresh')
  assert.equal((await rowOf(worker, 't1'))?.title, `작업 ${n}`)
}, { front: 10, frontIdle: 40, frontIdleAfter: 2, frontStopAfter: 5 })

tabTest('탭 이름: sync 가 목록을 읽은 뒤 행을 맞추는 사이에 생긴 새 터미널 행(목록에 없던 창)은 다음 sync 에 이름을 읽는다', async () => {
  let opened = false
  let worker: Mounted | null = null
  const at = liveCli(
    okJson(twoTabs('tab1', ['Fix login', 'b'], ['a', 'b'])),
    () => namesJson(['tab1:leaf-t1', 'Fix login'], ...(opened ? [['tab2:leaf-t2', 'Build docs'] as [string, string]] : []))
  )
  let during = false
  const h = mockHost({
    results: {
      'workspace.list': WS,
      'agents.list': (p: { workspaceId?: string }) => {
        if (during && worker) {
          // 이 sync 는 이미 목록을 읽었다. 그 사이 t2 에서 에이전트가 시작된다
          during = false
          opened = true
          void worker.emit('agent.status.changed', { ...PANE2, state: 'working', receivedAt: Date.now(), title: 'b' })
        }
        return { agents: p?.workspaceId === 'w1' ? [agent('t1', 'working', 'a'), ...(opened ? [agent('t2', 'working', 'b')] : [])] : [] }
      }
    },
    settings: { notifyWaiting: true, notifyDone: false },
    storage: KO
  })
  worker = await mount(h)
  await worker.request('sessions.get')
  const n = at.names.length
  during = true
  TIMING.layoutFresh = 0
  await worker.request('sessions.refresh')
  assert.ok(opened, '행을 맞추는 사이 에이전트가 시작됐다')
  const end = Date.now() + 2_000
  while (!(await rowOf(worker, 't2')) && Date.now() < end) await pause(20)
  assert.ok(await rowOf(worker, 't2'), 't2 행이 생겼다 (이벤트나 그 sync 의 목록 가운데 먼저 온 쪽)')
  assert.equal(at.names.length, n)
  await worker.request('sessions.refresh')
  assert.equal(at.names.length, n + 1)
  assert.equal((await rowOf(worker, 't2'))?.title, 'Build docs')
})

tabTest('탭 이름: 창을 나눈 탭(터미널 행 둘)은 창 제목이 있는 창은 창 제목, 없는 창은 자기 창의 목록 이름', async () => {
  const split = { type: 'pane-split', direction: 'horizontal', first: termPane('t1', '왼쪽', '서버 로그'), second: termPane('t2', '오른쪽') }
  liveCli(
    okJson(layoutJson({ active: 'tab1', tabs: [{ tabId: 'tab1', title: 'Deploy check', panes: split }] })),
    () => namesJson(['tab1:leaf-t1', 'Deploy check'], ['tab1:leaf-t2', 'Build docs'])
  )
  const worker = await mount(host([agent('t1', 'working', '왼쪽'), agent('t2', 'working', '오른쪽')]))
  assert.equal((await rowOf(worker, 't1'))?.title, '서버 로그')
  assert.equal((await rowOf(worker, 't2'))?.title, 'Build docs')
})

tabTest('탭 이름: 목록에서 그 터미널 항목이 사라지면 옛 이름을 두지 않고 agents.list 의 title 로 내려간다', async () => {
  let listed = true
  liveCli(okJson(twoTabs('tab1')), () => namesJson(...(listed ? [['tab1:leaf-t1', 'Fix login'] as [string, string]] : [])))
  const worker = await mount(host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b')]))
  assert.equal((await rowOf(worker, 't1'))?.title, 'Fix login')
  listed = false
  TIMING.names = 0
  await worker.request('sessions.refresh')
  assert.equal((await rowOf(worker, 't1'))?.title, 'a')
})

tabTest('탭 이름: 에이전트 목록 읽기만 실패하면 이전 이름·behind·진단 tabs: ok 그대로, cliRetry 뒤 다시 읽고, namesKeep 넘게 실패하면 agents.list 의 title 로 내려간다', async () => {
  let fail = false
  const json = twoTabs('tab1', ['Fix login', 'b'])
  const at = liveCli(okJson(json), () => (fail ? { ok: false, reason: 'error', message: '지어낸 실패' } : namesFrom(json)))
  const worker = await mount(host([agent('t1', 'working', 'a'), agent('t2', 'working', 'b')]))
  await worker.emit('workspace.changed', ctx('w1', 't1', 't2'))
  assert.equal((await rowOf(worker, 't1'))?.title, 'Fix login')
  fail = true
  TIMING.names = 0
  TIMING.layoutFresh = 0
  await worker.request('sessions.refresh')
  assert.equal(at.names.length, 2)
  assert.equal((await rowOf(worker, 't1'))?.title, 'Fix login')
  assert.equal((await rowOf(worker, 't2'))?.behind, true)
  assert.equal((await worker.request('report.diagnostics')).tabs, 'ok')
  await worker.request('sessions.refresh')
  assert.equal(at.names.length, 2) // 재시도 시각 전
  const retry = async (n: number) => {
    const end = Date.now() + 5_000
    while (at.names.length < n && Date.now() < end) {
      await pause(50)
      await worker.request('sessions.refresh')
    }
    assert.equal(at.names.length, n)
  }
  await retry(3)
  assert.equal((await rowOf(worker, 't1'))?.title, 'Fix login') // namesKeep 안에는 이름을 둔다
  TIMING.namesKeep = 0
  await retry(4)
  assert.equal((await rowOf(worker, 't1'))?.title, 'a')
  const d = await worker.request('report.diagnostics')
  assert.equal(d.tabs, 'ok')
  assert.equal(d.errors.filter((x) => x.includes('탭 이름을 읽지 못함')).length, 1)
}, { cliRetry: 200 })

tabTest('워크트리 목록 명령은 어떤 경우에도 실행하지 않는다 (경로 없이 온 폴더 워크스페이스 포함)', async () => {
  const folder = { ok: true, result: { terminals: [], visualLayouts: [{ worktreeId: 'folder:f1', worktreePath: '', root: { type: 'group', groupId: 'g', activeTabId: 'tab1', tabs: [{ tabId: 'tab1', title: 'myapp', activeLeafId: 'l', panes: termPane('t1', 'a') }] } }] } }
  liveCli(okJson(folder), () => namesJson()) // 목록에 이 창의 이름이 없다
  const worker = await mount(host([agent('t1', 'working', 'a')]))
  assert.equal((await rowOf(worker, 't1'))?.title, 'a') // 목록에 없으면 agents.list 의 title (탭 title 로 짐작하지 않는다)
  TIMING.layoutFresh = 0
  await worker.request('sessions.refresh')
  // 이 파일의 앞선 테스트들까지 가짜 명령이 받은 인자 전부
  assert.ok(cliArgs.length > 0)
  assert.deepEqual(cliArgs.filter((a) => a.includes('worktree')), [])
  assert.ok(cliArgs.every((a) => a[0] === 'terminal' || a[0] === 'agent'), JSON.stringify([...new Set(cliArgs.map((a) => a[0]))]))
})

test('진단 정보: 탭 정보를 읽었으면 tabs 가 ok, 명령이 없으면 none', async () => {
  fakeCli({ layout: okJson(layoutJson()) })
  try {
    const worker = await mountWorker(main, { host: host([agent('t1', 'working', 'a')]) })
    await worker.request('sessions.get')
    assert.equal((await worker.request('report.diagnostics')).tabs, 'ok')
    await worker.deactivate()
  } finally {
    CLI.run = NO_CLI
  }
  const worker = await mountWorker(main, { host: host([agent('t1', 'working', 'a')]) })
  await worker.request('sessions.get')
  assert.equal((await worker.request('report.diagnostics')).tabs, 'none')
  await worker.deactivate()
})
