// 내 캐릭터: 사용자가 올린 그림으로 담이를 바꾼다 (순수 함수, DOM 을 쓰지 않아 Node 테스트가 된다).
// 그림은 패널이 128px PNG/JPEG data URL 로 줄여 플러그인 저장소(storage:own)에 칸마다 따로(character.<칸>) 둔다.
// 값 하나 한도(256KiB)가 칸 하나에만 걸리고, 칸마다 따로 쓰니 연달아 올려도 서로 덮지 않는다. 밖으로 보내지 않는다.
// 올린 SVG 도 패널에서 PNG 로 바꿔 저장하므로, 화면에는 <img> 로만 그린다 (그림 안의 스크립트가 돌 수 없다).
import { DAM, type Art } from './characters'
import { esc } from './chips'
import { t, type Lang } from './i18n'
import { isDefaultOrder, type Kind } from './sessions'

/** 'all' 은 다섯 상태에 함께 쓰는 그림, 나머지는 그 상태에서만 쓰는 그림 */
export const SLOTS = ['all', 'waiting', 'stopped', 'done', 'working', 'idle'] as const
export type Slot = (typeof SLOTS)[number]
export type CustomArt = Partial<Record<Slot, string>>
export const keyOf = (s: Slot): string => `character.${s}`
export const isCharacterKey = (key: string): boolean => SLOTS.some((s) => keyOf(s) === key)

/** 저장소 값 하나 한도는 256KiB (칸 하나). 넉넉히 남기고 자른다 */
export const MAX_IMAGE_CHARS = 200_000
/** 올린 그림을 줄여 저장하는 한 변 길이(px). 가장 큰 캐릭터(48px)를 2배 화면에 그려도 남는다. 안내 문구의 권장 크기와 같다 */
export const PICTURE_PX = 128
const DATA_URL = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/

export function isImageDataUrl(v: unknown): v is string {
  return typeof v === 'string' && v.length <= MAX_IMAGE_CHARS && DATA_URL.test(v)
}

/** 저장소에서 칸마다 읽은 값({칸: 값})을 검사한다. 쓸 그림이 하나도 없으면 null (담이) */
export function parseCustom(v: unknown): CustomArt | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const out: CustomArt = {}
  for (const s of SLOTS) {
    const img = (v as Record<string, unknown>)[s]
    if (isImageDataUrl(img)) out[s] = img
  }
  return Object.keys(out).length ? out : null
}

const img = (src: string) => `<img src="${src}" alt="" draggable="false">`

/** 칩에 그릴 캐릭터. 상태 그림 → 공통 그림 → 담이 순서로 고른다 */
export function artOf(custom: CustomArt | null): Art {
  if (!custom) return DAM
  const pick = (s: Exclude<Slot, 'all'>) => {
    const src = custom[s] ?? custom.all
    return src ? img(src) : DAM[s]
  }
  return { name: 'custom', waiting: pick('waiting'), stopped: pick('stopped'), done: pick('done'), working: pick('working'), idle: pick('idle') }
}

/** 그림 크기를 정사각형 가운데로 자르는 원본 좌표 (canvas drawImage 용) */
export function coverCrop(w: number, h: number): { sx: number; sy: number; size: number } {
  const size = Math.min(w, h)
  return { sx: Math.round((w - size) / 2), sy: Math.round((h - size) / 2), size }
}

/** 칩의 캐릭터 크기. 보통은 예전부터 쓰던 크기 그대로다 */
export const SIZES = ['normal', 'large', 'xlarge'] as const
export type Size = (typeof SIZES)[number]
export const SIZE_KEY = 'size'
export const SIZE_PX: Record<Size, number> = { normal: 28, large: 36, xlarge: 48 }

/** 저장소 값 검사. 모르는 값은 보통 */
export function parseSize(v: unknown): Size {
  return SIZES.find((s) => s === v) ?? 'normal'
}

/** 크기에 맞춘 CSS(Cascading Style Sheets) 변수. 내 그림의 상태 표시(badge)도 같은 비율(그림 28px 에 표시 12px·글자 8px)로 키운다 */
export function sizeVars(size: Size): Record<'--art' | '--badge' | '--badge-font', string> {
  const px = SIZE_PX[size]
  return { '--art': `${px}px`, '--badge': `${Math.round((px * 12) / 28)}px`, '--badge-font': `${Math.round((px * 8) / 28)}px` }
}

