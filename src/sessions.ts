// 세션 상태를 모으고 분류하는 순수 로직 (Orca 를 부르지 않음 → 테스트가 쉽다)
//
// 한 세션의 흐름 (Claude Code 기준):
//   작업 중 ──(사람이 허용해야 하는 일)──▶ 승인 필요 ──(허용)──▶ 작업 중
//   작업 중 ──(받은 지시를 다 처리하고 멈춤)──▶ 완료 ──(사람이 열어 봄 / ✓)──▶ 확인함
//   작업 중 ──(실패·중단으로 끝남: 토큰 소진 등)──▶ 멈춤 ──(사람이 열어 봄 / ✓)──▶ 확인함
//   완료·멈춤·확인함 ──(새 지시)──▶ 작업 중
//   완료·멈춤·확인함 은 보관 기간(기본 7일)이 지나거나 × 로 지우면 목록에서 빠진다. 터미널을 닫으면 바로 빠진다.
import { t, type Lang } from './i18n'

/** Orca 가 알려 주는 에이전트 상태. blocked·waiting 은 둘 다 "사람이 봐야 함" */
export type AgentState = 'working' | 'blocked' | 'waiting' | 'done' | 'unknown'

/** 패널 분류: 전체 / 승인 / 멈춤(실패·중단으로 끝난 완료) / 완료 / 작업 / 확인함(확인한 완료·멈춤). 화면 글자는 i18n.ts */
export type Category = 'all' | 'waiting' | 'stopped' | 'done' | 'working' | 'idle'

export const CATEGORIES: Category[] = ['all', 'waiting', 'stopped', 'done', 'working', 'idle']

export type Counts = Record<Category, number>

export type Row = {
  /** 터미널 id (없으면 Orca 의 pane 키) */
  key: string
  terminalId: string | null
  workspaceId: string | null
  workspaceName: string
  /** 워크스페이스가 속한 프로젝트(레포) 이름. 모르면 빈 값 */
  project?: string
  title: string
  agent: string | null
  state: AgentState
  /** 이 상태가 시작된 시각 (ms) */
  since: number
  /** 완료를 확인해서 대기로 옮겼는지 */
  dismissed: boolean
  /** 완료인데 실패·중단으로 끝난 턴 (토큰 소진 등). Orca 가 빨간 점으로 보여 주는 것 → 패널의 '멈춤' */
  stopped?: boolean
  /** 터미널이 아닌 Orca 채팅 창에서 도는 에이전트 (누르면 워크스페이스만 열 수 있음) */
  chat?: boolean
  /** 외부 앱의 세션은 Orca 터미널·워크스페이스로 이동할 수 없다 */
  external?: 'kimi-work'
  /** A question or generic wait in Kimi Work, with no confirmed permission request. */
  awaitingInput?: boolean
  /** 승인 대기일 때 터미널 마지막 몇 줄 (무엇을 묻는지) */
  preview?: string[]
  /** 작업 중인데 실제로는 답이 끝나고 백그라운드 셸만 돌고 있으면 그 셸 개수 (터미널 맨 아래 줄로 추정) */
  background?: number
  /** 지금 Orca 에서 보고 있는 워크스페이스의 행. 워커가 스냅샷을 만들 때만 붙이고 저장하지 않는다 */
  here?: boolean
  /** 보고 있는 워크스페이스의 터미널 행인데 그 탭이 다른 터미널 탭 뒤에 있다. 워커가 스냅샷을 만들 때만 붙이고 저장하지 않는다 */
  behind?: boolean
}

/** Orca 가 알려 주는 지금 보고 있는 워크스페이스: 워크스페이스 id 와 그 터미널 id. 없으면 null.
 *  어느 탭이 앞인지는 여기에 없다 (워커가 orca 명령으로 따로 읽어 behind 를 붙인다) */
export type Focus = { workspaceId?: string; terminals: readonly { id: string }[] } | null

