// 룩앤미담(Looknme Dam) 워커: Orca 의 모든 워크스페이스에서 에이전트 상태를 모아
// 상태 표시줄 개수 · 사이드바 패널 목록 · 승인/멈춤/완료 알림으로 보여 준다.
// 저장 파일을 고치면 워커가 다시 시작되므로, 남겨야 하는 것(완료 확인·×·멈춤 표시)은 storage 에 둔다.
//
// Orca 는 잦은 호출을 "요청이 너무 많습니다"(rate_limited)로 거절한다. 그래서
//  - 전체 다시 읽기(sync)는 한 번에 하나만 돌고, 도는 중에 들어온 요청은 끝난 뒤 한 번으로 합친다
//  - 패널·상태 표시줄·저장은 바뀐 것만, 1초씩 모아서 보낸다
import type { OrcaWorkerApi } from 'orca/worker'
import { openKimiWork, runOrca } from './cli'
import { langOf, t, type Lang } from './i18n'
import { KIMI_PREFIX, KIMI_ROOT, watchKimi, type Approvals } from './kimi'
import type { Snapshot } from './protocol'
import {
  backgroundShells,
  countByCategory,
  cut,
  displayTitle,
  expired,
  focusedKeys,
  hasQuestion,
  notifyKind,
  oldestWaiting,
  previewLines,
  sortRows,
  statusIcon,
  statusLine,
  statusTone,
  stopVerdict,
  waitScreen,
  type AgentState,
  type Focus,
  type Row
} from './sessions'
import { paneKey, parseLayout, parseNames, sameFront, sameTab, sameTitles, tabName, type Layout } from './tabs'

const STATUS_ITEM = 'status'
/** 완료를 확인한 세션: key → 확인한 시각 (0.12.0 까지는 key 배열로 저장했다) */
const DISMISSED = 'dismissed'
/** 사람이 × 로 지운 세션: key → 지운 시각 (0.12.0 까지는 그 완료의 since 를 적었다. 다시 일하면 다시 보인다) */
const HIDDEN = 'hidden'
/** 실패·중단으로 끝난(멈춤) 세션: key → 그 완료를 멈춤으로 안 시각. Orca 목록(agents.list)에는 어떻게 끝났는지가 없어,
 *  다시 시작한 뒤에는 이 표시로 되살린다 (다시 일하면 지운다) */
const STOPPED = 'stopped'
/** 패널이 알려 준 Orca UI 언어 (워커에는 언어 정보가 없다) */
const LOCALE = 'locale'
const KIMI_RUNNING = 'kimiRunning'
const KIMI_APPROVALS = 'kimiApprovals'
/** 채팅 행 key → Orca 의 paneKey (이벤트로만 알 수 있다). 워커가 다시 시작해도 채팅 이름이 바로 붙게 저장한다 */
const PANES = 'panes'
const DAY_MS = 86_400_000
const DEFAULT_KEEP_DAYS = 7
/** 터미널이 닫혀 에이전트가 사라진 것을 거두는 주기. 상태 변화 자체는 이벤트로 바로 온다 */
const RESYNC_MS = 20_000
/** 워크스페이스 변경 이벤트가 몰릴 때 다시 읽기를 미루는 시간 */
const SYNC_DEBOUNCE_MS = 1_000
const PUBLISH_MS = 1_000
/** 채팅 세션 제목을 다시 읽는 최소 간격 */
const TITLES_MS = 60_000
/** 쉬는(inactive·터미널 0개) 워크스페이스까지 모두 읽는 간격. 채팅 창만 있는 워크스페이스가 이렇게 보인다 */
const IDLE_SWEEP_MS = 120_000
/** 에이전트가 대화 이름을 정하기 전에 띄우는 기본 탭 제목 (소문자, 앞 기호 뗀 값) */
const GENERIC_TITLES = new Set(['claude', 'claude code'])
/** 승인 대기로 바뀐 뒤 화면이 그려질 때까지 기다렸다 읽는 시간, 읽기 사이 간격, 한 승인 대기당 최대 읽기 횟수 */
const PREVIEW_DELAY_MS = 700
const PREVIEW_GAP_MS = 200
const PREVIEW_TRIES = 2
/** 한 번에 읽는 줄 수: 미리보기 / 승인 대기 화면 다시 보기 */
export const PREVIEW_LINES = 60
export const WAIT_LINES = 30
/** 승인 대기 화면을 다시 보는 간격들. 테스트가 줄여 쓸 수 있게 내보낸다 */
export const TIMING = {
  /** 승인 대기 중인 터미널 화면을 다시 읽는 간격 (허용을 눌렀는지 본다) */
  waitCheck: 3_000,
  /** 같은 상태가 이만큼 이어진 터미널(자리를 비운 승인 대기, 오래 도는 허용된 명령)은 waitSlow 간격으로만 읽는다 */
  waitSlowAfter: 120_000,
  waitSlow: 10_000,
  /** 작업 중으로 바꾼 지 이 시간이 안 돼 승인 창이 다시 뜨면 알림은 다시 띄우지 않는다 (방금 허용을 누른 사람이 보고 있다) */
  renotifyAfter: 10_000,
  /** 작업 중으로 바꿔 둔 줄에 Orca 가 승인 대기를 다시 알릴 때, 목록을 다시 읽는 최소 간격 */
  waitResync: 15_000,
  /** 앞에 있는 탭을 빠르게 확인하는 간격. 결과가 frontIdleAfter 번 내리 같으면 frontIdle 간격으로 늦춘다 */
  front: 2_500,
  frontIdle: 6_000,
  frontIdleAfter: 8,
  /** orca 명령이 실패하면 이만큼 다시 실행하지 않는다 */
  cliRetry: 60_000,
  /** 다시 읽기(sync) 때 배치 정보가 이보다 오래됐으면 먼저 읽는다 */
  layoutFresh: 10_000,
  /** 탭 이름(orca agent list)을 다시 읽는 간격. 행이 있는 터미널의 제목·자리가 바뀌었거나 터미널 행이 새로 생기면 다음 sync 에 바로 읽는다 */
  names: 60_000,
  /** 배치 정보·탭 이름을 못 읽는 일이 이어져도 마지막으로 읽은 탭 이름을 이만큼은 쓴다 */
  namesKeep: 10 * 60_000,
  /** 탭 이름이 바뀌어 다시 읽기(sync)를 앞당기는 것은 이 간격에 한 번만 (그 사이 바뀐 것은 20초마다 도는 sync 가 맞춘다) */
  renameSync: 10_000,
  /** 워크스페이스를 바꾸거나 칩으로 터미널을 연 뒤, Orca 가 탭 전환을 반영할 때까지 기다렸다 읽는다 */
  focusSettle: 300,
  /** 느린 간격(frontIdle)으로 이만큼 내리 같으면(약 10분) 빠른 확인을 멈추고 20초마다 도는 sync 의 읽기에만 맡긴다 */
  frontStopAfter: 100
}
/** orca 명령 실행. 테스트가 바꿔 낀다 */
export const CLI = { run: runOrca, openKimi: openKimiWork }
const LAYOUT_ARGS = ['terminal', 'list', '--include-visual-layouts', '--json', '--limit', '100'] as const
/** 탭 표시 이름 (터미널·채팅 에이전트의 title) */
const NAME_ARGS = ['agent', 'list', '--json'] as const
/** 작업 중이 이만큼 이어진 터미널부터, 이 간격으로 맨 아래 줄을 읽어 백그라운드 셸만 도는지 본다 */
const BG_MIN_MS = 60_000
const BG_CHECK_MS = 60_000
/** 패널의 '살아 있음' 신호(3초마다)가 이만큼 끊기면 패널이 닫혔거나 Orca 가 '응답 없음'으로 멈춘 것 */
const PANEL_STALE_MS = 7_000
/** 사이드바를 연 뒤 패널이 다시 신호를 보내기를 기다리는 시간 */
const PANEL_WAIT_MS = 2_000

/** 승인 대기 중인 줄을 화면으로 본 결과. state 는 Orca 가 준 상태(되돌릴 때 쓴다), resumedAt 은 작업 중으로 바꾼 시각 */
/** 승인 대기 하나에서 화면으로 알아낸 것.
 *  sawDialog: 이 대기에서 승인 창을 봤다. resumedAt: 승인 창이 사라지고 일하는 표시가 보여 작업 중으로 바꾼 시각.
 *  waitSince: 바꾸기 전 승인 대기의 since (되돌릴 때 쓴다). unsure: 바꾼 뒤 일하는 표시도 승인 창도 안 보인 횟수 */
type Wait = { state: 'blocked' | 'waiting'; sawDialog: boolean; resumedAt?: number; waitSince?: number; unsure?: number }
const isWaiting = (s: AgentState): s is 'blocked' | 'waiting' => s === 'blocked' || s === 'waiting'

type Workspace = { id: string; name: string; project?: string | null; status?: { state: string; terminalCount: number } }

/** 칩에 보일 프로젝트 이름. Orca 가 준 것만 쓴다 (프로젝트 묶음 폴더처럼 주지 않으면 보이지 않는다) */
export function projectOf(w: Pick<Workspace, 'project'>): string {
  return w.project?.trim() ?? ''
}

let deactivateHook: (() => Promise<void>) | null = null