/** 설정 화면의 '캐릭터 크기' 부분: 세 단계 중 하나를 고른다 (지금 크기만 눌린 상태) */
export function sizeSectionHtml(size: Size, lang: Lang): string {
  const m = t(lang)
  const buttons = SIZES.map((s) => `<button type="button" data-size="${s}" aria-pressed="${s === size}">${esc(m.size[s])}</button>`).join('')
  return (
    `<section aria-labelledby="sizeT"><h4 id="sizeT">${esc(m.sizeTitle)}</h4>` +
    `<div class="sizes">${buttons}</div></section>`
  )
}

/** 설정 화면의 '내 캐릭터' 부분. 칸마다 지금 보이는 그림, 고르기, 넣은 그림이면 빼기 */
export function charSectionHtml(custom: CustomArt | null, lang: Lang): string {
  const m = t(lang)
  const art = artOf(custom)
  const slots = SLOTS.map((s) => {
    const label = s === 'all' ? m.charAll : m.state[s]
    const own = custom?.[s]
    const pic = s === 'all' ? (own ? img(own) : DAM.working) : art[s]
    return (
      `<div class="slot${own ? ' own' : ''}" data-slot="${s}">` +
      `<span class="pic">${pic}</span><span class="lbl">${esc(label)}</span>` +
      `<button type="button" data-pick="${s}" aria-label="${esc(`${label}: ${m.choose}`)}">${esc(m.choose)}</button>` +
      (own ? `<button type="button" class="clr" data-clear="${s}" aria-label="${esc(`${label}: ${m.clear}`)}">${esc(m.clear)}</button>` : '') +
      `</div>`
    )
  }).join('')
  return (
    `<section aria-labelledby="charT"><h4 id="charT">${esc(m.charTitle)}</h4>` +
    `<p>${esc(m.charHint)}</p><p>${esc(m.charSizeHint)}</p><div class="slots">${slots}</div>` +
    `<div id="charErr" role="alert"></div>` +
    (custom ? `<div class="sec-foot"><button type="button" id="resetDam">${esc(m.resetDam)}</button></div>` : '') +
    `</section>`
  )
}

/** 설정 화면의 '순서' 부분. 한 줄에 분류 하나, ↑↓ 로 옮긴다 (맨 위의 ↑, 맨 아래의 ↓ 는 못 누름) */
export function orderSectionHtml(order: readonly Kind[], lang: Lang): string {
  const m = t(lang)
  const items = order.map((k, i) => {
    const label = m.tab[k]
    return (
      `<li class="t-${k}"><i></i><span>${esc(label)}</span>` +
      `<button type="button" data-up="${k}" aria-label="${esc(m.moveUp(label))}"${i === 0 ? ' disabled' : ''}>↑</button>` +
      `<button type="button" data-down="${k}" aria-label="${esc(m.moveDown(label))}"${i === order.length - 1 ? ' disabled' : ''}>↓</button></li>`
    )
  }).join('')
  return (
    `<section aria-labelledby="orderT"><h4 id="orderT">${esc(m.orderTitle)}</h4><p>${esc(m.orderHint)}</p>` +
    `<ol class="ord">${items}</ol>` +
    (isDefaultOrder(order) ? '' : `<div class="sec-foot"><button type="button" id="resetOrder">${esc(m.resetOrder)}</button></div>`) +
    `</section>`
  )
}

/** 패널 설정 화면의 '보관'·'알림' 값. Orca 설정 화면(contributes.settings)과 같은 값을 orca.settings 로 읽고 쓴다 */
export type Prefs = { keepDays: number; notifyWaiting: boolean; notifyDone: boolean; notifyKimiDone: boolean }
export const PREF_KEYS = ['keepDays', 'notifyWaiting', 'notifyDone', 'notifyKimiDone'] as const
export const DEFAULT_KEEP_DAYS = 7

