// 패널 칩 HTML 을 만드는 순수 함수 (DOM 을 쓰지 않아 Node 테스트가 된다)
import { type Art } from './characters'
import { t, type Lang } from './i18n'
import { categoryOf, cut, DEFAULT_ORDER, displayTitle, isBackground, matches, type Category, type Counts, type Kind, type Row } from './sessions'

export function esc(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)
}

/** 몇 분 전 (now 기준) */
export function ago(at: number, now: number, lang: Lang): string {
  const m = t(lang)
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return m.justNow
  const min = Math.floor(s / 60)
  if (min < 60) return m.minutesAgo(min)
  const h = Math.floor(min / 60)
  if (h < 24) return m.hoursAgo(h)
  return m.daysAgo(Math.floor(h / 24))
}

export function tabsHtml(counts: Counts, current: Category, lang: Lang, order: readonly Kind[] = DEFAULT_ORDER): string {
  const m = t(lang)
  return (['all', ...order] as Category[]).map((id) => {
    const cls = ['tab', `t-${id}`, current === id && 'on', !counts[id] && 'zero'].filter(Boolean).join(' ')
    return `<button class="${cls}" data-filter="${id}" type="button"><i></i>${esc(m.tab[id])} <b>${counts[id]}</b></button>`
  }).join('')
}

/** 프로젝트 이름을 끝 몇 글자와 나머지로 나눈다. 좁으면 앞쪽(나머지)만 … 로 줄여, 구별되는 끝부분이 남는다 */
export const PROJECT_TAIL = 10
export function splitProject(name: string): [head: string, tail: string] {
  return name.length > PROJECT_TAIL + 4 ? [name.slice(0, -PROJECT_TAIL), name.slice(-PROJECT_TAIL)] : [name, '']
}

/** 칩 둘째 줄: 프로젝트 › 워크스페이스 · 채팅 · 시간. 좁으면 프로젝트(가운데)부터, 다음 워크스페이스(끝)를 줄인다 */
export function subHtml(row: Row, now: number, lang: Lang): string {
  const m = t(lang)
  const workspace = row.workspaceName || m.currentWorkspace
  const project = row.project?.trim() ?? ''
  const [head, tail] = splitProject(project)
  const pj = project && project !== workspace
    ? `<span class="ph${tail ? '' : ' short'}">${esc(head)}</span>${tail ? `<span class="pt">${esc(tail)}</span>` : ''}<span class="sep">${row.external ? '·' : '›'}</span>`
    : ''
  if (row.external) return `<span class="sub">${pj}<span class="rest">${ago(row.since, now, lang)}</span></span><span class="kimi-open">${esc(m.external)} ↗</span>`
  // 보고 있는 곳: 눈 아이콘은 aria-hidden 이라 화면 낭독기에는 워크스페이스 이름 뒤에 글자로 알린다 (화면에는 안 보임).
  // 다른 터미널 탭 뒤에 있는 세션(behind)은 '다른 탭'으로 알린다
  const viewing = row.here ? `<span class="sr"> (${esc(row.behind ? m.viewingOther : m.viewing)})</span>` : ''
  return `<span class="sub">${pj}<span class="ws">${esc(workspace)}</span>${viewing}<span class="rest">&nbsp;· ${row.chat ? `${esc(m.chat)} · ` : ''}${ago(row.since, now, lang)}</span></span>`
}

/** 지금 보고 있는 워크스페이스 칩의 제목 앞 눈 아이콘 */
const EYE = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M1.4 8s2.4-4.6 6.6-4.6S14.6 8 14.6 8s-2.4 4.6-6.6 4.6S1.4 8 1.4 8z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="8" cy="8" r="2.1" fill="currentColor"/></svg>'