/** 보고 있는 워크스페이스의 행 key 들.
 *  context 에는 워크스페이스 id 가 없을 수 있고(선택 값), 있어도 목록(workspace.list)의 id 와 다를 수 있어, 터미널이 맞은 행의 워크스페이스 id 도 함께 쓴다
 *  (터미널이 없는 채팅 행도 같은 워크스페이스면 잡힌다) */
export function focusedKeys(rows: readonly Row[], focus: Focus): Set<string> {
  if (!focus) return new Set()
  const terminals = new Set(focus.terminals.map((x) => x.id))
  const spaces = new Set<string>(focus.workspaceId ? [focus.workspaceId] : [])
  for (const r of rows) if (r.terminalId && terminals.has(r.terminalId) && r.workspaceId) spaces.add(r.workspaceId)
  return new Set(rows.filter((r) => (r.terminalId && terminals.has(r.terminalId)) || (r.workspaceId && spaces.has(r.workspaceId))).map((r) => r.key))
}

/** 작업 중으로 보이지만 백그라운드 셸만 돌고 있는 세션인지 */
export const isBackground = (row: Row): boolean => row.state === 'working' && (row.background ?? 0) > 0

/** Claude Code 가 일하는 중이면 화면 아래에 보이는 줄 ("esc to interrupt") */
const BUSY = /\b(esc|ctrl\s*\+\s*c) to interrupt\b/i
/** 백그라운드 셸 표시 ("⏵⏵ auto mode on · 1 shell · ↓ to manage", "done 9:59 AM · 2 shells still running") */
const SHELLS = /(\d+)\s+(?:background\s+)?(?:shells?|bash(?:es)?|background tasks?)\b/i

/** 터미널 마지막 출력으로 "답은 끝났고 백그라운드 셸만 도는 중"인지 본다. 맞으면 셸 개수, 아니면 null.
 *  화면 글자로 하는 추정이라, 일하는 표시가 보이거나 셸 표시가 없으면 null (= 그냥 작업 중으로 둔다) */