export default function activate(orca: OrcaWorkerApi, kimiRoot = KIMI_ROOT): void {
  const rows = new Map<string, Row>()
  let kimi: ReturnType<typeof watchKimi> | undefined
  let kimiLoaded = false
  const keepMark = (key: string) => rows.has(key) || (!kimiLoaded && key.startsWith(KIMI_PREFIX))
  const names = new Map<string, string>()
  /** 워크스페이스 id → 프로젝트(레포) 이름 */
  const projects = new Map<string, string>()
  /** 이벤트의 pane 키 → 목록 키 (이벤트에 터미널 id 가 빠져 와도 같은 줄로 모으려고) */
  const paneAlias = new Map<string, string>()
  /** 에이전트 세션 id → 목록 키 */
  const sessionAlias = new Map<string, string>()
  /** 마지막으로 이벤트가 그 줄을 바꾼 시점의 sync 세대 */
  const touchedGen = new Map<string, number>()
  /** 승인 대기 중인 줄을 화면으로 본 결과 (아래 '허용한 뒤 다시 일하는지') */
  const waits = new Map<string, Wait>()
  /** 승인 대기 화면을 마지막으로 읽은 시각 (오래 이어진 대기는 드물게 읽는다) */
  const waitReadAt = new Map<string, number>()
  /** Orca 가 승인 대기를 다시 알려, 드물게 읽는 중이어도 다음 바퀴에 꼭 볼 줄 */
  const waitUrgent = new Set<string>()
  let waitResyncAt = 0
  let dismissed = new Map<string, number>()
  /** 지난 실행에서 저장해 둔 확인함·× 표시 가운데, 지금 상태에도 맞는지 아직 목록과 맞춰 보지 않은 줄 (settleMarks) */
  const unchecked = new Set<string>()
  let gen = 0
  let ready = false // 첫 sync 가 끝나기 전에는 알림을 띄우지 않는다
  let stopped = false
  let rev = 0
  /** 처음엔 이 컴퓨터의 언어, 패널이 열리면 Orca UI 언어로 맞춘다 */
  let lang: Lang = langOf(Intl.DateTimeFormat().resolvedOptions().locale)
  /** 저장해 둔 Orca locale 문자열, 패널이 이번 실행에서 언어를 알려 줬는지 */
  let savedLocale: string | null = null
  let panelLocaleSet = false
  let panelAliveAt = 0
  let panelLatest = { id: '', mountedAt: 0 }
  /** 완료·확인함 보관 기간 (설정 keepDays, 0 이면 계속 보관) */
  let keepMs = DEFAULT_KEEP_DAYS * DAY_MS
  let hidden = new Map<string, number>()
  let stops = new Map<string, number>()
  /** 지난 실행에서 저장해 둔 멈춤 표시 가운데, 지금 상태에도 맞는지 아직 목록과 맞춰 보지 않은 줄 (settleMarks) */
  const uncheckedStops = new Set<string>()
  /** 지금 Orca 에서 보고 있는 워크스페이스 (workspace.changed). 칩에 눈 표시를 붙일 때만 쓴다 */
  let focus: Focus = null
  /** 패널이 화면에 보이는지 (panel.alive 의 visible. 알려 주지 않으면 보이는 것으로 본다) */
  let panelVisible = true

  // orca 명령으로 읽은 탭 줄 정보 (아래 '탭 이름·앞에 있는 탭')
  /** 터미널 id → 탭 자리 (앞/뒤를 볼 때만 쓴다). 못 읽었거나 실패하면 null (= behind 를 붙이지 않는다) */
  let layout: Layout | null = null
  let layoutAt = 0
  /** 마지막으로 읽어 낸 배치 정보 (터미널 id → paneKey·창 제목을 찾을 때 쓴다). 실패해도 TIMING.namesKeep 동안은 둔다 */
  let nameLayout: Layout | null = null
  let nameLayoutAt = 0
  /** 에이전트 목록(orca agent list)의 paneKey → 탭 표시 이름. 채팅과 터미널을 따로 둔다 (실패해도 마지막으로 읽은 값을 둔다) */
  let chatNames = new Map<string, string>()
  let termNames = new Map<string, string>()
  /** 마지막으로 읽기를 시작한 시각과 읽어 낸 시각 */
  let namesAt = 0
  let namesOkAt = 0
  /** 다음 sync 에 이름을 바로 읽어야 한다: 행이 있는 터미널의 자리·제목이 바뀌었거나 터미널 행이 새로 생겼다 */
  let namesStale = false
  /** 이름 읽기가 실패한 뒤 이 시각까지는 다시 읽지 않는다 (배치 정보와 따로) */
  let namesRetryAt = 0
  let namesFailing = false
  /** 채팅 행 key → paneKey (storage 'panes') */
  const chatPanes = new Map<string, string>()
  /** 마지막 배치 정보 읽기(orca terminal list) 결과. null = 아직 한 번도 안 읽음. 진단 정보의 tabs */
  let cliState: 'ok' | 'none' | 'error' | null = null
  /** 실패한 뒤 이 시각까지는 다시 실행하지 않는다 */
  let cliRetryAt = 0

  const minor = () => (orca.api.major > 1 ? 99 : orca.api.minor)
  const retryAfter = (e: unknown) => (e as { retryAfterMs?: number })?.retryAfterMs ?? 2_000

  /** 목록에 보일 세션: × 로 지운 것과 보관 기간이 지난 완료는 뺀다 */
  const visible = (now = Date.now()) =>
    [...rows.values()].filter((r) => !hidden.has(r.key) && !expired(r, now, keepMs))

  const snapshot = (): Snapshot => {
    const list = sortRows(visible())
    const here = focusedKeys(list, focus)
    // 보고 있는 워크스페이스의 터미널 행인데 그 탭이 다른 터미널 탭 뒤에 있는 것이 확실하면 behind (배치 정보에 없으면 붙이지 않는다)
    const behind = (r: Row) => !!r.terminalId && layout?.get(r.terminalId)?.front === false
    return {
      rev: ++rev,
      rows: here.size ? list.map((r) => (here.has(r.key) ? { ...r, here: true, ...(behind(r) ? { behind: true } : {}) } : r)) : list,
      counts: countByCategory(list)
    }
  }

  // ── 패널·상태 표시줄 갱신 ──────────────────────────────────────────────
  let postTimer: ReturnType<typeof setTimeout> | null = null
  let lastPanel = ''
  let lastStatus = ''
  let postAt = 0
  /** 패널·상태 표시줄에 보낸다. 잦은 갱신은 1초씩 모으고, 사람이 누른 동작(delay 0)은 기다리던 것도 당겨서 바로 보낸다 */
  const publish = (delay = PUBLISH_MS) => {
    if (stopped) return
    const at = Date.now() + delay
    if (postTimer) {
      if (at >= postAt) return
      clearTimeout(postTimer)
    }
    postAt = at
    postTimer = setTimeout(() => {
      postTimer = null
      if (stopped) return
      const snap = snapshot()
      const panelSig = JSON.stringify(snap.rows)
      if (panelSig !== lastPanel) {
        lastPanel = panelSig
        orca.panels.post('sessions.changed', snap)
      }
      const status = {
        id: STATUS_ITEM,
        text: statusLine(snap.rows, snap.counts, lang),
        icon: statusIcon(snap.counts),
        tone: statusTone(snap.counts),
        tooltip: t(lang).tooltip(snap.counts)
      } as const
      const statusSig = JSON.stringify(status)
      if (statusSig === lastStatus) return
      lastStatus = statusSig // 보내는 중에 또 보내지 않게 먼저 적고, 실패하면 지워서 다시 보낸다
      orca.host.call('statusBar.update', status).catch((e) => {
        if (lastStatus === statusSig) lastStatus = ''
        publish(retryAfter(e))
      })
    }, delay)
  }

  // ── 완료 확인 표시 저장 (바뀌었을 때만) ────────────────────────────────
  /** 저장할 모양: 키 순서로 늘어놓은 객체 (같은 내용이면 같은 글자가 되게) */
  const byKey = (marks: ReadonlyMap<string, number>) => Object.fromEntries([...marks].sort(([a], [b]) => a.localeCompare(b)))
  let lastSaved = ''
  const saveDismissed = () => {
    const obj = byKey(dismissed)
    const sig = JSON.stringify(obj)
    if (sig === lastSaved) return
    lastSaved = sig
    orca.storage.set(DISMISSED, obj).catch(() => {
      if (lastSaved === sig) lastSaved = ''
    })
  }

  let lastHidden = ''
  /** prune: 모든 워크스페이스를 다 읽어 낸 뒤에만 사라진 세션 표시를 버린다 (일부만 읽힌 때 버리면 안 됨) */
  const saveHidden = (prune = false) => {
    if (prune) for (const key of [...hidden.keys()]) if (!keepMark(key)) hidden.delete(key)
    const obj = byKey(hidden)
    const sig = JSON.stringify(obj)
    if (sig === lastHidden) return
    lastHidden = sig
    orca.storage.set(HIDDEN, obj).catch(() => {
      if (lastHidden === sig) lastHidden = ''
    })
  }

  let lastStops = ''
  const saveStops = () => {
    const obj = byKey(stops)
    const sig = JSON.stringify(obj)
    if (sig === lastStops) return
    lastStops = sig
    orca.storage.set(STOPPED, obj).catch(() => {
      if (lastStops === sig) lastStops = ''
    })
  }

  let lastPanes = ''
  const panesObj = () => Object.fromEntries([...chatPanes].sort(([a], [b]) => a.localeCompare(b)))
  /** prune: saveHidden 과 같다 (모든 워크스페이스를 다 읽어 낸 뒤에만 사라진 행의 paneKey 를 버린다) */
  const savePanes = (prune = false) => {
    if (prune) for (const key of [...chatPanes.keys()]) if (!rows.has(key)) chatPanes.delete(key)
    const obj = panesObj()
    const sig = JSON.stringify(obj)
    if (sig === lastPanes) return
    lastPanes = sig
    orca.storage.set(PANES, obj).catch(() => {
      if (lastPanes === sig) lastPanes = ''
    })
  }

  /** 보관 기간 설정 (일, 정수). 0 이하 = 계속 보관, 숫자가 아니면 기본 7일 */
  const loadKeep = async () => {
    const v = await orca.settings.get('keepDays').catch(() => undefined)
    const days = typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : DEFAULT_KEEP_DAYS
    keepMs = days * DAY_MS
  }

  const notify = async (kind: 'waiting' | 'stopped' | 'done', row: Row, requests?: string[]) => {
    const settings = await orca.settings.get().catch(() => ({ notifyKimiDone: false, notifyWaiting: !row.external }) as Record<string, unknown>)
    // 멈춤은 사람이 봐야 하는 일이라 승인 알림 설정을 따른다 (완료 알림은 기본으로 꺼져 있다)
    const on = kind !== 'done' ? settings.notifyWaiting !== false
      : row.external ? settings.notifyKimiDone !== false : settings.notifyDone === true
    if (!on || stopped) return
    if (requests) {
      kimi?.refresh(false)
      if (!requests.some((id) => pending.get(row.key)?.ids.includes(id))) return
    }
    const m = t(lang)
    const head = kind === 'waiting' ? m.notifyWaiting : kind === 'stopped' ? m.notifyStopped : m.notifyDone
    const body = row.external ? (kind === 'waiting' ? m.kimiWaitingBody : m.kimiDoneBody) : displayTitle(row, lang)
    await orca.host
      .call('notifications.show', { title: `${head} — ${row.workspaceName || m.currentWorkspace}`, body })
      .catch(() => {})
  }

  /** 상태 하나를 반영하고, 사람이 봐야 하는 상태로 새로 바뀌었으면 알린다 */
  const apply = (next: Row) => {
    const prev = rows.get(next.key)
    const changed = !prev || prev.state !== next.state
    // Orca 가 승인 대기가 아니라고 하거나 새로 승인 대기가 됐으면, 화면으로 한 추정은 버리고 처음부터 다시 본다
    // (작업 중으로 바꿔 둔 줄에 다시 온 승인 대기 이벤트는 여기까지 오지 않는다: 이벤트 처리에서 화면부터 다시 본다)
    if (!isWaiting(next.state) || changed) waits.delete(next.key)
    // 새 터미널 행인데 그 창의 이름이 목록에 없으면(배치에 그 터미널이 없을 때 포함) 다음 sync 에 이름을 읽는다
    if (!prev && next.terminalId && !termNames.has(paneKey(nameLayout?.get(next.terminalId)))) namesStale = true
    // 완료 확인 표시는 완료 상태로 남아 있는 동안만 유지. 처음 보는 세션은 저장해 둔 표시를 따른다
    let isDismissed = false
    if (next.state === 'done') isDismissed = prev ? !changed && prev.dismissed : dismissed.has(next.key)
    // 멈춤(실패·중단으로 끝남)은 판정이 실린 이벤트만 알려 준다 (next.stopped 가 true·false).
    // 판정 없이 온 줄(목록, 옛 Orca 의 이벤트)은 같은 완료에 머무는 동안 앞의 판정을 잇고, 처음 보는 완료 줄은 저장해 둔 표시를 따른다
    let isStopped = false
    if (next.state === 'done') isStopped = next.stopped ?? (prev ? !changed && prev.stopped === true : stops.has(next.key))
    // Orca 는 undefined 값이 든 응답을 "JSON 이 아님"으로 거절한다 → 값이 없는 필드는 아예 넣지 않는다
    const { chat: _c, preview: _p, background: _b, stopped: _s, ...base } = next
    const chat = next.chat ?? prev?.chat
    const preview = changed ? undefined : prev?.preview // 상태가 바뀌면 예전 미리보기는 버린다
    const background = changed ? undefined : prev?.background // 백그라운드 판정도 상태가 바뀌면 다시
    // × 로 지운 세션은 다시 일하면 다시 보인다: 상태가 바뀌었거나, 처음 보는 줄(재시작 직후)인데 완료가 아니면 숨김을 푼다.
    // 처음 보는 완료 줄은 저장한 숨김을 따르고, 지운 뒤에 새로 끝난 것인지는 목록을 읽을 때 가린다 (settleMarks)
    if ((prev ? prev.state !== next.state : next.state !== 'done') && hidden.delete(next.key)) saveHidden()
    const row: Row = {
      ...base,
      ...(chat ? { chat: true } : {}),
      ...(preview ? { preview } : {}),
      ...(background ? { background } : {}),
      ...(isStopped ? { stopped: true } : {}),
      dismissed: isDismissed,
      since: changed || !prev || (next.external && next.state === 'waiting') ? next.since : prev.since
    }
    rows.set(row.key, row)
    if (!row.dismissed) dismissed.delete(row.key)
    else if (!dismissed.has(row.key)) mark(dismissed, row)
    if (!row.stopped) {
      uncheckedStops.delete(row.key)
      stops.delete(row.key)
    } else if (!stops.has(row.key) || (next.stopped === true && uncheckedStops.has(row.key))) {
      // 이번 실행에서 알게 된 멈춤 (저장해 둔 표시가 있어도 이벤트가 방금 알려 줬으면 새로 적는다). 시각은 mark 와 같은 기준
      uncheckedStops.delete(row.key)
      stops.set(row.key, Math.max(Date.now(), row.since))
    }
    if (ready && !row.external) {
      const kind = notifyKind(prev?.state, row.state, row.stopped === true, prev?.stopped === true)
      // 이미 확인했거나 × 로 지운 완료에 판정이 뒤늦게 붙은 것은 알리지 않는다 (상태가 바뀌어 들어온 줄은 위에서 그 표시가 풀려 있다)
      const handled = row.state === 'done' && !changed && (row.dismissed || hidden.has(row.key))
      if (kind && !handled) void notify(kind, row)
    }
  }

  const forget = (key: string) => {
    rows.delete(key)
    touchedGen.delete(key)
    previewed.delete(key)
    waits.delete(key)
    waitReadAt.delete(key)
    waitUrgent.delete(key)
    bgCheckedAt.delete(key)
    for (const [k, v] of paneAlias) if (v === key) paneAlias.delete(k)
    for (const [k, v] of sessionAlias) if (v === key) sessionAlias.delete(k)
    chatPanes.delete(key)
  }

  /**
   * 목록이 알려 준 상태와 그 시작 시각(stateStartedAt)에 확인함·×·멈춤 표시를 맞춘다 (이벤트에는 시작 시각이 없어 목록을 읽을 때 한다).
   * - 지난 실행에서 저장해 둔 표시는 그 표시를 한 때의 완료에만 맞는다. 워커가 꺼져 있던 사이 세션이 다시 일했으면
   *   (지금 완료가 아니거나, 표시한 뒤에 새로 끝났으면) 버린다. 줄마다 한 번만 가리고, 켜져 있는 동안의 변화는 apply 가 본다.
   * - 이번 실행에서 한 표시인데 완료 시각이 그보다 뒤로 적혀 있으면 시계가 어긋난 것이다. 표시 시각은 이 컴퓨터의 시계로 적고
   *   완료 시각은 Orca 가 적는데, 원격 세션의 완료 시각은 그쪽 컴퓨터의 시계다 → 표시 시각을 그 완료 시각으로 올려 둔다.
   *   안 그러면 다음에 다시 시작했을 때 같은 완료를 "표시한 뒤의 새 완료"로 잘못 보고 표시를 버린다.
   * 시계가 어긋난 원격 세션에 남는 한계: 이벤트로 안 완료를 표시하고 다음 목록 읽기 전에 다시 시작하면 그쪽 시계가 앞설 때 표시가
   * 한 번 풀릴 수 있고, 그쪽 시계가 늦으면 표시한 직후의 새 완료를 알아채지 못할 수 있다 (뒤의 것은 0.12.0 까지의 동작과 같다).
   */
  const settleMarks = (key: string, state: AgentState, startedAt: number) => {
    const stored = unchecked.delete(key)
    const storedStop = uncheckedStops.delete(key)
    for (const marks of [hidden, dismissed, stops]) {
      const markedAt = marks.get(key)
      if (markedAt === undefined || (state === 'done' && startedAt <= markedAt)) continue
      if (state === 'done' && !(marks === stops ? storedStop : stored)) {
        marks.set(key, startedAt)
        continue
      }
      marks.delete(key)
      const row = rows.get(key)
      if (marks === dismissed && row?.dismissed) rows.set(key, { ...row, dismissed: false })
      if (marks === stops && row?.stopped) {
        // 꺼져 있던 사이의 새 완료는 어떻게 끝났는지 알 수 없다 → 완료로 둔다
        const { stopped: _s, ...rest } = row
        rows.set(key, rest)
      }
    }
  }

  /** 사람이 방금 한 표시를 적는다. 그 완료 시각(Orca 가 적은 것)이 이 컴퓨터의 시계보다 앞서 있으면 그 시각으로 둔다 (settleMarks) */
  const mark = (marks: Map<string, number>, row: Row) => {
    unchecked.delete(row.key)
    marks.set(row.key, Math.max(Date.now(), row.since))
  }

  // ── 채팅 세션 제목 ─────────────────────────────────────────────────────
  // 채팅 창 에이전트는 터미널 제목이 없어 "claude" 로만 보인다. Orca 세션 기록에서 제목을 가져온다
  let sessionTitles = new Map<string, string>()
  let titlesAt = 0
  let titlesLoading = false
  let idleSweepAt = 0
  /** 지난 바퀴에 못 읽은 워크스페이스. 쉬는 워크스페이스여도 다음 바퀴에 다시 읽는다: 다 읽어 내기 전에는
   *  사라진 세션의 표시를 버리지 않는데, 다시 읽지 않으면 "못 읽은 것이 없는 바퀴"가 되어 그 표시가 버려진다 */
  let unread = new Set<string | null>()

  // ── 문제 제보용 진단 정보 (개수·버전만) ──────────────────────────────────
  const recentErrors: string[] = []
  /** 로그에 남기고, 제보에 붙이도록 최근 5줄을 기억한다 */
  const logError = (msg: string) => {
    orca.log(msg)
    recentErrors.push(`${new Date().toTimeString().slice(0, 8)} ${msg}`)
    if (recentErrors.length > 5) recentErrors.shift()
  }
  let syncStats = { total: 0, read: 0, idle: 0, failed: 0 }
  let lastSyncAt: number | null = null
  /** 제목이 비었거나, 에이전트 이름·기본 제목("Claude Code" 등) 그대로면 쓸모없는 제목으로 본다
   *  (표시 이름은 패널이 언어에 맞게 붙인다). Claude Code 는 대화 주제를 정하기 전, 또는 주제 요약을 하지 않는
   *  환경(부가 모델 호출을 끈 경우 등)에서 탭 제목을 "✳ Claude Code" 로 둔다 → 앞 기호를 떼고 비교한다 */
  const goodTitle = (title: string | null | undefined, agentName: string | null) => {
    const t = title?.trim()
    if (!t) return ''
    const bare = t.replace(/^[^\p{L}\p{N}]+/u, '').trim().toLowerCase()
    if (!bare || bare === agentName?.trim().toLowerCase() || GENERIC_TITLES.has(bare) || /^terminal(\s+\d+)?$/.test(bare)) return ''
    return t
  }
  /** 세션 기록 제목은 첫 메시지 앞부분일 수 있다 → 첫 줄만, 짧게 */
  const historyTitle = (title: string) => cut(title.split('\n')[0].trim(), 60)
  /** sync 를 붙잡지 않도록 따로 돌고, 끝나면 패널을 갱신한다.
   *  전체 기록은 최근 200개뿐이라 며칠 지난 세션은 빠진다 → 제목이 빈 줄이 있는 워크스페이스는 따로 읽는다 */
  const loadSessionTitles = (workspaceIds: ReadonlySet<string>) => {
    if (titlesLoading || stopped || Date.now() - titlesAt < TITLES_MS || minor() < 9) return
    titlesLoading = true
    titlesAt = Date.now()
    void (async () => {
      try {
        const lists = await Promise.all([
          orca.host.call('agent.listSessions', { limit: 200 }),
          ...[...workspaceIds].map((workspaceId) =>
            orca.host.call('agent.listSessions', { workspaceId, limit: 50 }).catch(() => ({ sessions: [] }))
          )
        ])
        const next = new Map<string, string>() // 지금 기록에 있는 것만 둔다 (계속 쌓이지 않게)
        for (const { sessions } of lists) for (const s of sessions) if (s.title?.trim()) next.set(s.sessionId, historyTitle(s.title))
        sessionTitles = next
      } catch (e) {
        logError(`세션 제목을 읽지 못함: ${(e as Error).message}`)
        return
      } finally {
        titlesLoading = false
      }
      let changed = false
      for (const [sessionId, key] of sessionAlias) {
        const row = rows.get(key)
        const title = goodTitle(sessionTitles.get(sessionId), row?.agent ?? null)
        // 채팅 줄, 그리고 탭 제목이 기본값이라 제목이 없는 터미널 줄을 채운다
        if (row && title && !goodTitle(row.title, row.agent)) {
          rows.set(key, { ...row, title })
          changed = true
        }
      }
      if (changed) publish()
    })()
  }

  // ── 탭 이름·앞에 있는 탭 (orca 명령) ───────────────────────────────────
  // 플러그인 API 에는 탭 이름도, 어느 탭이 앞인지도 없다. 이 컴퓨터의 orca 명령을 실행해 읽는다 (src/cli.ts, 해석은 src/tabs.ts).
  // 명령을 못 쓰면 layout 이 null 로 남아 0.15.1 과 똑같이 보인다. 실패하면 TIMING.cliRetry 동안 다시 실행하지 않는다.
  // 탭 이름은 앞/뒤와 따로 마지막으로 읽어 낸 값(nameLayout)을 쓴다 → 한 번 실패해도 제목이 흔들리지 않는다
  const cliWaiting = () => Date.now() < cliRetryAt
  /** 배치 정보 읽기 실패: 앞/뒤를 버리고(behind 없음) 잠시 쉰다. 오류 로그는 상태가 바뀐 때만 한 번. 탭 이름은 둔다 */
  const cliFailed = (state: 'none' | 'error', message: string) => {
    const hadBehind = !!layout && [...layout.values()].some((p) => !p.front)
    layout = null
    layoutAt = 0
    cliRetryAt = Date.now() + TIMING.cliRetry
    if (cliState !== state) {
      cliState = state
      logError(`탭 정보를 읽지 못함 (orca 명령): ${message}`)
    }
    if (hadBehind) {
      wakeFront()
      if (ready) publish(0)
    }
  }
  /** 마지막으로 sync 를 앞당긴 시각 (TIMING.renameSync) */
  let renameSyncAt = 0
  let layoutRun: Promise<'changed' | 'same' | false> | null = null
  /** 배치 정보를 읽는다. 한 번에 하나만 돌고, 겹친 요청은 같은 결과를 기다린다. 앞/뒤가 바뀌었으면 'changed' (제목만 바뀐 것은 'same').
   *  quiet: 다시 읽기(sync)가 부른 것 → 그 sync 가 제목을 맞추고 패널에 보내므로 여기서는 알리지 않는다 */
  const refreshLayout = (quiet = false): Promise<'changed' | 'same' | false> => {
    layoutRun ??= (async () => {
      let res
      try {
        res = await CLI.run(LAYOUT_ARGS)
      } catch {
        res = { ok: false as const, reason: 'error' as const, message: '실행하지 못함' }
      }
      if (stopped) return false
      const next = res.ok ? parseLayout(res.json) : null
      if (!next) {
        cliFailed(res.ok ? 'error' : res.reason, res.ok ? '응답 모양이 다름' : res.message)
        return false
      }
      const frontChanged = !sameFront(layout, next)
      // 행이 있는 터미널의 자리·제목(창 title 포함)이 바뀌었으면 탭 이름도 바뀌었을 수 있다 → 다음 sync 에 에이전트 목록을 다시 읽는다
      const terms = [...rows.values()].filter((r) => r.terminalId).map((r) => r.terminalId as string)
      if (terms.some((id) => !sameTitles(nameLayout?.get(id), next.get(id)))) namesStale = true
      // 눈에 보이는 탭(자리·탭 title·창 제목)이 바뀌었으면 sync 를 앞당겨 행 제목을 맞춘다. 창 title 만 바뀐 것은 다음 sync 에 맡긴다
      const renamed = terms.some((id) => !sameTab(nameLayout?.get(id), next.get(id)))
      layout = next
      layoutAt = Date.now()
      nameLayout = next
      nameLayoutAt = layoutAt
      cliState = 'ok'
      // 빠른 확인은 앞/뒤를 보는 것이라 앞/뒤가 바뀐 때만 깨운다. 제목은 에이전트가 자주 바꾸고(이름을 안 바꾼 탭은 탭 title 도
      // 터미널 제목을 따라간다) 앞/뒤와 상관없다 → 제목 때문에 깨우면 빠른 확인이 느려지지도 멈추지도 않는다
      if (frontChanged) wakeFront()
      if (!quiet && ready) {
        // 탭이 바뀐 행이 있으면 다시 읽어 제목을 맞추고(TIMING.renameSync 에 한 번), 앞/뒤가 바뀌었으면 바로 보낸다
        if (renamed && Date.now() - renameSyncAt >= TIMING.renameSync) {
          renameSyncAt = Date.now()
          syncSoon()
        }
        if (frontChanged) publish(0)
      }
      return frontChanged ? 'changed' : 'same'
    })().finally(() => {
      layoutRun = null
    })
    return layoutRun
  }
  /** 탭 표시 이름(터미널·채팅)을 에이전트 목록에서 읽는다.
   *  실패해도 배치 정보·진단 상태는 건드리지 않고 이전 이름을 둔다. 자기 재시도 시각만 둔다.
   *  실패가 TIMING.namesKeep 넘게 이어지면 이름을 모두 버린다 (영영 옛 이름에 묶이지 않게) */
  const refreshNames = async () => {
    namesAt = Date.now()
    namesStale = false // 읽는 사이 생긴 변화는 다시 켜진다
    let res
    try {
      res = await CLI.run(NAME_ARGS)
    } catch {
      res = { ok: false as const, reason: 'error' as const, message: '실행하지 못함' }
    }
    if (stopped) return
    const next = res.ok ? parseNames(res.json) : null
    if (next) {
      chatNames = next.chat
      termNames = next.terminal
      namesOkAt = Date.now()
      namesFailing = false
      return
    }
    namesRetryAt = Date.now() + TIMING.cliRetry
    if (!namesFailing) logError(`탭 이름을 읽지 못함 (orca 명령): ${res.ok ? '응답 모양이 다름' : res.message}`)
    namesFailing = true
    if (Date.now() - namesOkAt >= TIMING.namesKeep) {
      chatNames = new Map()
      termNames = new Map()
    }
  }
  let settleTimer: ReturnType<typeof setTimeout> | null = null
  /** 보고 있는 워크스페이스가 바뀌었거나 칩으로 터미널을 연 때: 앞에 있는 탭이 바뀌었을 수 있으니
   *  Orca 가 탭 전환을 반영할 시간(TIMING.focusSettle)을 둔 뒤 한 번 읽는다. 겹친 호출은 하나로 */
  const layoutNow = () => {
    if (stopped) return
    wakeFront()
    if (cliWaiting() || settleTimer) return
    settleTimer = setTimeout(() => {
      settleTimer = null
      if (!stopped && !cliWaiting()) void refreshLayout()
    }, TIMING.focusSettle)
    ;(settleTimer as { unref?: () => void }).unref?.()
  }

  // 앞 탭 빠른 확인: 패널이 살아 있고 보이며, 보고 있는 워크스페이스에 터미널 행이 둘 이상일 때만 돈다.
  // 그때만 앞/뒤 구분이 칩에 드러나기 때문이다. 패널의 '살아 있음' 신호(3초마다)가 멈춘 타이머를 다시 깨운다.
  // 간격은 세 단계: front → (frontIdleAfter 번 같으면) frontIdle → (그 뒤 frontStopAfter 번 같으면) 멈춤 (sync 의 읽기에만 맡긴다)
  let frontTimer: ReturnType<typeof setTimeout> | null = null
  /** 앞/뒤가 내리 같았던 횟수. 앞/뒤가 바뀌면 어느 경로로 읽었든 0 */
  let frontSame = 0
  /** 세 번째 단계로 멈췄는가. 패널 신호·sync 로는 다시 깨우지 않고 wakeFront 로만 깨운다 */
  let frontStopped = false
  const frontWanted = () => {
    if (stopped || cliWaiting() || !panelVisible || Date.now() - panelAliveAt >= PANEL_STALE_MS) return false
    const list = visible()
    const here = focusedKeys(list, focus)
    return list.filter((r) => r.terminalId && here.has(r.key)).length >= 2
  }
  /** 다음 빠른 확인을 예약한다 (돌고 있으면 그대로) */
  const scheduleFront = () => {
    if (frontTimer || !frontWanted()) return
    frontTimer = setTimeout(async () => {
      try {
        if (frontWanted() && (await refreshLayout()) === 'same') frontSame++
      } finally {
        // 예외가 나도 다음 예약은 한다
        frontTimer = null
        if (frontSame >= TIMING.frontIdleAfter + TIMING.frontStopAfter) frontStopped = true
        else scheduleFront()
      }
    }, frontSame >= TIMING.frontIdleAfter ? TIMING.frontIdle : TIMING.front)
    ;(frontTimer as { unref?: () => void }).unref?.()
  }
  /** 멈춰 있던 빠른 확인을 (조건이 맞으면) 다시 시작한다. 다시 시작할 때는 빠른 간격부터 */
  const watchFront = () => {
    if (frontTimer || frontStopped || !frontWanted()) return
    frontSame = 0
    scheduleFront()
  }
  /** 처음 간격부터 다시 돈다: 앞/뒤가 바뀜, 보고 있는 워크스페이스가 바뀜, 칩으로 터미널을 엶, 패널이 가려졌다 다시 보임 */
  function wakeFront() {
    frontSame = 0
    frontStopped = false
    watchFront()
  }

  // ── 승인 대기 미리보기 ─────────────────────────────────────────────────
  // 승인을 기다리는 터미널의 마지막 몇 줄을 읽어 칩 아래에 보여 준다 (무엇을 묻는지).
  // 승인 창이 그려질 시간을 조금 준 뒤 읽고, 질문이 안 보이면 한 번만 더 읽는다
  const previewed = new Map<string, { since: number; tries: number; asked: boolean }>()
  let previewing = false
  let previewAgain = false
  let previewRetry: ReturnType<typeof setTimeout> | null = null
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const needsPreview = (row: Row) => {
    if (!(row.state === 'blocked' || row.state === 'waiting') || !row.terminalId) return false
    const p = previewed.get(row.key)
    return !p || p.since !== row.since || (!p.asked && p.tries < PREVIEW_TRIES)
  }
  const refreshPreviews = async (): Promise<void> => {
    if (stopped) return
    if (previewing) {
      previewAgain = true // 읽는 중에 들어온 요청은 끝난 뒤 한 번 더
      return
    }
    previewing = true
    try {
      do {
        previewAgain = false
        if (![...rows.values()].some(needsPreview)) break
        await sleep(PREVIEW_DELAY_MS)
        for (const row of [...rows.values()]) {
          if (stopped) return
          if (!needsPreview(row)) continue
          const p = previewed.get(row.key)
          const tries = p && p.since === row.since ? p.tries + 1 : 1
          let lines: string[]
          try {
            lines = (await orca.host.call('terminal.read', { terminalId: row.terminalId as string, maxLines: PREVIEW_LINES })).lines
          } catch (e) {
            logError(`터미널을 읽지 못함: ${(e as Error).message}`)
            if ((e as { code?: string }).code === 'rate_limited') {
              // 한도에 걸리면 멈추고 기다렸다가 다시 (이번 줄은 읽은 것으로 치지 않는다)
              if (!previewRetry) previewRetry = setTimeout(() => { previewRetry = null; void refreshPreviews() }, retryAfter(e))
              return
            }
            previewed.set(row.key, { since: row.since, tries: PREVIEW_TRIES, asked: false }) // 다른 실패는 다시 시도하지 않음
            continue
          }
          seeScreen(row.key, lines, row.since) // 승인 창을 봤는지 적어 둔다 (허용한 뒤 다시 일하는지 볼 때 쓴다)
          const now = rows.get(row.key)
          if (!now || now.since !== row.since) continue // 읽는 사이 상태가 바뀜 → 다음 바퀴에서
          const preview = previewLines(lines)
          previewed.set(row.key, { since: row.since, tries, asked: hasQuestion(preview) })
          if (preview.length) {
            rows.set(row.key, { ...now, preview })
            publish()
          }
          await sleep(PREVIEW_GAP_MS)
        }
      } while (!stopped && (previewAgain || [...rows.values()].some(needsPreview)))
    } finally {
      previewing = false
    }
  }

  // ── 허용한 뒤 다시 일하는지 (화면으로 추정) ───────────────────────────
  // Orca 는 승인 창에서 허용을 눌러도, 허용한 도구가 끝날 때까지 상태를 승인 대기로 둔다 (그 사이에는 훅 신호가 없다).
  // 오래 걸리는 명령을 허용하면 그동안 내내 '승인 필요'로 보인다 (issue #4). 그래서 승인 대기 중인 터미널을
  // TIMING.waitCheck 마다 다시 읽어, 봤던 승인 창이 사라지고 일하는 표시가 보이면 작업 중으로 바꾼다.
  // 화면 글자로 하는 추정이므로
  //  - 승인 창을 본 적이 있는 대기에만 쓴다 (승인을 터미널 밖에서 받는 대기는 건드리지 않는다)
  //  - 바꾼 뒤에도 Orca 가 승인 대기인 동안은 계속 읽어, 승인 창이 다시 뜨거나 일하는 표시가 사라지면 승인 필요로 되돌린다
  let waitTimer: ReturnType<typeof setTimeout> | null = null
  let waitChecking = false
  const watched = (row: Row) => !!row.terminalId && (isWaiting(row.state) || waits.get(row.key)?.resumedAt !== undefined)
  /** 터미널 화면을 한 번 읽은 결과를 그 줄에 반영한다. since 는 읽기 시작할 때 그 줄의 since,
   *  strict 는 Orca 가 방금 승인 대기를 다시 알려서 읽은 경우 */
  const seeScreen = (key: string, lines: readonly string[], since: number, strict = false) => {
    const row = rows.get(key)
    if (!row || row.since !== since) return // 읽는 사이 상태가 바뀌었다 → 옛 화면이므로 버린다
    const w = waits.get(key)
    const screen = waitScreen(lines)
    if (isWaiting(row.state)) {
      if (screen === 'dialog') waits.set(key, { state: row.state, sawDialog: true })
      else if (screen === 'busy' && w?.sawDialog) {
        const now = Date.now()
        const { preview: _p, ...rest } = row
        waits.set(key, { state: row.state, sawDialog: true, resumedAt: now, waitSince: row.since })
        rows.set(key, { ...rest, state: 'working', since: now })
        publish()
      }
      return
    }
    if (w?.resumedAt === undefined) return
    if (screen === 'busy') {
      if (w.unsure) waits.set(key, { ...w, unsure: 0 })
      return
    }
    // 일하는 표시가 한 번 안 보인 것은 화면을 다시 그리는 중일 수 있다 → 한 번 더 본다.
    // 다만 Orca 가 방금 승인 대기를 다시 알린 참이면(strict) 작업 중이라는 근거가 없으므로 바로 Orca 를 따른다
    if (screen === null && !w.unsure && !strict) {
      waits.set(key, { ...w, unsure: 1 })
      return
    }
    // 승인 창이 다시 떴거나(같은 턴의 다음 도구가 또 묻는다. Orca 는 계속 승인 대기라 새 이벤트가 안 올 수 있다),
    // 일하는 표시가 두 번 내리 안 보인다(작업 중이라는 근거가 사라졌다) → Orca 가 알려 준 승인 대기로 되돌린다
    const again = screen === 'dialog'
    const now = Date.now()
    const { background: _b, ...rest } = row
    // 다시 뜬 승인 창은 새로 묻는 것이니 지금부터, 근거가 사라진 것은 같은 대기이니 원래 시각부터 센다
    const back: Row = { ...rest, state: w.state, since: again ? now : w.waitSince ?? now }
    waits.set(key, { state: w.state, sawDialog: true })
    rows.set(key, back)
    if (!again) previewed.delete(key) // 같은 시각으로 되돌리므로, 미리보기는 다시 읽게 한다
    // 다시 뜬 승인 창만 알린다. 방금 허용을 누른 직후면 사람이 보고 있으니 그때도 알리지 않는다
    if (again && ready && now - w.resumedAt >= TIMING.renotifyAfter) void notify('waiting', back)
    publish()
    void refreshPreviews()
  }

  const checkWaits = async (): Promise<void> => {
    waitChecking = true
    let delay = TIMING.waitCheck
    try {
      for (const { key } of [...rows.values()]) {
        if (stopped) return
        const row = rows.get(key)
        const urgent = waitUrgent.delete(key) // 더는 보지 않는 줄의 표시도 여기서 지운다
        if (!row || !watched(row)) continue
        const now = Date.now()
        // 오래 이어진 줄은 드물게 읽는다. 다만 Orca 가 방금 승인 대기를 다시 알린 줄과,
        // 일하는 표시가 안 보여 한 번 더 확인해야 하는 줄은 바로 본다
        const soon = urgent || !!waits.get(key)?.unsure
        if (!soon && now - row.since >= TIMING.waitSlowAfter && now - (waitReadAt.get(key) ?? 0) < TIMING.waitSlow) continue
        waitReadAt.set(key, now)
        let lines: string[]
        try {
          lines = (await orca.host.call('terminal.read', { terminalId: row.terminalId as string, maxLines: WAIT_LINES })).lines
        } catch (e) {
          if (urgent) waitUrgent.add(key) // 못 읽었으니 다음 바퀴에 다시 바로 본다
          if ((e as { code?: string }).code === 'rate_limited') {
            // 한도에 걸리면 이번 바퀴는 그만두고, 알려 준 시간만큼 쉬었다가 다시 돈다
            delay = Math.max(delay, retryAfter(e))
            break
          }
          await sleep(PREVIEW_GAP_MS) // 닫힌 터미널 등 다른 실패: 이 줄은 다음 바퀴에 다시 본다
          continue
        }
        if (stopped) return
        seeScreen(key, lines, row.since, urgent)
        await sleep(PREVIEW_GAP_MS)
      }
    } finally {
      waitChecking = false
      watchWaits(delay)
    }
  }
  /** 볼 줄(승인 대기, 또는 화면을 보고 작업 중으로 바꿔 둔 줄)이 있는 동안만 돈다 */
  const watchWaits = (delay = TIMING.waitCheck) => {
    if (stopped || waitTimer || waitChecking || ![...rows.values()].some(watched)) return
    waitTimer = setTimeout(() => {
      waitTimer = null
      void checkWaits()
    }, delay)
    ;(waitTimer as { unref?: () => void }).unref?.()
  }

  // ── 백그라운드 셸만 도는 '작업 중' 가려내기 ───────────────────────────
  // Claude Code 는 답을 끝냈어도 백그라운드 셸(띄워 둔 서버 등)이 살아 있으면 계속 '작업 중'으로 보고한다.
  // 플러그인 API 에는 그 구분이 없어서, 오래 작업 중인 터미널의 맨 아래 줄을 가끔 읽어 추정한다
  const bgCheckedAt = new Map<string, number>()
  let bgChecking = false
  const needsBgCheck = (row: Row, now: number) =>
    row.state === 'working' &&
    !!row.terminalId &&
    now - row.since >= BG_MIN_MS &&
    now - (bgCheckedAt.get(row.key) ?? 0) >= BG_CHECK_MS
  const checkBackground = async (): Promise<void> => {
    if (bgChecking || stopped) return
    bgChecking = true
    try {
      for (const row of [...rows.values()]) {
        if (stopped) return
        if (!needsBgCheck(row, Date.now())) continue
        bgCheckedAt.set(row.key, Date.now())
        let lines: string[]
        try {
          lines = (await orca.host.call('terminal.read', { terminalId: row.terminalId as string, maxLines: 30 })).lines
        } catch (e) {
          if ((e as { code?: string }).code === 'rate_limited') {
            bgCheckedAt.delete(row.key) // 이번 것은 읽지 못했으니 다음 바퀴에 다시
            return
          }
          continue
        }
        const now = rows.get(row.key)
        if (!now || now.state !== 'working' || now.since !== row.since) continue // 읽는 사이 상태가 바뀜
        const shells = backgroundShells(lines)
        if ((shells ?? undefined) !== now.background) {
          const { background: _b, ...rest } = now
          rows.set(row.key, shells ? { ...rest, background: shells } : rest)
          publish()
        }
        await sleep(PREVIEW_GAP_MS)
      }
    } finally {
      bgChecking = false
    }
  }

  // Persist only digests. Keep resolved ids for the rest of this turn, including muted requests.
  const armed = new Set<string>()
  const announced: Approvals = new Map()
  let approvalsLoaded = false
  let pending: Approvals = new Map()
  let lastArmed = '[]'
  let saving = Promise.resolve()
  const updateKimi = (next: Row[], completed: Set<string>, approvals: Approvals) => {
    if (stopped) return
    pending = approvals
    if (next.length) kimiLoaded = true
    const keys = [...armed].sort()
    const sig = JSON.stringify(keys)
    if (sig !== lastArmed) {
      lastArmed = sig
      saving = saving.then(() => orca.storage.set(KIMI_RUNNING, keys)).catch(() => {
        if (lastArmed === sig) lastArmed = ''
        logError('Kimi Work: could not save running sessions')
      })
    }
    const seen = new Set<string>()
    for (const row of next) {
      seen.add(row.key)
      const prev = rows.get(row.key)
      if (row.state === 'unknown') {
        rows.set(row.key, row)
        continue
      }
      // SQLite's updated_at_ms may lag a live change. Use it only as the initial age.
      if (row.state !== 'waiting' && (completed.has(row.key) || (prev && prev.state !== 'unknown' && prev.state !== row.state))) row.since = Date.now()
      if (prev?.state === 'unknown') rows.delete(row.key)
      settleMarks(row.key, row.state, row.since)
      apply(row)
      if (completed.has(row.key)) void saving.then(() => notify('done', row))
      const current = approvals.get(row.key)
      if (!current || !approvalsLoaded) continue
      const last = announced.get(row.key)
      const seenIds = last?.turn === current.turn ? last.ids : []
      const fresh = current.ids.filter((id) => !seenIds.includes(id))
      if (!fresh.length) continue
      const mark = { turn: current.turn, ids: [...seenIds, ...fresh] }
      announced.set(row.key, mark)
      saving = saving.then(async () => {
        await orca.storage.set(KIMI_APPROVALS, Object.fromEntries(announced))
        if (pending.get(row.key)?.turn === mark.turn) await notify('waiting', row, fresh)
      }).catch(() => {
        if (announced.get(row.key) === mark) {
          if (last) announced.set(row.key, last)
          else announced.delete(row.key)
        }
        logError('Kimi Work: could not save approval marks')
      })
    }
    for (const [key, row] of rows) if (row.external && !seen.has(key)) rows.delete(key)
    saveDismissed()
    saveHidden()
    saveStops()
    publish()
  }

  // ── 전체 다시 읽기 ─────────────────────────────────────────────────────
  /** 모든 워크스페이스를 다시 읽어 목록을 맞춘다. 닫힌 터미널은 빠진다 */
  const syncOnce = async () => {
    if (ready) kimi?.refresh()
    // 탭 이름을 제목에 쓰려고 배치 정보를 먼저 읽는다 (보통 0.2초, 길어야 5초)
    if (Date.now() - layoutAt >= TIMING.layoutFresh && !cliWaiting()) await refreshLayout(true)
    if (stopped) return
    // 이어서 탭 표시 이름(에이전트 목록). 터미널 이름은 배치 정보가 있고 터미널 행이 있을 때(첫 sync 는 행을 아직 모른다),
    // 채팅 이름은 paneKey 를 아는 채팅 행이 있을 때만. namesStale 이거나 TIMING.names 가 지났을 때만 읽는다
    const termWanted = !!nameLayout?.size && (!ready || [...rows.values()].some((r) => r.terminalId))
    const readNames =
      (termWanted || chatPanes.size > 0) && Date.now() >= namesRetryAt && (namesStale || Date.now() - namesAt >= TIMING.names)
    if (readNames) await refreshNames()
    if (stopped) return
    // 배치 정보를 못 읽는 일이 TIMING.namesKeep 넘게 이어지면 탭 이름도 버린다 (영영 옛 이름에 묶이지 않게)
    if (nameLayout && !layout && Date.now() - nameLayoutAt >= TIMING.namesKeep) nameLayout = null
    // 이벤트를 "이번 sync 중에 건드림"으로 보는 구간은 명령 읽기 뒤부터 (0.15.1 과 같게)
    const myGen = ++gen
    // 행을 맞추는 사이 빠른 확인이 배치를 바꿔도 이름(termNames)과 어긋나지 않게, 이번 sync 의 배치를 잡아 둔다
    const placed = nameLayout
    let workspaces: Workspace[]
    try {
      const res = minor() >= 7
        ? await orca.host.call('workspace.list', { includeStatus: true })
        : await orca.host.call('workspace.list')
      workspaces = res.workspaces
    } catch (e) {
      logError(`workspace.list 실패: ${(e as Error).message}`)
      return
    }
    if (stopped) return
    names.clear()
    projects.clear()
    for (const w of workspaces) {
      names.set(w.id, w.name)
      const project = projectOf(w)
      if (project) projects.set(w.id, project)
    }

    // 워크스페이스별 조회는 host API 1.10 부터. 그 전에는 지금 보는 워크스페이스만.
    // Orca 채팅 창만 있는 워크스페이스는 상태가 inactive·터미널 0개로 와서 빈 워크스페이스와 구별되지 않는다.
    // 그래서 쉬는 워크스페이스도 2분마다(처음 한 번 포함) 모두 읽고, 그 사이에는
    // 일하는 워크스페이스와 이미 줄이 있는(이벤트로 생긴 것 포함) 워크스페이스만 읽는다
    const known = new Set([...rows.values()].map((r) => r.workspaceId))
    const sweepIdle = Date.now() - idleSweepAt >= IDLE_SWEEP_MS
    if (sweepIdle) idleSweepAt = Date.now()
    const targets: (string | undefined)[] = minor() >= 10
      ? workspaces
          .filter((w) => sweepIdle || unread.has(w.id) || !w.status || w.status.state !== 'inactive' || w.status.terminalCount > 0 || known.has(w.id))
          .map((w) => w.id)
      : [undefined]
    syncStats = {
      total: workspaces.length,
      read: targets.length,
      idle: workspaces.filter((w) => w.status?.state === 'inactive' && !w.status.terminalCount).length,
      failed: 0
    }

    const seen = new Set<string>()
    const failed = new Set<string | null>()
    const missingTitle = new Set<string>() // 제목을 세션 기록에서 찾아야 하는 워크스페이스
    for (const workspaceId of targets) {
      let agents
      try {
        agents = (await orca.host.call('agents.list', workspaceId ? { workspaceId } : {})).agents
      } catch {
        failed.add(workspaceId ?? null) // 못 읽은 워크스페이스의 줄은 지우지 않고 둔다
        continue
      }
      if (stopped) return
      for (const a of agents) {
        const key = a.terminalId ?? (a.sessionId ? `s:${a.sessionId}` : `${workspaceId ?? 'focused'}:${a.agent ?? '?'}`)
        seen.add(key)
        if (a.sessionId) sessionAlias.set(a.sessionId, key)
        // 확인함·× 표시를 목록이 알려 준 상태에 맞춘다.
        // 이벤트로 먼저 알게 된 상태와 목록이 다르면(목록이 더 옛 것일 수 있다) 다음 바퀴로 미룬다
        const live = rows.get(key)
        if (!live || live.state === a.state) settleMarks(key, a.state, a.stateStartedAt)
        const prev = rows.get(key)
        const chat = !a.terminalId // 터미널이 없는 에이전트 = Orca 채팅 창
        if (a.sessionId && !sessionTitles.has(a.sessionId) && (chat || !goodTitle(a.title, a.agent ?? null))) missingTitle.add(workspaceId ?? '')
        // 상태와 상관없는 정보(이름·제목·에이전트 종류): 이벤트는 이것을 모르므로 조회 결과로 채운다
        // 옛 Orca(host API 1.10 전)는 워크스페이스를 지정하지 않고 읽으므로, 이벤트로 알게 된 워크스페이스 id 로 이름을 찾는다
        const wsId = workspaceId ?? prev?.workspaceId ?? null
        // Orca 탭 줄에 보이는 이름 (사람이 바꾼 탭 이름 포함). 터미널은 배치 정보에서, 채팅은 이벤트로 알게 된 paneKey 로 찾는다.
        // 못 읽었거나 paneKey 를 모르면 '' → 아래 순서대로 0.15.1 과 같은 제목
        const tabTitle = a.terminalId
          ? goodTitle(placed ? tabName(placed, termNames, a.terminalId) : '', a.agent ?? null)
          : goodTitle(chatNames.get(chatPanes.get(key) ?? key), a.agent ?? null)
        const meta = {
          // 이름·제목을 모르면 빈 값으로 두고, 화면에서 언어에 맞춰 채운다 (displayTitle)
          workspaceName: (wsId && names.get(wsId)) || prev?.workspaceName || '',
          project: (wsId && projects.get(wsId)) || prev?.project || '',
          title:
            a.task?.title ||
            tabTitle ||
            // 세션 기록 제목은 채팅 창 에이전트에만 (터미널 줄은 터미널 제목이 더 정확하다)
            (chat && a.sessionId && goodTitle(sessionTitles.get(a.sessionId), a.agent ?? null)) ||
            // agents.list 의 title (창이 올라와 있으면 터미널 제목, 쉬고 있으면 탭 이름). 탭 이름은 위의 tabTitle 이 먼저 맡는다
            goodTitle(a.title, a.agent ?? null) ||
            // 탭 제목이 "Claude Code" 같은 기본값이면 세션 기록 제목(대화 이름·첫 메시지)으로 채운다
            (a.sessionId && goodTitle(sessionTitles.get(a.sessionId), a.agent ?? null)) ||
            goodTitle(prev?.title, a.agent ?? null) ||
            '',
          agent: a.agent ?? null
        }        // 이번 sync 가 도는 사이 이벤트가 바꾼 줄, 또는 이벤트가 이미 더 새 상태를 알려 준 줄은
        // 상태는 그대로 두고 이름·제목만 맞춘다 (계속 일하는 세션은 매번 이벤트가 와서, 안 그러면 제목을 영영 못 받는다)
        // 화면을 보고 작업 중으로 바꿔 둔 줄: Orca 는 허용한 도구가 끝날 때까지 그 승인 대기를 그대로 준다.
        // 알아챈 때보다 먼저 시작된 대기는 따르지 않고, 그 뒤에 시작된 새 대기만 따른다
        const resumedAt = waits.get(key)?.resumedAt
        const sameWait = resumedAt !== undefined && isWaiting(a.state) && a.stateStartedAt <= resumedAt
        if (
          prev &&
          (sameWait || touchedGen.get(key) === myGen || (touchedGen.has(key) && a.state !== prev.state && a.stateStartedAt < prev.since))
        ) {
          rows.set(key, { ...prev, ...meta, ...(chat ? { chat: true } : {}) })
          continue
        }
        apply({
          key,
          terminalId: a.terminalId ?? null, // 빠져 오면 undefined 가 되어 Orca 가 응답을 거절한다
          workspaceId: wsId,
          ...meta,
          state: a.state,
          since: a.stateStartedAt,
          dismissed: false,
          chat
        })
      }
    }
    for (const [key, row] of [...rows]) {
      if (row.external || seen.has(key) || touchedGen.get(key) === myGen || failed.has(row.workspaceId)) continue
      if (failed.has(null) && (row.workspaceId === null || minor() < 10)) continue // 옛 Orca 는 한 번에 읽으므로 실패하면 모두 둔다
      forget(key)
    }
    syncStats.failed = failed.size
    unread = failed
    lastSyncAt = Date.now()
    if (missingTitle.size) loadSessionTitles(new Set([...missingTitle].filter(Boolean)))
    void refreshPreviews()
    void checkBackground() // 다시 읽기(20초)마다 불리지만, 한 터미널은 1분에 한 번만 읽는다
    watchWaits()
    // 저장해 둔 확인 표시는 모두 읽어 낸 때에만 거른다 (일부만 읽힌 상태로 거르면 지워지면 안 될 것까지 지워진다)
    if (failed.size === 0) {
      dismissed = new Map([...dismissed].filter(([k]) => keepMark(k)))
      stops = new Map([...stops].filter(([k]) => keepMark(k)))
    }
    saveDismissed()
    saveHidden(failed.size === 0)
    saveStops()
    savePanes(failed.size === 0)
    publish()
    watchFront()
  }

  /** 0.12.0 까지의 저장값인가: 확인함이 key 배열이고(확인한 시각이 없다), × 에는 그 완료를 처음 안 시각이 적혀 있다 */
  let legacy = false
  /** 저장해 둔 표시를 다 읽기 전에 온 이벤트. 바로 처리하면 그 줄이 저장한 표시를 모른 채 생겨 표시가 지워진다
   *  → 모아 두었다가 읽은 뒤에 온 순서대로 처리한다 (다 읽은 뒤에는 null) */
  let early: (() => void)[] | null = []
  const boot = Promise.allSettled([
    kimiRoot && orca.storage.get(KIMI_RUNNING).then((v) => {
      if (Array.isArray(v)) for (const k of v) if (typeof k === 'string' && k.startsWith(KIMI_PREFIX)) armed.add(k)
      lastArmed = JSON.stringify([...armed].sort())
    }),
    kimiRoot && orca.storage.get(KIMI_APPROVALS).then((v) => {
      approvalsLoaded = true
      if (!v || typeof v !== 'object') return
      const digest = (x: unknown): x is string => typeof x === 'string' && /^kimi-work:[a-f0-9]{64}$/.test(x)
      for (const [key, mark] of Object.entries(v)) {
        if (!mark || typeof mark !== 'object' || Array.isArray(mark)) continue
        const { turn, ids } = mark
        if (digest(key) && digest(turn) && Array.isArray(ids) && ids.every(digest)) {
          announced.set(key, { turn, ids })
        }
      }
    }),
    orca.storage.get(DISMISSED).then((v) => {
      if (Array.isArray(v)) {
        legacy = true // lastSaved 는 비워 둔다 → 다음 저장 때 새 형식으로 쓴다
        dismissed = new Map(v.filter((x): x is string => typeof x === 'string').map((k) => [k, 0]))
        return
      }
      if (v && typeof v === 'object') {
        dismissed = new Map(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === 'number'))
      }
      lastSaved = JSON.stringify(byKey(dismissed))
    }),
    orca.storage.get(HIDDEN).then((v) => {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        hidden = new Map(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === 'number'))
      }
      lastHidden = JSON.stringify(byKey(hidden))
    }),
    orca.storage.get(STOPPED).then((v) => {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        stops = new Map(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === 'number'))
      }
      lastStops = JSON.stringify(byKey(stops))
    }),
    orca.storage.get(PANES).then((v) => {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        for (const [k, p] of Object.entries(v)) if (typeof p === 'string' && p && p !== k) chatPanes.set(k, p)
      }
      lastPanes = JSON.stringify(panesObj())
    }),
    orca.storage.get(LOCALE).then((v) => {
      if (typeof v !== 'string') return
      savedLocale = v
      if (!panelLocaleSet) lang = langOf(v) // 패널이 먼저 알려 줬으면 그 값이 최신이다
    }),
    loadKeep()
  ])
    // allSettled: 하나를 못 읽어도 나머지를 다 읽은 뒤에 넘어간다 (하나가 실패하자마자 넘어가면, 늦게 읽힌 표시가 적용되지 못하고 지워진다)
    .then(() => {
      // 옛 저장값의 시각은 목록의 완료 시각과 견줄 수 없다 → 읽은 때를 표시한 시각으로 둔다
      // (그때까지 끝난 것의 표시는 그대로 두고, 그 뒤의 완료부터 가린다)
      const now = Date.now()
      if (legacy) for (const marks of [dismissed, hidden]) for (const key of marks.keys()) marks.set(key, now)
      for (const key of [...dismissed.keys(), ...hidden.keys()]) unchecked.add(key)
      for (const key of stops.keys()) uncheckedStops.add(key)
      if (kimiRoot && !stopped) kimi = watchKimi(kimiRoot, armed, updateKimi)
      const queued = early ?? []
      early = null
      for (const run of queued) {
        try {
          run()
        } catch (e) {
          logError(`이벤트 처리 실패: ${(e as Error).message}`)
        }
      }
    })
  // 보관 기간을 설정 화면에서 바꾸면 바로 반영
  orca.settings.onDidChange(() => void loadKeep().then(() => publish()))

  let running: Promise<void> | null = null
  let again = false
  /** 다시 읽기. 이미 돌고 있으면 끝난 뒤 한 번만 더 돈다 */
  const sync = (): Promise<void> => {
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      await boot
      do {
        again = false
        await syncOnce()
        ready = true
      } while (again && !stopped)
    })().finally(() => {
      running = null
    })
    return running
  }
  /** 지금 도는 sync 만 기다린다 (뒤에 줄 선 것까지 기다리지 않음) */
  const settled = () => running ?? boot

  let syncTimer: ReturnType<typeof setTimeout> | null = null
  const syncSoon = () => {
    if (syncTimer || stopped) return
    syncTimer = setTimeout(() => {
      syncTimer = null
      void sync()
    }, SYNC_DEBOUNCE_MS)
  }

  // ── 이벤트 ─────────────────────────────────────────────────────────────
  orca.events.on('agent.status.changed', function onStatus(e): void {
    if (stopped) return
    if (early) return void early.push(() => onStatus(e))
    if (e.terminalId) paneAlias.set(e.paneKey, e.terminalId)
    const key =
      e.terminalId ??
      paneAlias.get(e.paneKey) ??
      (e.sessionId ? sessionAlias.get(e.sessionId) ?? `s:${e.sessionId}` : undefined) ??
      e.paneKey
    if (e.sessionId) sessionAlias.set(e.sessionId, key)
    // 터미널 id 없이 온 이벤트(채팅)로만 행 key 와 Orca 의 paneKey 를 정확히 이을 수 있다 → 채팅 탭 이름을 찾을 때 쓴다
    if (!e.terminalId && !paneAlias.has(e.paneKey) && !rows.get(key)?.terminalId && key !== e.paneKey && chatPanes.get(key) !== e.paneKey) {
      chatPanes.set(key, e.paneKey)
      savePanes()
    }
    touchedGen.set(key, gen)
    const workspaceId = e.workspaceListId ?? e.workspaceId
    const prev = rows.get(key)
    // 메인 에이전트가 실패·중단으로 끝났는지 (합친 상태가 완료일 때 '멈춤'으로 보인다). 판정이 안 실렸으면 undefined
    const verdict = stopVerdict(e.mainAgent)
    // 화면을 보고 작업 중으로 바꿔 둔 줄에 승인 대기가 또 왔다. Orca 는 훅이 올 때마다 상태를 그대로 다시 알리므로
    // (허용한 도구가 도는 동안의 서브에이전트·병렬 도구 훅 등) 이 이벤트만으로는 새 승인인지 알 수 없고,
    // 이벤트에는 그 대기가 시작된 시각도 없다 → 상태는 그대로 두고 화면을 바로 다시 본다.
    // 새 승인 창이 떴으면 화면에서, 새로 시작된 대기면 목록(stateStartedAt)에서 승인 필요로 되돌린다
    if (prev && waits.get(key)?.resumedAt !== undefined && isWaiting(e.state as AgentState)) {
      waitUrgent.add(key)
      watchWaits()
      if (Date.now() - waitResyncAt >= TIMING.waitResync) {
        waitResyncAt = Date.now()
        syncSoon()
      }
      return
    }
    apply({
      key,
      terminalId: e.terminalId ?? prev?.terminalId ?? null,
      workspaceId: prev?.workspaceId ?? workspaceId ?? null,
      // 이름은 마지막으로 읽은 워크스페이스 목록이 우선 (이름을 바꾸면 이벤트에서도 바로 따라간다)
      workspaceName: (workspaceId && names.get(workspaceId)) || prev?.workspaceName || '',
      project: (workspaceId && projects.get(workspaceId)) || prev?.project || '',
      // 터미널 제목은 자주 바뀐다(스피너 등). 이미 아는 제목(작업 제목)이 있으면 그대로 둔다
      title: prev?.title || goodTitle(e.title, prev?.agent ?? null) || '',
      agent: prev?.agent ?? null,
      // Orca 는 서브에이전트·백그라운드 작업까지 합친 상태(state)와 메인 에이전트만의 상태(mainAgent)를 따로 준다.
      // 메인 에이전트가 턴을 끝내도 서브에이전트가 돌고 있으면 state 는 working 이고 Orca 화면도 그렇게 보인다.
      // agents.list 도 합친 상태를 주므로 이벤트도 그것을 따른다 (mainAgent 를 따르면 일하는 중인데 완료로 보인다)
      state: e.state as AgentState,
      // mainAgent.stateStartedAt 은 메인 에이전트만의 시계라 합친 상태보다 앞설 수 있다 (시각이 거꾸로 가면
      // 늦게 읽힌 목록이 더 새 상태를 덮어쓴다) → 이 상태를 받은 시각을 쓴다
      since: e.receivedAt,
      dismissed: false,
      ...(verdict === undefined ? {} : { stopped: verdict })
    })
    saveDismissed()
    saveStops()
    publish()
    void refreshPreviews()
    watchWaits()
  })
  orca.events.on('workspace.changed', (e: { context: { workspaceId?: string; terminals: { id: string }[] } | null }) => {
    syncSoon()
    // 보고 있는 워크스페이스가 바뀌었을 때만 패널에 바로 알린다 (탭 제목·순서만 바뀐 이벤트는 건너뜀)
    const next: Focus = e.context && { workspaceId: e.context.workspaceId, terminals: e.context.terminals.map((x) => ({ id: x.id })) }
    const sig = (f: Focus) => JSON.stringify(f && [f.workspaceId ?? null, f.terminals.map((x) => x.id).sort()])
    if (sig(next) === sig(focus)) return
    focus = next
    if (ready) publish(0) // 첫 sync 전에는 목록이 비어 있다. 그 뒤의 publish() 가 focus 를 읽어 here 를 붙인다
    layoutNow() // 새로 본 워크스페이스의 앞 탭
    watchFront()
  })
  orca.events.on('workspace.created', syncSoon)
  orca.events.on('workspace.removed', syncSoon)

  // ── 패널 요청 ──────────────────────────────────────────────────────────
  orca.panels.handle('kimi.log', async () => {
    await settled()
    return kimi?.log.slice() ?? []
  })
  orca.panels.handle('sessions.get', async () => {
    await settled()
    return snapshot()
  })
  orca.panels.handle('sessions.refresh', async () => {
    await sync()
    return snapshot()
  })

  /** 완료 표시를 지워 대기로 옮긴다 (완료가 아니면 아무것도 안 함) */
  const dismiss = (key: string): boolean => {
    const row = rows.get(key)
    if (!row || row.state !== 'done' || row.dismissed) return false
    rows.set(key, { ...row, dismissed: true })
    mark(dismissed, row)
    return true
  }

  /** 그 세션의 터미널로 이동 (안 되면 워크스페이스를 연다). 열면 완료 표시는 지운다 */
  const openRow = async (row: Row): Promise<boolean> => {
    if (row.external) return CLI.openKimi()
    let opened = false
    try {
      if (row.terminalId) opened = (await orca.host.call('terminal.focus', { terminalId: row.terminalId })).focused
      if (opened) layoutNow() // 그 탭이 앞으로 왔다
      if (!opened && row.workspaceId) {
        await orca.host.call('workspace.open', { workspaceId: row.workspaceId })
        opened = true
      }
    } catch (e) {
      logError(`열기 실패: ${(e as Error).message}`)
    }
    if (opened && dismiss(row.key)) {
      saveDismissed()
      publish(0)
    }
    return opened
  }

  /**
   * 오른쪽 사이드바를 열고 닫는다. 멈춘 패널은 사이드바를 다시 열어야 새로 뜨므로 그것도 여기서 한다.
   * - 패널 신호가 살아 있고 force 가 아니면: 한 번 뒤집는다 (보통의 열기/닫기)
   * - force(팔레트의 '패널 다시 띄우기')인데 살아 있으면: 먼저 닫고 아래로
   * - 그다음: 뒤집을 때마다 새 패널이 뜨기를 기다린다. 새 패널은 자기가 시작한 시각(mountedAt)을 알려 주므로
   *   어느 뒤집기가 그 패널을 열었는지 알 수 있다. 신호가 늦게 와 그 뒤에 한 번 더 뒤집었으면(=지금 닫힘) 한 번 더 연다.
   *   끝까지 새 패널이 없으면(사이드바에 다른 탭이 떠 있음) 세 번 뒤집어, 한 번 누른 것과 같은 상태로 끝난다.
   * 겹쳐 눌러도 한 번만 돈다.
   */
  let reviving: Promise<void> | null = null
  const toggleOrRevivePanel = (force = false): Promise<void> => {
    reviving ??= (async () => {
      const flips: number[] = []
      const flip = async () => {
        flips.push(Date.now())
        await orca.host.call('commands.run', { action: 'sidebar.right.toggle' }).catch(() => {})
      }
      const fresh = Date.now() - panelAliveAt < PANEL_STALE_MS
      if (fresh && !force) return flip()
      if (fresh) await flip()
      const before = panelLatest.id
      for (let i = 0; i < 3 && !stopped; i++) {
        await flip()
        for (let waited = 0; waited < PANEL_WAIT_MS && panelLatest.id === before && !stopped; waited += 100) await sleep(100)
        if (panelLatest.id !== before) {
          const opener = flips.filter((t) => t <= panelLatest.mountedAt).length
          if ((flips.length - opener) % 2 === 1 && !stopped) await flip()
          return
        }
      }
    })().finally(() => { reviving = null })
    return reviving
  }

  /** 가장 오래 기다린 승인 세션으로 이동 */
  const openNextWaiting = async (): Promise<{ row: Row | null; opened: boolean }> => {
    await settled()
    kimi?.refresh(false)
    const row = oldestWaiting(visible()) ?? null
    return { row, opened: row ? await openRow(row) : false }
  }
  const moveMessage = ({ row, opened }: { row: Row | null; opened: boolean }) => {
    const m = t(lang)
    if (!row) return m.noneWaiting
    if (row.external) return opened ? m.kimiOpened : m.moveFailed('Kimi Work')
    const title = displayTitle(row, lang)
    return opened ? m.movedTo(title) : m.moveFailed(title)
  }

  orca.panels.handle('session.open', async ({ key }) => {
    const row = rows.get(key)
    return { opened: row ? await openRow(row) : false }
  })
  orca.panels.handle('session.dismiss', async ({ key }) => {
    if (!ready) await settled() // 막 시작한 때: 저장해 둔 표시와 목록을 읽은 뒤에 처리한다 (그 전에는 줄이 없어 요청이 버려진다)
    if (dismiss(key)) {
      saveDismissed()
      publish(0)
    }
    return { ok: true as const }
  })
  /** × : 완료·확인함 세션을 목록에서 지운다. 그 세션이 다시 일하면(상태가 바뀌면) 다시 보인다 */
  orca.panels.handle('session.hide', async ({ key }) => {
    if (!ready) await settled()
    const row = rows.get(key)
    if (row && row.state === 'done') {
      mark(hidden, row)
      saveHidden()
      publish(0)
    }
    return { ok: true as const }
  })
  /** 패널이 살아 있다고 알린다 (언제 시작한 패널인지와 함께) */
  orca.panels.handle('panel.alive', async ({ id, mountedAt, visible: shown }) => {
    // 패널이 가려졌다(또는 신호가 끊겼다) 다시 보이면 빠른 확인을 처음 간격부터
    const back = (!panelVisible || Date.now() - panelAliveAt >= PANEL_STALE_MS) && shown !== false
    panelAliveAt = Date.now()
    panelVisible = shown !== false
    if (back) wakeFront()
    else watchFront()
    // 가장 나중에 시작한 패널을 기억한다 (닫힌 옛 패널의 늦은 신호는 무시)
    if (id !== panelLatest.id && Number.isFinite(mountedAt) && mountedAt >= panelLatest.mountedAt) panelLatest = { id, mountedAt }
    return { ok: true as const }
  })
  /** 패널이 Orca UI 언어를 알려 준다 → 상태 표시줄·알림도 같은 언어로 */
  orca.panels.handle('panel.locale', async ({ locale }) => {
    panelLocaleSet = true
    const next = langOf(locale)
    if (next !== lang) {
      lang = next
      publish()
    }
    await boot // 저장값을 읽은 뒤에 비교해야 재시작 직후 같은 값을 또 쓰거나 다른 값을 빠뜨리지 않는다
    if (locale !== savedLocale) {
      savedLocale = locale
      void orca.storage.set(LOCALE, locale).catch(() => {})
    }
    return { ok: true as const }
  })
  orca.panels.handle('report.diagnostics', async () => {
    const settings = await orca.settings.get().catch(() => ({}) as Record<string, unknown>)
    const all = [...rows.values()].filter((r) => !r.external)
    return {
      api: `${orca.api.major}.${orca.api.minor}`,
      workspaces: { total: syncStats.total, read: syncStats.read, idle: syncStats.idle },
      agents: {
        terminal: all.filter((r) => r.terminalId).length,
        chat: all.filter((r) => r.chat).length,
        // 터미널도 세션 id 도 없이 온 줄 (Orca 가 id 를 주지 않은 채팅 등)
        noId: all.filter((r) => !r.terminalId && !r.key.startsWith('s:')).length
      },
      untitled: all.filter((r) => !r.title.trim()).length,
      lastSyncSec: lastSyncAt === null ? null : Math.round((Date.now() - lastSyncAt) / 1000),
      failed: syncStats.failed,
      settings: {
        keepDays: Math.round(keepMs / DAY_MS),
        notifyWaiting: settings.notifyWaiting !== false,
        notifyDone: settings.notifyDone === true
      },
      errors: [...recentErrors],
      tabs: cliState ?? 'none'
    }
  })
  orca.panels.handle('sessions.dismissDone', async () => {
    if (!ready) await settled()
    let any = false
    // 완료만 옮긴다. 실패해 멈춘 세션은 하나씩 보고 넘기도록 그대로 둔다
    for (const [key, row] of [...rows]) if (!row.stopped) any = dismiss(key) || any
    if (any) {
      saveDismissed()
      publish(0)
    }
    return { ok: true as const }
  })

  // 단축키·팔레트: 승인 대기 세션으로 바로 가기
  orca.commands.register('looknmedam.nextWaiting', async () => moveMessage(await openNextWaiting()))
  // 상태 표시줄을 누르면: 승인 대기가 있으면 그리로, 없으면 오른쪽 사이드바(룩앤미담 패널) 열기/닫기
  orca.commands.register('looknmedam.statusPress', async () => {
    const result = await openNextWaiting()
    if (!result.row) await toggleOrRevivePanel()
    return moveMessage(result)
  })
  // 팔레트: 패널이 '응답 없음'으로 멈췄을 때 다시 띄우기
  orca.commands.register('looknmedam.reloadPanel', async () => {
    await toggleOrRevivePanel(true)
  })

  // 시작: 저장해 둔 완료 확인 표시를 읽고 전체를 한 번 맞춘다 (시작할 때는 알림 없음)
  void sync()
  const timer = setInterval(() => void sync(), RESYNC_MS)
  // 이 타이머 때문에 프로세스가 끝나지 못하는 일이 없게 (테스트가 실패해 deactivate 가 안 불려도)
  ;(timer as { unref?: () => void }).unref?.()

  deactivateHook = () => {
    stopped = true
    kimi?.close()
    clearInterval(timer)
    if (postTimer) clearTimeout(postTimer)
    if (syncTimer) clearTimeout(syncTimer)
    if (previewRetry) clearTimeout(previewRetry)
    if (waitTimer) clearTimeout(waitTimer)
    if (frontTimer) clearTimeout(frontTimer)
    if (settleTimer) clearTimeout(settleTimer)
    return saving
  }
}

export function deactivate(): Promise<void> | undefined {
  const done = deactivateHook?.()
  deactivateHook = null
  return done
}