/** orca.settings.get() 값 검사. src/worker.ts 의 loadKeep·notify 와 같은 규칙:
 *  보관은 유한한 숫자일 때 0 이상 정수(아니면 7일), 승인 알림은 false 일 때만 끔, 완료 알림은 true 일 때만 켬 */
export function parsePrefs(v: unknown): Prefs {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  const keep = o.keepDays
  return {
    keepDays: typeof keep === 'number' && Number.isFinite(keep) ? Math.max(0, Math.floor(keep)) : DEFAULT_KEEP_DAYS,
    notifyWaiting: o.notifyWaiting !== false,
    notifyDone: o.notifyDone === true,
    notifyKimiDone: o.notifyKimiDone !== false
  }
}

/** 보관 기간을 하루 늘리거나 줄인다. 0 아래로는 내려가지 않고, 위쪽 한도는 두지 않는다 */
export function stepKeep(days: number, delta: 1 | -1): number {
  return Math.max(0, Math.floor(days) + delta)
}

/** 설정 화면의 '보관'·'알림' 부분. 알림 줄은 줄 전체가 스위치(role="switch") 버튼이다.
 *  화면 낭독기용 연결: −/+ 는 지금 값(keepVal·keepUnit)을 설명으로 읽어, 누를 때마다 바뀐 값이 들린다.
 *  스위치는 이름(줄 제목)과 설명(힌트)을 따로 읽는다 */
export function prefsSectionHtml(prefs: Prefs, lang: Lang): string {
  const m = t(lang)
  const n = prefs.keepDays
  const toggle = (key: Exclude<keyof Prefs, 'keepDays'>, label: string, hint: string) =>
    `<button type="button" role="switch" class="opt" data-toggle="${key}" aria-checked="${prefs[key]}" aria-labelledby="${key}L" aria-describedby="${key}H">` +
    `<span class="tx"><b id="${key}L">${esc(label)}</b><small id="${key}H">${esc(hint)}</small></span><span class="sw" aria-hidden="true"></span></button>`
  return (
    `<section aria-labelledby="keepT"><h4 id="keepT">${esc(m.keepTitle)}</h4>` +
    `<div class="opt"><span class="tx"><b id="keepL">${esc(m.keepLabel)}</b><small>${esc(m.keepHint)}</small></span>` +
    `<span class="num" role="group" aria-labelledby="keepL"><button type="button" data-keep="-1" aria-label="${esc(m.keepLess)}" aria-describedby="keepVal keepUnit"${n <= 0 ? ' disabled' : ''}>−</button>` +
    `<output id="keepVal">${n}</output>` +
    `<button type="button" data-keep="1" aria-label="${esc(m.keepMore)}" aria-describedby="keepVal keepUnit">+</button><span id="keepUnit">${esc(m.keepUnit(n))}</span></span></div></section>` +
    `<section aria-labelledby="notifyT"><h4 id="notifyT">${esc(m.notifyTitle)}</h4>` +
    toggle('notifyWaiting', m.notifyWaitingLabel, m.notifyWaitingHint) +
    toggle('notifyDone', m.notifyDoneLabel, m.notifyDoneHint) +
    toggle('notifyKimiDone', m.notifyKimiDoneLabel, m.notifyKimiDoneHint) +
    `</section>`
  )
}

/** ⚙ 를 누르면 패널 전체가 되는 설정 화면: ← (목록으로)·제목 + 내 캐릭터 + 캐릭터 크기 + 순서 + 보관 + 알림.
 *  prefs 가 null 이면(옛 Orca 라 설정을 못 읽음) 보관·알림은 그리지 않는다 */
export function settingsHtml(custom: CustomArt | null, order: readonly Kind[], size: Size, prefs: Prefs | null, lang: Lang): string {
  const m = t(lang)
  return (
    `<div class="set-head"><button type="button" id="setClose" aria-label="${esc(m.back)}" title="${esc(m.back)}">←</button><b id="setT">${esc(m.settings)}</b></div>` +
    charSectionHtml(custom, lang) +
    sizeSectionHtml(size, lang) +
    orderSectionHtml(order, lang) +
    (prefs ? prefsSectionHtml(prefs, lang) : '') +
    `<details id="kimiLog"><summary>${esc(m.kimiLog)}</summary><pre></pre></details>`
  )
}