export function backgroundShells(lines: readonly string[]): number | null {
  const tail = lines
    .map((l) => l.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').trim())
    .filter(Boolean)
    .slice(-12)
  if (tail.some((l) => BUSY.test(l))) return null
  for (let i = tail.length - 1; i >= 0; i--) {
    const m = SHELLS.exec(tail[i])
    if (m) return Number(m[1]) > 0 ? Number(m[1]) : null
  }
  return null
}

export function categoryOf(row: Row): Kind | 'unknown' {
  if (row.state === 'unknown') return 'unknown'
  if (row.state === 'blocked' || row.state === 'waiting') return 'waiting'
  if (row.state === 'working') return 'working'
  if (row.dismissed) return 'idle'
  return row.stopped ? 'stopped' : 'done'
}

/**
 * 이벤트에 실린 메인 에이전트의 끝난 모양으로 멈춤인지 가린다. Orca 가 빨간 점을 찍는 기준과 같다: 실패(failure)·중단(interruption).
 * 사람이 멈춘 것(cancellation)·새 지시로 바뀐 것(superseded)·확인하지 못한 끝(unconfirmed)·성공은 멈춤이 아니다.
 * undefined = 이 이벤트는 판정을 알려 주지 않았다 (mainAgent 를 주지 않는 옛 Orca, 결과가 안 실린 완료, 아직 끝나지 않은 메인 에이전트,
 * 그리고 이 플러그인이 모르는 끝난 모양: 새 Orca 가 종류를 늘려도 앞서 받은 판정을 지우지 않게 Orca 처럼 판정 없음으로 둔다)
 */
export function stopVerdict(mainAgent: { state: string; outcome?: string } | undefined): boolean | undefined {
  if (!mainAgent || mainAgent.state !== 'done' || mainAgent.outcome === undefined) return undefined
  if (mainAgent.outcome === 'failure' || mainAgent.outcome === 'interruption') return true
  return NOT_STOPPED.includes(mainAgent.outcome) ? false : undefined
}

/** 멈춤이 아닌 것으로 아는 끝난 모양 */
const NOT_STOPPED: readonly string[] = ['success', 'cancellation', 'superseded', 'unconfirmed']

export function countByCategory(rows: readonly Row[]): Counts {
  const c: Counts = { all: rows.length, waiting: 0, stopped: 0, done: 0, working: 0, idle: 0 }
  for (const r of rows) {
    const kind = categoryOf(r)
    if (kind !== 'unknown') c[kind] += 1
  }
  return c
}

export type Kind = Exclude<Category, 'all'>
/** 기본 순서: 승인 → 멈춤 → 완료 → 작업 → 확인함. 사용자가 패널에서 바꿀 수 있다 (저장소 'order') */
export const DEFAULT_ORDER: readonly Kind[] = ['waiting', 'stopped', 'done', 'working', 'idle']
export const ORDER_KEY = 'order'
/** 멈춤이 없던 때(0.12 까지)의 분류. 그때 저장한 순서를 알아보는 데 쓴다 */
const LEGACY_KINDS: readonly Kind[] = ['waiting', 'done', 'working', 'idle']

/** 그 분류들이 한 번씩 다 들어 있는 순서인가 */
const isOrderOf = (v: readonly unknown[], kinds: readonly Kind[]): boolean => v.length === kinds.length && kinds.every((k) => v.includes(k))

/** 저장된 순서 검사: 다섯 분류가 한 번씩 다 있어야 쓰고, 아니면 기본 순서.
 *  멈춤이 생기기 전에 저장한 네 분류 순서는 그대로 두고, 멈춤을 승인 바로 뒤에 끼운다 */
export function parseOrder(v: unknown): Kind[] {
  if (!Array.isArray(v)) return [...DEFAULT_ORDER]
  if (isOrderOf(v, DEFAULT_ORDER)) return [...v] as Kind[]
  if (isOrderOf(v, LEGACY_KINDS)) {
    const order = [...v] as Kind[]
    order.splice(order.indexOf('waiting') + 1, 0, 'stopped')
    return order
  }
  return [...DEFAULT_ORDER]
}

export const isDefaultOrder = (order: readonly Kind[]): boolean => order.every((k, i) => k === DEFAULT_ORDER[i])

/** 순서에서 한 칸 옮기기 (dir -1 위로, +1 아래로). 끝이면 그대로 */
export function moveKind(order: readonly Kind[], kind: Kind, dir: -1 | 1): Kind[] {
  const next = [...order]
  const i = next.indexOf(kind)
  const j = i + dir
  if (i < 0 || j < 0 || j >= next.length) return next
  ;[next[i], next[j]] = [next[j], next[i]]
  return next
}

/** 분류 순서대로, 같은 분류 안에서는 오래 기다린 것부터 */
export function sortRows(rows: readonly Row[], order: readonly Kind[] = DEFAULT_ORDER): Row[] {
  const rank = (r: Row) => {
    const kind = categoryOf(r)
    return kind === 'unknown' ? order.length : order.indexOf(kind)
  }
  return [...rows].sort((a, b) => rank(a) - rank(b) || a.since - b.since)
}

export function matches(row: Row, filter: Category): boolean {
  return filter === 'all' || categoryOf(row) === filter
}

/** 화면에 보일 제목. 제목을 모르는 세션은 "claude 채팅" / "에이전트" 처럼 언어에 맞춰 붙인다 */
export function displayTitle(row: Row, lang: Lang): string {
  if (row.title.trim()) return row.title
  const m = t(lang)
  return row.chat ? m.agentChat(row.agent || m.agent) : row.agent || m.agent
}

/** 완료·멈춤·확인함 세션이 보관 기간을 넘겼는지 (넘기면 목록에서 뺀다) */
export function expired(row: Row, now: number, keepMs: number): boolean {
  return (row.state === 'done' || (row.state === 'unknown' && !row.awaitingInput)) && keepMs > 0 && now - row.since > keepMs
}

/** 가장 오래 기다린 승인 대기 세션 (없으면 undefined) */
export function oldestWaiting(rows: readonly Row[]): Row | undefined {
  return rows.filter((r) => categoryOf(r) === 'waiting').sort((a, b) => a.since - b.since)[0]
}

/** 승인 창의 질문 줄 ("Do you want to proceed?", "허용할까요?" 같은 물음표로 끝나는 줄) */
const QUESTION = /\?\s*$|\b(proceed|allow|approve|permission)\b/i
/** 선택지 줄 ("❯ 1. Yes", "2. No, and tell Claude…") */
const OPTION = /^[❯›>▸]?\s*\d+[.)]\s/
/** 화면 아래 안내 줄 (단축키 안내·상태 줄) */
const FOOTER = /\besc to (cancel|interrupt)\b|\bshift\s*\+\s*tab\b|\bctrl\s*\+|⏵⏵|\? for shortcuts/i
const LINE_MAX = 200