export function chipHtml(row: Row, now: number, art: Art, lang: Lang): string {
  const m = t(lang)
  const cat = categoryOf(row)
  const key = esc(row.key)
  const title = displayTitle(row, lang)
  const workspace = row.workspaceName || m.currentWorkspace
  // 백그라운드 셸만 도는 작업 중: 회색 칩, 쉬는 캐릭터
  const bg = isBackground(row)
  const label = bg ? m.background(row.background as number) : cat === 'unknown' ? (row.awaitingInput ? m.kimiInput : m.unknown) : m.state[cat]
  const look = bg ? 'bg' : cat === 'unknown' ? 'idle' : cat
  const picture = look === 'bg' ? art.idle : art[look]
  const place = row.project && row.project !== workspace ? `${row.project} › ${workspace}` : workspace
  // 보고 있는 워크스페이스인데 다른 터미널 탭 뒤에 있다: 물들임·눈 없이 워크스페이스 이름만 강조한다 (패널 CSS 의 .here.behind)
  const behind = !!row.here && !!row.behind
  const where = row.here ? `${behind ? m.viewingOther : m.viewing}\n` : ''
  const hint = row.external ? m.external : row.chat ? m.openWorkspace : m.openTerminal
  const tip = esc(`${title}\n${place} · ${label} · ${ago(row.since, now, lang)}\n${where}${hint}`)
  const open = ` data-open="${key}" role="button" tabindex="0"`
  // 완료·멈춤: ✓(확인함으로) · 완료·멈춤·확인함: ×(목록에서 지우기)
  const finished = cat === 'done' || cat === 'stopped'
  const actions =
    (finished ? `<button class="ok" data-dismiss="${key}" type="button" title="${esc(m.markSeen)}">✓</button>` : '') +
    (finished || cat === 'idle' ? `<button class="rm" data-hide="${key}" type="button" title="${esc(m.remove)}">×</button>` : '')
  const preview = cat === 'waiting' && row.preview?.length
    ? `<span class="pv">${row.preview.map((l) => `<span>${esc(cut(l, 80))}</span>`).join('')}</span>`
    : ''
  return (
    `<div class="chip st-${look}${row.here ? ' here' : ''}${behind ? ' behind' : ''}"${open} title="${tip}">` +
    `<span class="art${picture.startsWith('<img') ? ' badge' : ''}">${picture}</span>` +
    `<span class="body"><span class="line">${row.here && !behind ? `<span class="eye" aria-hidden="true">${EYE}</span>` : ''}<span class="name">${esc(cut(title, 40))}</span></span>` +
    subHtml(row, now, lang) +
    preview +
    `</span>` +
    // 상태 글자와 ✓·× 를 한 묶음으로: 같은 높이에 나란히 (승인 대기처럼 미리보기가 있으면 첫 줄에 맞춤)
    `<span class="side"><span class="st">${esc(label)}</span>${actions}</span>` +
    `</div>`
  )
}

/** 목록의 맨 바깥 요소 하나하나 (칩마다 하나, 없으면 빈 안내 하나). 패널이 바뀐 칩만 갈아 끼울 때 쓴다 */
export function listItems(rows: readonly Row[], counts: Counts, filter: Category, now: number, art: Art, lang: Lang): string[] {
  const m = t(lang)
  const shown = rows.filter((r) => matches(r, filter))
  if (shown.length) return shown.map((r) => chipHtml(r, now, art, lang))
  return [counts.all
    ? `<div class="empty">${esc(m.emptyFilter)}</div>`
    : `<div class="empty"><b>${esc(m.emptyTitle)}</b><br>${esc(m.emptyBody)}</div>`]
}

export function listHtml(rows: readonly Row[], counts: Counts, filter: Category, now: number, art: Art, lang: Lang): string {
  return listItems(rows, counts, filter, now, art, lang).join('')
}

/** 지난번과 이번 목록 조각을 자리별로 견준다: 다른 자리들. 처음이거나 개수가 다르면 null (전부 다시 그린다) */
export function changedAt(prev: readonly string[] | undefined, next: readonly string[]): number[] | null {
  if (!prev || prev.length !== next.length) return null
  return next.flatMap((html, i) => (html === prev[i] ? [] : [i]))
}

/** 넉넉한 쪽부터 재어 들어가는 첫 단계. 하나도 안 들어가면 첫 단계 (그때는 줄을 바꾼다) */
export function firstFit<T>(levels: readonly T[], fits: (level: T) => boolean): T {
  return levels.find(fits) ?? levels[0]
}