/** 미리보기에 질문이 들어 있는지 (없으면 승인 창이 아직 안 그려진 것일 수 있음) */
export function hasQuestion(lines: readonly string[]): boolean {
  return lines.some((l) => QUESTION.test(l))
}

/** 터미널 한 줄에서 색·제어·방향 바꾸기 문자와 테두리를 지운다 (터미널 글자는 믿지 않는다). 들여쓰기는 남긴다 */
function unstyle(raw: string): string {
  return raw
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '') // 색 코드(CSI)
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)?/g, '') // OSC
    .replace(/[\u0000-\u001F\u007F-\u009F‎‏‪-‮⁦-⁩]/g, '') // 제어·방향 바꾸기 문자
    .replace(/[│┃║╭╮╰╯┌┐└┘├┤─━═⎿▌▐]/g, ' ')
}

/** unstyle 에 더해 공백을 하나로 줄이고 양끝을 자른다 */
function plain(raw: string): string {
  return unstyle(raw).replace(/\s+/g, ' ').trim()
}

/** 승인 창이 떠 있을 때만 보이는 줄: 고른 선택지("❯ 1. Yes")와 안내 줄의 "esc to cancel" */
const SELECTED = /^[❯›▸]\s*\d+[.)]\s/
const CANCEL = /\besc to cancel\b/i
/** 승인 창의 선택지는 거의 들여쓰지 않는다 (테두리가 있어도 4칸 안). 도구 출력은 5칸 넘게 들여쓴다 */
const DIALOG_INDENT = 4

/** 승인 대기 중인 터미널의 지금 화면을 본다.
 *  'dialog' = 승인 창이 떠 있다, 'busy' = 승인 창은 없고 일하는 표시가 보인다(허용한 뒤 다시 일하는 중), null = 알 수 없다.
 *  화면 아래 12줄만 본다 (위로 밀려 올라간 옛 화면에 속지 않게). 그 안에서도
 *   - 선택지는 얕게 들여쓴 줄만, "esc to cancel" 은 맨 아래 3줄에서만 센다 (도구 출력에 찍힌 같은 글자는 세지 않는다)
 *   - 일하는 표시는 맨 아래 5줄에서만 센다 (승인 창이 뜨면 그 자리를 승인 창이 차지한다) */
export function waitScreen(lines: readonly string[]): 'dialog' | 'busy' | null {
  const tail = lines
    .map((raw) => {
      const line = unstyle(raw).trimEnd()
      return { text: line.replace(/\s+/g, ' ').trim(), indent: line.length - line.trimStart().length }
    })
    .filter((l) => l.text)
    .slice(-12)
  const dialog = tail.some((l, i) => (l.indent <= DIALOG_INDENT && SELECTED.test(l.text)) || (i >= tail.length - 3 && CANCEL.test(l.text)))
  if (dialog) return 'dialog'
  return tail.slice(-5).some((l) => BUSY.test(l.text)) ? 'busy' : null
}

/** 터미널 마지막 출력에서 미리보기 줄을 고른다.
 *  승인 창이면 "무엇을 하려는지 + 질문"(선택지·안내 줄은 뺌), 아니면 끝에서 max 줄.
 *  색·제어·방향 바꾸기 문자와 테두리를 지우고 줄마다 길이를 자른다 (터미널 글자는 믿지 않는다) */
export function previewLines(lines: readonly string[], max = 4): string[] {
  const clean: string[] = []
  for (const raw of lines) {
    const line = plain(raw)
    if (!line || /^[-=_.·•\s]+$/.test(line) || FOOTER.test(line)) continue
    clean.push(cut(line, LINE_MAX))
  }
  let q = -1
  for (let i = clean.length - 1; i >= 0; i--) if (QUESTION.test(clean[i]) && !OPTION.test(clean[i])) { q = i; break }
  if (q < 0) return clean.filter((l) => !OPTION.test(l)).slice(-max)
  const before = clean.slice(0, q).filter((l) => !OPTION.test(l)).slice(-(max - 1))
  return [...before, clean[q]]
}

export function cut(text: string, max: number): string {
  const chars = [...text]
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text
}

/** 상태 표시줄 문구. 승인 대기가 있으면 그 세션 이름을, 없으면 개수를 보여 준다 */
export function statusLine(rows: readonly Row[], c: Counts, lang: Lang): string {
  const first = oldestWaiting(rows)
  if (first) return t(lang).statusWaiting(first.external ? 'Kimi Work' : cut(displayTitle(first, lang), 18), Math.max(0, c.waiting - 1))
  return statusText(c, lang, rows.filter(isBackground).length)
}

/** 상태 표시줄 문구: 승인 2 · 멈춤 1 · 완료 1 · 작업 3 · 백그라운드 1 (0 인 분류는 뺀다).
 *  백그라운드 셸만 도는 세션은 '작업'에서 빼서 따로 센다 */
export function statusText(c: Counts, lang: Lang, background = 0): string {
  const m = t(lang)
  const counts = m.statusCounts({ waiting: c.waiting, stopped: c.stopped, done: c.done, working: c.working - background, background })
  return counts || (c.idle ? m.statusSeenOnly(c.idle) : c.all ? m.unknown : m.statusNone)
}

/** 상태 표시줄 색: 승인 대기(주황) → 멈춤(빨강) → 완료(초록) 순으로 먼저 있는 것 */
export function statusTone(c: Counts): 'warning' | 'danger' | 'success' | 'neutral' {
  if (c.waiting) return 'warning'
  if (c.stopped) return 'danger'
  if (c.done) return 'success'
  return 'neutral'
}

/** 상태 표시줄 아이콘: 승인 대기는 경고, 멈춤은 오류, 그 밖에는 종 (사이드바 패널의 아이콘과 같게 해서 같은 플러그인임을 알아보게) */
export function statusIcon(c: Counts): 'warning' | 'error' | 'bell' {
  if (c.waiting) return 'warning'
  return c.stopped ? 'error' : 'bell'
}

/** 상태가 바뀌어서 알림을 띄울지: 사람이 봐야 하는 상태로 새로 들어왔을 때만.
 *  stopped = 이번 완료가 실패·중단으로 끝났는지 (그러면 완료 대신 멈춤으로 알린다)
 *  wasStopped = 바로 앞에도 멈춤이었는지 (완료로 먼저 알려진 줄에 실패 판정이 뒤늦게 붙으면 그때 한 번 알린다) */
export function notifyKind(
  prev: AgentState | undefined,
  next: AgentState,
  stopped = false,
  wasStopped = false
): 'waiting' | 'stopped' | 'done' | null {
  const needsYou = (s: AgentState | undefined) => s === 'blocked' || s === 'waiting'
  if (needsYou(next) && !needsYou(prev)) return 'waiting'
  if (next === 'done' && prev !== undefined && prev !== 'done') return stopped ? 'stopped' : 'done'
  // 완료로 먼저 알려진 줄에 실패 판정이 뒤늦게 붙은 때 (판정 없는 완료 이벤트 뒤에 판정이 실린 이벤트가 따라오는 경우)
  if (next === 'done' && prev === 'done' && stopped && !wasStopped) return 'stopped'
  return null
}
