// 룩앤미담(Looknme Dam) 사이드바 패널 (HTML). 예전 앱의 화면 칩 모양: 캐릭터 + 이름 + 상태, 완료는 초록 테두리, 승인은 주황 깜빡임.
// 칩을 누르면 그 터미널로 이동하고, 완료 칩의 ✓ 는 완료 표시만 지운다.
// 색은 Orca 테마를 따른다: Orca 가 <html> 에 light/dark 클래스를 붙이고 바뀌면 바로 바꿔 준다.
import type { Snapshot } from './protocol'
import { DAM, type Art } from './characters'
import { changedAt, esc, firstFit, listItems, tabsHtml } from './chips'
import { artOf, coverCrop, isCharacterKey, keyOf, MAX_IMAGE_CHARS, parseCustom, parsePrefs, parseSize, PICTURE_PX, settingsHtml, SIZE_KEY, sizeVars, SLOTS, stepKeep, type CustomArt, type Prefs, PREF_KEYS, type Size, type Slot } from './custom'
import { langOf, t } from './i18n'
import { ISSUE_NEW_URL, issueUrl, osOf } from './report'
import { CATEGORIES, countByCategory, DEFAULT_ORDER, moveKind, ORDER_KEY, parseOrder, sortRows, type Category, type Counts, type Kind, type Row } from './sessions'

/** Orca UI 언어 (en·ko·zh·ja, 그 밖은 영어) */
const lang = langOf(orca.locale)
const m = t(lang)
document.documentElement.lang = lang

const STYLE = `
/* 밝은 테마 (기본): 흰 바탕 위 연한 회색 칩 */
:root {
  --chip:#F1F3F5; --chip-hover:#E9ECEF; --chip-fg:#212529; --muted:#868E96; --chip-border:#E9ECEF; --shadow:0 1px 2px rgba(0,0,0,.06);
  --bar:#F1F3F5; --bar-fg:#495057; --tab-on:#FFFFFF; --tab-on-fg:#212529; --tab-on-shadow:0 1px 2px rgba(0,0,0,.12); --tab-hover:rgba(0,0,0,.05); --pj-bg:rgba(0,0,0,.07); --pj-fg:#495057;
  --wait:#F76707; --wait-fg:#D9480F; --wait-glow:rgba(247,103,7,.28);
  --done:#40C057; --done-fg:#2B8A3E; --work-fg:#4263EB; --idle:#ADB5BD; --stop:#F03E3E; --stop-fg:#C92A2A;
  --ok-bg:rgba(0,0,0,.05); --pv-bg:rgba(247,103,7,.08); --pv-fg:#495057;
  --view:#1098AD; --view-fg:#0C5F6E; --view-mix:20%;
}
/* 어두운 테마: 예전 앱처럼 짙은 칩 */
html.dark {
  --view:#3BC9DB; --view-fg:#66D9E8; --view-mix:14%;
  --chip:#2B2D35; --chip-hover:#34363F; --chip-fg:#F1F3F5; --muted:#ADB5BD; --chip-border:#3A3C45; --shadow:0 2px 8px rgba(0,0,0,.25);
  --bar:#2B2D35; --bar-fg:#DEE2E6; --tab-on:#F1F3F5; --tab-on-fg:#1D1F27; --tab-on-shadow:none; --tab-hover:rgba(255,255,255,.08); --pj-bg:rgba(255,255,255,.10); --pj-fg:#DEE2E6;
  --wait:#E8590C; --wait-fg:#FFA94D; --wait-glow:rgba(232,89,12,.35);
  --done:#2F9E44; --done-fg:#8CE99A; --work-fg:#91A7FF; --idle:#868E96; --stop:#E03131; --stop-fg:#FFA8A8;
  --ok-bg:rgba(255,255,255,.08); --pv-bg:rgba(255,169,77,.1); --pv-fg:#CED4DA;
}
html, body { margin:0; background:var(--orca-background); color:var(--orca-foreground);
  font:12px/1.4 var(--orca-font-sans, -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", sans-serif); }
#kimiLog { margin-top:14px; }
#kimiLog summary { cursor:pointer; }
#kimiLog pre { user-select:text; white-space:pre-wrap; overflow-wrap:anywhere; font-size:12px; }
body { padding:10px; box-sizing:border-box; user-select:none; }
/* 탭 여섯 개는 한 줄에 두려 한다. 그려 보고 넘치면 패널이 여백을 줄이고(.tight), 그래도 넘치면 색 점을 숨긴다(.nodot).
   그래도 안 들어가면 넉넉한 여백으로 돌아가 줄을 바꾼다. 글자 수·언어·글꼴·패널 너비가 바뀌어도 다시 잰다 (fitTabs) */
#tabs { display:flex; flex-wrap:wrap; gap:2px; padding:3px; border-radius:14px; background:var(--bar); color:var(--bar-fg); margin-bottom:10px; }
.tab { all:unset; display:inline-flex; align-items:center; gap:4px; padding:3px 8px; border-radius:11px; cursor:pointer; font-size:11px; white-space:nowrap; }
#tabs.tight { gap:1px; } #tabs.tight .tab { gap:3px; padding:3px 6px; } #tabs.nodot .tab i { display:none; }
.tab:hover { background:var(--tab-hover); } .tab.on { background:var(--tab-on); color:var(--tab-on-fg); box-shadow:var(--tab-on-shadow); } .tab.zero { opacity:.45; }
/* 탭 사이가 1px 이어도 포커스 테두리가 옆 탭을 덮지 않게 안쪽에 그린다 */
.tab:focus-visible { outline:2px solid var(--orca-ring, #4263EB); outline-offset:-2px; }
.tab i { width:7px; height:7px; border-radius:50%; background:var(--muted); } .tab b { font-weight:700; }
.t-waiting i { background:var(--wait); } .t-stopped i { background:var(--stop); } .t-done i { background:var(--done); } .t-working i { background:var(--work-fg); } .t-idle i { background:var(--idle); }
#list { display:flex; flex-direction:column; gap:6px; }
.chip { position:relative; display:flex; align-items:center; gap:8px; padding:4px 10px 4px 5px; border-radius:18px; background:var(--chip); color:var(--chip-fg);
  border:1.5px solid var(--chip-border); box-shadow:var(--shadow); outline:none; }
.chip[data-open] { cursor:pointer; transition:transform .08s, opacity .12s; }
.chip[data-open]:hover { background:var(--chip-hover); } .chip[data-open]:active { transform:scale(.98); }
/* 지금 Orca 에서 보고 있는 워크스페이스의 칩: 배경을 옅게 물들이고 제목 앞에 눈 아이콘. 상태 테두리 색은 그대로 둔다.
   그 가운데 다른 터미널 탭 뒤에 있는 칩(.behind)은 물들임·눈 없이 워크스페이스 이름만 청록색 굵은 글씨로 남긴다 */
.eye { flex:none; align-self:center; margin-right:-3px; color:var(--view-fg); } .eye svg { display:block; }
.chip.here:not(.behind) { --chip-here:color-mix(in srgb, var(--chip), var(--view) var(--view-mix)); background:var(--chip-here); }
.chip.here:not(.behind):hover { --chip-here:color-mix(in srgb, var(--chip-hover), var(--view) var(--view-mix)); }
.chip.here:not(.behind) .art.badge::after { box-shadow:0 0 0 1.5px var(--chip-here); } .chip.here:not(.behind) .rm:not(:hover) { background:var(--chip-here); }
/* 물든 배경 위에서도 글자 대비가 다른 칩과 같게 한다 (밝은 테마는 글자색을 살짝 진하게, 어두운 테마는 물을 14% 로 옅게 들여 맞춘다) */
html:not(.dark) .chip.here:not(.behind) { --muted:#767D84; --wait-fg:#BF3F0D; --done-fg:#267937; --work-fg:#3956CC; --stop-fg:#AD2424; }
.chip.here .ws { color:var(--view-fg); font-weight:700; }
/* 보고 있는 곳이면 확인함 칩도 흐리게 하지 않는다 (다른 탭 뒤에 있는 것은 다른 확인함 칩처럼 흐리게 둔다) */
.chip.here:not(.behind).st-idle:not(.opening) { opacity:1; }
.chip.opening { opacity:.6; transform:scale(.98); } .chip:focus-visible { outline:2px solid var(--orca-ring, #4263EB); outline-offset:1px; }
/* 캐릭터 크기는 ⚙ 에서 고른다 (--art, 내 그림의 상태 표시는 --badge·--badge-font). 기본은 28px */
.art { flex:none; width:var(--art, 28px); height:var(--art, 28px); align-self:flex-start; margin-top:2px; } .art svg { width:100%; height:100%; display:block; }
/* 내 캐릭터: 동그랗게 자른 그림 + 오른쪽 아래 상태 표시 (그림만으로는 상태를 모르니) */
.art img, .pic img { width:100%; height:100%; display:block; border-radius:50%; object-fit:cover; }
.art.badge { position:relative; }
.art.badge::after { position:absolute; right:-3px; bottom:-3px; width:var(--badge, 12px); height:var(--badge, 12px); border-radius:50%; color:#fff; text-align:center;
  font:700 var(--badge-font, 8px)/var(--badge, 12px) -apple-system, sans-serif; box-shadow:0 0 0 1.5px var(--chip); content:''; }
.st-waiting .art.badge::after { content:'!'; background:var(--wait); }
.st-stopped .art.badge::after { content:'■'; background:var(--stop); }
.st-done .art.badge::after { content:'✓'; background:var(--done); }
.st-working .art.badge::after { content:'•'; background:var(--work-fg); }
.st-idle .art.badge::after, .st-bg .art.badge::after { content:'z'; background:var(--idle); }
#set { display:none; margin-bottom:10px; padding:8px 10px 10px; border-radius:12px; background:var(--chip); color:var(--chip-fg); border:1px solid var(--chip-border); }
#set.open { display:block; }
/* ⚙ 를 누르면 패널 전체가 설정 화면이 된다: 탭·목록·아래 바를 숨기고, 설정은 카드 없이 패널 바탕 위에 바로 그린다.
   #err 는 글자를 띄울 때 style 로 display 를 바꾸므로 !important 로 숨긴다 */
body.set-open #tabs, body.set-open #err, body.set-open #list, body.set-open #foot { display:none !important; }
body.set-open #set { margin:0; padding:0; border:0; border-radius:0; background:none; color:inherit; }
.set-head { display:flex; align-items:center; gap:6px; font-size:13px; font-weight:700; }
#set h4 { margin:12px 0 0; font-size:12px; }
#set section + section { border-top:1px solid var(--chip-border); margin-top:12px; }
#set p { margin:2px 0 8px; color:var(--muted); font-size:11px; line-height:1.45; }
.slots { display:grid; grid-template-columns:repeat(auto-fill, minmax(78px, 1fr)); gap:6px; }
.slot { display:flex; flex-direction:column; align-items:center; gap:3px; padding:6px 4px; border-radius:10px; border:1.5px dashed var(--idle); }
.slot.own { border:1.5px solid var(--done); } .slot.drag { border-color:var(--orca-ring, #4263EB); background:var(--tab-hover); }
.pic { width:40px; height:40px; } .pic svg { width:100%; height:100%; display:block; }
.lbl { font-size:11px; font-weight:600; text-align:center; }
#set button { all:unset; cursor:pointer; font-size:10.5px; padding:2px 6px; border-radius:6px; color:var(--muted); text-align:center; }
#set button:hover { background:var(--tab-hover); color:var(--chip-fg); }
#set button:focus-visible { outline:2px solid var(--orca-ring, #4263EB); }
#set .clr { color:var(--orca-destructive, #e03131); }
/* ← (목록으로): 24px 동그란 버튼 */
#set #setClose { box-sizing:border-box; width:24px; height:24px; padding:0; border-radius:12px; line-height:22px; font-size:15px; color:var(--bar-fg); background:var(--bar); }
#set #setClose:hover { background:var(--tab-on); color:var(--tab-on-fg); box-shadow:var(--tab-on-shadow); }
#set button:disabled { opacity:.3; cursor:default; background:none; }
.ord { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:3px; }
.ord li { display:flex; align-items:center; gap:6px; padding:3px 4px 3px 8px; border-radius:8px; background:var(--tab-hover); }
.ord li span { flex:1; font-size:12px; }
.ord li i { width:7px; height:7px; border-radius:50%; }
.ord button { font-size:13px !important; width:22px; padding:1px 0 !important; }
/* 캐릭터 크기: 나란히 붙은 버튼 셋, 고른 것만 밝게 */
.sizes { display:flex; gap:2px; margin-top:6px; padding:2px; border-radius:9px; background:var(--tab-hover); }
#set .sizes button { flex:1; padding:4px 6px; border-radius:7px; font-size:11px; color:var(--chip-fg); }
#set .sizes button[aria-pressed="true"] { background:var(--tab-on); color:var(--tab-on-fg); box-shadow:var(--tab-on-shadow); font-weight:600; }
/* 보관·알림 줄. 알림 줄은 줄 전체가 <button> 이라 #set button 의 작은 글자·가운데 정렬에 눌리지 않게 #set .opt 로 우선순위를 높인다 */
#set .opt { box-sizing:border-box; width:100%; display:flex; align-items:center; gap:8px; padding:6px 8px; border-radius:8px; background:var(--tab-hover); margin-top:4px;
  font-size:12px; text-align:start; color:inherit; }
#set .opt:hover { background:var(--tab-hover); color:inherit; }
#set .tx { flex:1; min-width:0; } #set .tx b { display:block; font-size:12px; font-weight:600; }
#set .tx small { display:block; font-size:10.5px; line-height:1.4; color:var(--muted); }
/* 스위치 모양 (읽는 값은 버튼의 aria-checked): 꺼짐 회색, 켜짐 초록, 손잡이 흰색 */
#set .sw { flex:none; position:relative; width:30px; height:18px; border-radius:9px; background:var(--idle); }
#set .sw::after { content:''; position:absolute; top:2px; left:2px; width:14px; height:14px; border-radius:50%; background:#fff; box-shadow:0 1px 2px rgba(0,0,0,.2); }
#set .opt[aria-checked="true"] .sw { background:var(--done); } #set .opt[aria-checked="true"] .sw::after { left:14px; }
/* 보관 기간: − 숫자 + 일 */
#set .num { flex:none; display:flex; align-items:center; gap:3px; font-size:11px; color:var(--muted); }
#set .num button { width:20px; height:20px; padding:0; border-radius:6px; line-height:19px; font-size:13px; color:var(--bar-fg); }
#set .num output { min-width:22px; padding:2px 4px; border-radius:6px; text-align:center; font-size:12px; font-weight:600; color:var(--tab-on-fg); background:var(--tab-on); box-shadow:var(--tab-on-shadow); }
#foot #setBtn, #foot #reportBtn { padding:0 8px; } #foot #setBtn svg, #foot #reportBtn svg { display:block; }
#foot #reportBtn { margin-right:auto; }
#charErr { color:var(--orca-destructive, #e03131); font-size:11px; margin-top:6px; } #charErr:empty { display:none; }
.sec-foot { display:flex; justify-content:flex-end; margin-top:6px; }
.body { flex:1; min-width:0; display:flex; flex-direction:column; }
.line { display:flex; align-items:baseline; gap:8px; min-width:0; }
.name { font-weight:600; font-size:13px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }
.st { flex:none; font-size:12px; line-height:22px; color:var(--muted); }
/* 오른쪽 묶음: 상태 글자 + ✓ + ×. 칩 높이의 가운데에 한 줄로 */
.side { flex:none; align-self:center; display:flex; align-items:center; gap:6px; height:22px; margin-left:4px; }
.st-waiting .side { align-self:flex-start; margin-top:3px; }
.sub { display:flex; min-width:0; overflow:hidden; font-size:10.5px; color:var(--muted); white-space:nowrap; }
.kimi-open { margin-top:2px; color:var(--work-fg); font-size:11px; }
/* 좁아지면 긴 프로젝트 이름의 앞쪽(끝 10글자 .pt 는 남김) → 워크스페이스·짧은 프로젝트 이름(끝) 순서로 줄인다.
   채팅·시간은 줄이지 않는다 */
.sub .ph { min-width:1.2em; flex:0 1000 auto; overflow:hidden; text-overflow:ellipsis; }
.sub .ph.short { min-width:1.5em; flex:0 1 auto; }
/* 프로젝트 이름은 둥근 배경 (앞쪽 .ph 와 끝 글자 .pt 가 이어져 한 덩어리로 보이게) */
.sub .ph, .sub .pt { background:var(--pj-bg); color:var(--pj-fg); line-height:15px; }
.sub .ph { padding-left:5px; border-radius:7px 0 0 7px; }
.sub .pt { padding-right:5px; border-radius:0 7px 7px 0; }
.sub .ph.short { padding-right:5px; border-radius:7px; }
.sub .pt, .sub .rest, .sub .sep { flex:none; }
.sub .sep { margin:0 3px; opacity:.7; }
.sub .ws { min-width:1.5em; flex:0 1 auto; overflow:hidden; text-overflow:ellipsis; }
/* 화면 낭독기에만 읽히는 글자: 자리를 차지하지 않아 둘째 줄의 줄임에 끼어들지 않는다 */
.sr { position:absolute; width:1px; height:1px; margin:-1px; padding:0; border:0; overflow:hidden; clip:rect(0 0 0 0); clip-path:inset(50%); white-space:nowrap; }
.pv { display:flex; flex-direction:column; margin:4px 0 2px; padding:4px 6px; border-radius:6px; background:var(--pv-bg); color:var(--pv-fg);
  font:10.5px/1.35 var(--orca-font-mono, ui-monospace, Menlo, monospace); }
.pv span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.st-waiting { border-color:var(--wait); animation:pulse 1.4s ease-in-out infinite; } .st-waiting .st { color:var(--wait-fg); font-weight:700; }
.st-done { border-color:var(--done); } .st-done .st { color:var(--done-fg); }
.st-stopped { border-color:var(--stop); } .st-stopped .st { color:var(--stop-fg); font-weight:700; }
.st-working .st { color:var(--work-fg); }
.st-bg .st { color:var(--muted); }
.st-idle { opacity:.7; }
.ok { all:unset; flex:none; width:22px; height:22px; border-radius:50%; text-align:center; line-height:22px; color:var(--done-fg);
  background:var(--ok-bg); cursor:pointer; font-size:12px; } .ok:hover { background:var(--done); color:#fff; }
.ok:focus-visible, .rm:focus-visible { outline:2px solid var(--orca-ring, #4263EB); }
/* × 는 자리를 차지하지 않게 칩 오른쪽 위 모서리에 띄운다 (✓·상태 글자가 오른쪽 끝에 붙도록) */
.rm { all:unset; position:absolute; top:-6px; right:-4px; width:18px; height:18px; border-radius:50%; text-align:center; line-height:17px;
  color:var(--muted); background:var(--chip); box-shadow:0 0 0 1px var(--ok-bg); cursor:pointer; font-size:12px; opacity:0; } .chip:hover .rm, .rm:focus-visible { opacity:1; }
.rm:hover { background:var(--ok-bg); color:var(--chip-fg); }
@media (hover: none) { .rm { opacity:1; } }
.empty { padding:18px 8px; text-align:center; color:var(--orca-muted-foreground, #868e96); line-height:1.6; }
/* 아래 바: 위쪽 탭 바와 같은 둥근 회색 바 */
#foot { display:flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:2px; margin-top:12px; padding:3px; border-radius:14px; background:var(--bar); }
#foot button { all:unset; box-sizing:border-box; display:inline-flex; white-space:nowrap; align-items:center; justify-content:center; height:24px; line-height:1; cursor:pointer; padding:0 10px; border-radius:11px; color:var(--bar-fg); font-size:11px; }
#foot button:hover { background:var(--tab-hover); }
#foot button:focus-visible { outline:2px solid var(--orca-ring, #4263EB); }
#err { display:none; color:var(--orca-destructive, #e03131); padding:8px 2px; }
@keyframes pulse { 0%,100% { box-shadow:var(--shadow); } 50% { box-shadow:0 0 0 3px var(--wait-glow), var(--shadow); } }
@media (prefers-reduced-motion: reduce) { .st-waiting { animation:none; } }
`

const FILTER_KEY = 'looknmedam.filter'
/** 워커에 '패널 살아 있음'을 알리는 간격 (워커의 PANEL_STALE_MS 보다 충분히 짧게) */
const ALIVE_MS = 3_000
const EMPTY: Counts = { all: 0, waiting: 0, stopped: 0, done: 0, working: 0, idle: 0 }

let rows: Row[] = []
/** 사용자가 올린 그림 (없으면 담이) */
let custom: CustomArt | null = null
let art: Art = DAM
let setOpen = false
/** 설정 화면을 열 때의 목록 스크롤 위치 (닫으면 되돌린다) */
let setScroll = 0
/** 보관·알림 (Orca 설정과 같은 값). 옛 Orca 라 설정을 못 읽으면 null 이고, 설정 화면에서 그 두 부분만 빠진다 */
let prefs: Prefs | null = null
/** 분류 순서 (사용자가 ⚙ 에서 바꿈) */
let order: Kind[] = [...DEFAULT_ORDER]
/** 칩의 캐릭터 크기 (사용자가 ⚙ 에서 고름). 저장소를 읽기 전에도 지난번 크기로 그리도록 localStorage 에도 둔다 */
const SIZE_LOCAL_KEY = 'looknmedam.size'
let size: Size = 'normal'
try {
  size = parseSize(localStorage.getItem(SIZE_LOCAL_KEY))
} catch {}
const applySize = () => {
  for (const [name, value] of Object.entries(sizeVars(size))) document.documentElement.style.setProperty(name, value)
}
applySize()
let counts: Counts = EMPTY
let loaded = false
let rev = -1
let filter: Category = 'all'
try {
  const saved = localStorage.getItem(FILTER_KEY)
  if (saved && (CATEGORIES as string[]).includes(saved)) filter = saved as Category
} catch {}

document.head.insertAdjacentHTML('beforeend', `<style>${STYLE}</style>`)
document.body.innerHTML = `<div id="set" role="region" aria-labelledby="setT"></div><div id="tabs"></div><div id="err"></div><div id="list"><div class="empty">${esc(m.loading)}</div></div>
<div id="foot"><button id="setBtn" type="button" aria-expanded="false" aria-controls="set" aria-label="${esc(m.settings)}" title="${esc(m.settings)}"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button><button id="reportBtn" type="button" aria-label="${esc(m.feedback)}" title="${esc(m.feedback)}"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M13 8H7"/><path d="M17 12H7"/></svg></button><button id="dismissAll" type="button">${esc(m.markAllSeen)}</button><button id="refresh" type="button">${esc(m.refresh)}</button></div>
<input id="file" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" hidden>`
const $ = (id: string) => document.getElementById(id) as HTMLElement
// 내용이 그대로면 DOM(Document Object Model)을 다시 만들지 않는다. 다시 만들면 그림·애니메이션이 깜빡인다
const drawn = new WeakMap<Element, string>()
function setHtml(el: Element, html: string): boolean {
  if (drawn.get(el) === html) return false
  drawn.set(el, html)
  el.innerHTML = html
  return true
}

/** 지난번에 그린 목록 조각 (칩마다 하나) */
let listShown: string[] | undefined
/** 목록은 바뀐 칩만 갈아 끼운다. 보고 있는 곳이 바뀔 때마다 모든 칩을 다시 만들면 승인 칩 깜빡임이 처음부터 다시 돌고,
 *  내 그림이 번쩍이고, 누른 칩의 눌림 표시(.opening)가 바로 사라진다 */
function setList(items: string[]): void {
  const list = $('list')
  const at = changedAt(listShown, items)
  listShown = items
  // 누르는 중인 칩은 다시 그린 뒤에도 눌림 표시를 잇는다 (누르면 그 워크스페이스로 가면서 보고 있는 곳 표시가 붙거나 자리가 바뀐다)
  const opening = list.querySelector<HTMLElement>('.opening')?.dataset.open
  // 자리 i 의 자식을 i 번째 조각으로 바꾸므로 줄 순서가 바뀌어도 맞다. 자식 수가 다르거나(처음 그림 등) 조각이 요소 하나가 아니면 통째로
  let patched = !!at && list.children.length === items.length
  for (const i of patched && at ? at : []) {
    const tpl = document.createElement('template')
    tpl.innerHTML = items[i]
    const next = tpl.content.firstElementChild
    if (!next || tpl.content.childNodes.length !== 1) {
      patched = false
      break
    }
    list.children[i].replaceWith(next)
  }
  if (!patched) list.innerHTML = items.join('')
  if (opening !== undefined) list.querySelector(`[data-open="${CSS.escape(opening)}"]`)?.classList.add('opening')
}

/** 탭 여백 단계: 넉넉함 → 좁힘 → 좁히고 색 점 숨김 */
const TAB_LEVELS = [[], ['tight'], ['tight', 'nodot']] as const
/** 탭이 한 줄에 들어가는 가장 넉넉한 단계를 고른다 (첫 탭과 끝 탭의 높이가 같으면 한 줄). 늘 처음부터 재므로 몇 번 불러도 같은 결과 */
function fitTabs(): void {
  const bar = $('tabs')
  const first = bar.firstElementChild as HTMLElement | null
  const last = bar.lastElementChild as HTMLElement | null
  if (!first || !last) return
  const use = (level: readonly string[]) => {
    bar.classList.toggle('tight', level.includes('tight'))
    bar.classList.toggle('nodot', level.includes('nodot'))
  }
  use(firstFit<readonly string[]>(TAB_LEVELS, (level) => {
    use(level)
    return first.offsetTop === last.offsetTop
  }))
}
// 패널 너비·글꼴이 바뀌면 다시 잰다. 클래스는 관찰 알림 밖(다음 프레임)에서 바꾼다 (안에서 바꾸면 "ResizeObserver loop" 오류)
new ResizeObserver(() => requestAnimationFrame(fitTabs)).observe($('tabs'))

function render(): void {
  // 다시 그려도 키보드로 고른 칩·탭에 포커스가 남게
  const active = document.activeElement as HTMLElement | null
  const focusSel = active?.dataset.open !== undefined
    ? `[data-open="${CSS.escape(active.dataset.open)}"]`
    : active?.dataset.filter !== undefined
      ? `[data-filter="${CSS.escape(active.dataset.filter)}"]`
      : active?.dataset.pick !== undefined
        ? `[data-pick="${CSS.escape(active.dataset.pick)}"]`
        : active?.dataset.up !== undefined
          ? `[data-up="${CSS.escape(active.dataset.up)}"]`
          : active?.dataset.down !== undefined
            ? `[data-down="${CSS.escape(active.dataset.down)}"]`
            : active?.dataset.size !== undefined
              ? `[data-size="${CSS.escape(active.dataset.size)}"]`
              : active?.dataset.keep !== undefined
                ? `[data-keep="${CSS.escape(active.dataset.keep)}"]`
                : active?.dataset.toggle !== undefined
                  ? `[data-toggle="${CSS.escape(active.dataset.toggle)}"]`
                  : active?.id ? `#${CSS.escape(active.id)}` : null
  renderChar()
  if (setHtml($('tabs'), tabsHtml(counts, filter, lang, order))) fitTabs() // 같은 작업 안에서 재어 깜빡이지 않는다
  if (loaded) setList(listItems(sortRows(rows, order), counts, filter, Date.now(), art, lang))
  $('dismissAll').style.display = counts.done ? '' : 'none'
  $('dismissAll').title = m.markAllSeenTip(counts.done) // 몇 개를 어디로 옮기는지 (멈춤은 옮기지 않는다)
  if (focusSel) document.querySelector<HTMLElement>(focusSel)?.focus()
}

function apply(snap: Snapshot): void {
  if (snap.rev < rev) return // 늦게 도착한 옛 목록
  rev = snap.rev
  rows = snap.rows
  counts = snap.counts
  loaded = true
  $('err').style.display = 'none'
  render()
}

/** 의견·문제 보내기: 진단 정보(개수·버전)를 붙인 GitHub 새 이슈 화면을 기본 브라우저로 연다 */
async function report(): Promise<void> {
  try {
    const diag = await orca.plugin.request('report.diagnostics')
    await orca.shell?.openExternal(issueUrl(diag, { os: osOf(navigator.userAgent), lang }))
  } catch {
    // 진단 정보를 못 받아도 빈 양식이라도 연다
    await orca.shell?.openExternal(ISSUE_NEW_URL).catch(() => {})
  }
}

async function load(name: 'sessions.get' | 'sessions.refresh'): Promise<void> {
  try {
    apply(await orca.plugin.request(name))
  } catch (e) {
    $('err').textContent = m.loadError((e as Error).message)
    $('err').style.display = 'block'
  }
}

/** 워커 응답을 기다리지 않고 화면부터 바꾼다 (워커가 보내는 다음 목록이 최종 상태) */
function optimistic(key: string, change: 'seen' | 'hide'): void {
  const row = rows.find((r) => r.key === key)
  if (!row || row.state !== 'done') return
  if (change === 'hide') rows = rows.filter((r) => r.key !== key)
  else if (!row.dismissed) rows = rows.map((r) => (r.key === key ? { ...r, dismissed: true } : r))
  else return
  counts = countByCategory(rows)
  render()
}

/** 칩을 누르면 바로 눌림 표시 → 이동. 이동이 안 되면 목록을 다시 받아 원래대로 */
async function openSession(key: string): Promise<void> {
  const external = rows.find((r) => r.key === key)?.external
  if (!external) optimistic(key, 'seen')
  const chip = () => document.querySelector<HTMLElement>(`[data-open="${CSS.escape(key)}"]`)
  chip()?.classList.add('opening')
  try {
    const { opened } = await orca.plugin.request('session.open', { key })
    if (opened) {
      $('err').style.display = 'none'
      return
    }
  } catch {
    // A worker restart can reject the request before it returns a result.
  } finally {
    chip()?.classList.remove('opening')
  }
  if (external) {
    $('err').textContent = m.moveFailed('Kimi Work')
    $('err').style.display = 'block'
  } else void load('sessions.get')
}


// ── 내 캐릭터 ──────────────────────────────────────────────
let charShown = ''
function renderChar(): void {
  const box = $('set')
  box.classList.toggle('open', setOpen)
  document.body.classList.toggle('set-open', setOpen) // 패널 전체가 설정 화면 (탭·목록·아래 바는 숨김)
  $('setBtn').setAttribute('aria-expanded', String(setOpen))
  if (!setOpen) return
  const html = settingsHtml(custom, order, size, prefs, lang)
  if (html === charShown) return // 같은 내용이면 다시 그리지 않는다 (30초 새로 그림·끌어 놓기 표시 유지)
  box.innerHTML = html
  const details = $('kimiLog') as HTMLDetailsElement
  const output = details.querySelector('pre')!
  details.ontoggle = async () => {
    if (!details.open) return
    output.textContent = m.loading
    try {
      const changes = await orca.plugin.request('kimi.log')
      output.textContent = changes.map(c => `${c.time} #${c.session} ${c.raw} → ${c.state} (${c.reason})`).join('\n') || m.kimiLogEmpty
    } catch {
      output.textContent = m.loadError(m.kimiLog)
    }
  }
  charShown = html
}

function openChar(): void {
  setScroll = window.scrollY
  setOpen = true
  render()
  window.scrollTo(0, 0)
  document.querySelector<HTMLElement>('#setClose')?.focus()
}

function closeChar(focusButton: boolean): void {
  setOpen = false
  charShown = ''
  charError('')
  render()
  // 숨어 있는 동안 fitTabs 는 높이 0 으로 재므로, 탭이 다시 보이는 이 작업 안에서 다시 잰다 (깜빡이지 않게)
  fitTabs()
  window.scrollTo(0, setScroll)
  if (focusButton) $('setBtn').focus({ preventScroll: true })
}

// ── 보관·알림 (Orca 설정 → 플러그인 → Looknme Dam 과 같은 값) ──────────────────
/** 패널의 orca.settings 는 host API(Application Programming Interface) 1.2 부터 있다 (orca-host 타입 정의: "panels and editors: 1.2"). 타입에는 늘 있지만
 *  옛 Orca 에서는 없을 수 있어 여기 한 곳에서 좁힌다 */
function settingsApi(): Partial<typeof orca.settings> | undefined {
  return (orca as { settings?: Partial<typeof orca.settings> }).settings
}

/** 저장 중인 값 수. 그 사이 읽은 값은 옛 값일 수 있어 버리고, 마지막 저장이 끝나면 다시 읽는다 */
let prefSaving = 0
/** 읽기·저장을 시작할 때마다 오른다. 읽기가 끝났을 때 번호가 달라져 있으면 그 사이 더 새로운 읽기·저장이 시작된 것이라 버린다
 *  (늦게 도착한 옛 값이 화면을 덮지 않게) */
let prefGen = 0
/** 마지막으로 읽어 온 값. 그 뒤의 읽기가 한 번 실패해도 이 값으로 그린다 (처음부터 못 읽으면 null) */
let prefsRead: Prefs | null = null
async function loadPrefs(): Promise<void> {
  const gen = ++prefGen
  let got: unknown
  let ok = true
  try {
    const api = settingsApi()
    if (!api?.get) throw new Error('settings unavailable')
    got = await api.get()
  } catch {
    ok = false
  }
  if (gen !== prefGen || prefSaving) return
  // 못 읽으면 마지막으로 읽은 값으로 (바꾼 척한 값을 남기지 않는다). 한 번도 못 읽었으면 null 이라 보관·알림만 빠진다
  if (ok) prefsRead = parsePrefs(got)
  prefs = prefsRead
  render()
}

/** 값 하나를 바꾸고 저장한다. 화면은 먼저 바꾸고, 저장이 안 되면 저장된 값으로 되돌린다 */
async function savePref(key: (typeof PREF_KEYS)[number], value: number | boolean): Promise<void> {
  if (!prefs) return
  prefs = { ...prefs, [key]: value }
  render()
  prefGen++ // 지금 읽는 중인 값은 이 저장보다 옛 값이다
  prefSaving++
  try {
    const api = settingsApi()
    if (!api?.set) throw new Error('settings unavailable')
    await api.set(key, value) // keepDays 는 정수로 보낸다 (선언된 설정은 타입이 다르면 action_failed)
    // 저장된 값은 이제 이것이다. 뒤이은 읽기가 실패해도 화면이 저장 전 값으로 돌아가지 않게 한다
    if (prefsRead) prefsRead = { ...prefsRead, [key]: value }
  } catch (e) {
    console.warn('looknmedam: could not save setting', key, e)
  } finally {
    prefSaving--
  }
  if (!prefSaving) await loadPrefs()
}

// ── 순서 ──────────────────────────────────────────────
async function loadOrder(): Promise<void> {
  order = parseOrder(await orca.storage.get(ORDER_KEY).catch(() => null))
  render()
}

/** 순서를 바꾸고 저장한다. 화면은 먼저 바꾼다 */
async function saveOrder(next: Kind[]): Promise<void> {
  order = next
  render()
  await orca.storage.set(ORDER_KEY, next).catch(() => {})
}

// ── 캐릭터 크기 ──────────────────────────────────────────────
function useSize(v: unknown): void {
  size = parseSize(v)
  applySize()
  try {
    localStorage.setItem(SIZE_LOCAL_KEY, size)
  } catch {}
  render()
}

async function loadSize(): Promise<void> {
  let saved: unknown
  try {
    saved = await orca.storage.get(SIZE_KEY)
  } catch {
    return // 저장소를 못 읽으면 지금 크기를 그대로 둔다 (보통으로 되돌리지 않는다)
  }
  useSize(saved)
}

/** 크기를 바꾸고 저장한다. 화면은 먼저 바꾼다 */
async function saveSize(next: Size): Promise<void> {
  useSize(next)
  await orca.storage.set(SIZE_KEY, next).catch(() => {})
}

function useCustom(v: unknown): void {
  custom = parseCustom(v)
  art = artOf(custom)
  render()
}

async function loadCustom(): Promise<void> {
  const got: Record<string, unknown> = {}
  await Promise.all(SLOTS.map(async (s) => {
    got[s] = await orca.storage.get(keyOf(s)).catch(() => null)
  }))
  useCustom(got)
}

function charError(text: string): void {
  const el = document.getElementById('charErr')
  if (el) el.textContent = text
}

/** 칸 하나만 바꾼다 (url 이 null 이면 뺀다). 칸마다 키가 달라 연달아 바꿔도 서로 덮지 않는다 */
async function saveSlot(slot: Slot, url: string | null): Promise<void> {
  charError('')
  try {
    if (url) await orca.storage.set(keyOf(slot), url)
    else await orca.storage.delete(keyOf(slot))
  } catch (e) {
    console.warn('looknmedam: could not save picture', e)
    charError(m.charSaveError)
  }
  await loadCustom()
}

async function resetDam(): Promise<void> {
  charError('')
  await Promise.all(SLOTS.map((s) => orca.storage.delete(keyOf(s)).catch(() => {})))
  await loadCustom()
}

const SIZE = PICTURE_PX
/** 올린 그림을 128px 정사각형 PNG(크면 JPEG) data URL 로 줄인다. SVG 도 여기서 그림으로 바뀐다 */
function shrink(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(file.type) || file.size > 20 * 1024 * 1024) return reject(new Error('type'))
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('read'))
    reader.onload = () => {
      const pic = new Image()
      pic.onerror = () => reject(new Error('decode'))
      pic.onload = () => {
        try {
        const w = pic.naturalWidth || SIZE
        const h = pic.naturalHeight || SIZE
        const { sx, sy, size } = coverCrop(w, h)
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = SIZE
        const ctx = canvas.getContext('2d')
        if (!ctx) return reject(new Error('canvas'))
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(pic, sx, sy, size, size, 0, 0, SIZE, SIZE)
        let url = canvas.toDataURL('image/png')
        if (url.length > MAX_IMAGE_CHARS) url = canvas.toDataURL('image/jpeg', 0.85)
        if (url.length > MAX_IMAGE_CHARS) return reject(new Error('size'))
        resolve(url)
        } catch (e) {
          reject(e) // 오염된 canvas(SecurityError) 등
        }
      }
      pic.src = reader.result as string
    }
    reader.readAsDataURL(file)
  })
}

async function putPicture(slot: Slot, file: File | undefined): Promise<void> {
  if (!file) return
  let url: string
  try {
    url = await shrink(file)
  } catch {
    charError(m.charError)
    return
  }
  await saveSlot(slot, url)
}

let pickSlot: Slot = 'all'
const fileInput = $('file') as HTMLInputElement
fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0]
  fileInput.value = ''
  void putPicture(pickSlot, f)
})
const slotOf = (el: EventTarget | null) => (el as HTMLElement | null)?.closest?.<HTMLElement>('[data-slot]') ?? null
$('set').addEventListener('dragover', (ev) => {
  const s = slotOf(ev.target)
  if (!s) return
  ev.preventDefault()
  s.classList.add('drag')
})
$('set').addEventListener('dragleave', (ev) => {
  const s = slotOf(ev.target)
  if (s && !s.contains(ev.relatedTarget as Node | null)) s.classList.remove('drag')
})
// 칸 밖에 놓은 파일로 패널이 그 파일을 열어 버리지 않게
const isFileDrag = (ev: DragEvent) => !!ev.dataTransfer?.types?.includes('Files')
document.addEventListener('dragover', (ev) => { if (isFileDrag(ev)) ev.preventDefault() })
document.addEventListener('drop', (ev) => { if (isFileDrag(ev)) ev.preventDefault() })
$('set').addEventListener('drop', (ev) => {
  const s = slotOf(ev.target)
  if (!s) return
  ev.preventDefault()
  s.classList.remove('drag')
  void putPicture(s.dataset.slot as Slot, ev.dataTransfer?.files?.[0])
})

/** ⚙ 와 설정 화면의 누름. 처리했으면 true */
function charClick(t: HTMLElement): boolean {
  if (t.closest('#setBtn')) {
    if (setOpen) closeChar(false)
    else openChar()
    return true
  }
  const keep = t.closest<HTMLElement>('[data-keep]')
  if (keep) {
    if (!prefs) return true
    const delta = keep.dataset.keep === '-1' ? -1 : 1
    void savePref('keepDays', stepKeep(prefs.keepDays, delta))
    // 다시 그린 뒤 누른 쪽 버튼에 포커스, 0 에 닿아 못 누르면 반대쪽 버튼
    const same = document.querySelector<HTMLButtonElement>(`[data-keep="${delta}"]`)
    const other = document.querySelector<HTMLButtonElement>(`[data-keep="${-delta}"]`)
    ;(same && !same.disabled ? same : other)?.focus()
    return true
  }
  const toggle = t.closest<HTMLElement>('[data-toggle]')
  if (toggle) {
    const key = toggle.dataset.toggle
    if (!prefs || (key !== 'notifyWaiting' && key !== 'notifyDone' && key !== 'notifyKimiDone')) return true
    void savePref(key, !prefs[key])
    document.querySelector<HTMLElement>(`[data-toggle="${key}"]`)?.focus()
    return true
  }
  const up = t.closest<HTMLElement>('[data-up]')
  const down = t.closest<HTMLElement>('[data-down]')
  if (up || down) {
    const kind = (up ?? down)?.dataset[up ? 'up' : 'down'] as Kind
    void saveOrder(moveKind(order, kind, up ? -1 : 1))
    // 옮긴 줄의 같은 버튼에 포커스, 끝에 닿아 못 누르면 반대 버튼
    const same = document.querySelector<HTMLButtonElement>(`[data-${up ? 'up' : 'down'}="${kind}"]`)
    const other = document.querySelector<HTMLButtonElement>(`[data-${up ? 'down' : 'up'}="${kind}"]`)
    ;(same && !same.disabled ? same : other)?.focus()
    return true
  }
  if (t.id === 'resetOrder') {
    void saveOrder([...DEFAULT_ORDER])
    document.querySelector<HTMLElement>('#set [data-up]:not([disabled]), #set [data-down]')?.focus()
    return true
  }
  const sized = t.closest<HTMLElement>('[data-size]')
  if (sized) {
    void saveSize(parseSize(sized.dataset.size))
    return true
  }
  if (t.id === 'setClose') {
    closeChar(true)
    return true
  }
  if (t.id === 'resetDam') {
    void resetDam().then(() => document.querySelector<HTMLElement>('#set [data-pick]')?.focus())
    return true
  }
  const pick = t.closest<HTMLElement>('[data-pick]')
  if (pick) {
    pickSlot = pick.dataset.pick as Slot
    fileInput.click()
    return true
  }
  const clear = t.closest<HTMLElement>('[data-clear]')
  if (clear) {
    const slot = clear.dataset.clear as Slot
    void saveSlot(slot, null).then(() => document.querySelector<HTMLElement>(`[data-pick="${slot}"]`)?.focus())
    return true
  }
  return false
}
document.addEventListener('keydown', (ev) => {
  // 설정 화면이 열려 있으면 포커스가 어디 있든 Escape 로 닫는다
  if (ev.key === 'Escape' && setOpen) {
    ev.preventDefault()
    closeChar(true)
  }
})

document.addEventListener('click', (ev) => {
  const t = ev.target as HTMLElement
  if (charClick(t)) return
  const tab = t.closest<HTMLElement>('[data-filter]')
  if (tab) {
    const id = tab.dataset.filter as Category
    filter = filter === id && id !== 'all' ? 'all' : id
    try { localStorage.setItem(FILTER_KEY, filter) } catch {}
    render()
    return
  }
  const ok = t.closest<HTMLElement>('[data-dismiss]')
  if (ok) {
    ev.stopPropagation()
    const key = ok.dataset.dismiss as string
    optimistic(key, 'seen')
    void orca.plugin.request('session.dismiss', { key })
    return
  }
  const rm = t.closest<HTMLElement>('[data-hide]')
  if (rm) {
    ev.stopPropagation()
    const key = rm.dataset.hide as string
    optimistic(key, 'hide')
    void orca.plugin.request('session.hide', { key })
    return
  }
  const chip = t.closest<HTMLElement>('[data-open]')
  if (chip) void openSession(chip.dataset.open as string)
  if (t.closest('#reportBtn')) void report()
  if (t.id === 'refresh') void load('sessions.refresh')
  if (t.id === 'dismissAll') void orca.plugin.request('sessions.dismissDone')
})
document.addEventListener('keydown', (ev) => {
  const t = ev.target as HTMLElement
  if (t.closest?.('[data-dismiss], [data-hide]')) return // ✓·× 버튼은 버튼 자체의 click 으로 처리
  const chip = t.closest?.<HTMLElement>('[data-open]')
  if (chip && (ev.key === 'Enter' || ev.key === ' ')) {
    ev.preventDefault()
    if (!ev.repeat) void openSession(chip.dataset.open as string)
  }
})

orca.plugin.on('sessions.changed', apply)
// 살아 있다고 워커에 알린다. Orca 가 패널을 '응답 없음'으로 멈추면 이 신호가 끊기고,
// 워커는 상태 표시줄을 눌렀을 때 사이드바를 닫았다 열어 패널을 다시 띄운다
const mountedAt = Date.now()
const panelId = `${mountedAt}-${Math.random().toString(36).slice(2)}`
// 화면에 보이는지도 알린다: 안 보이면 워커가 앞 탭 빠른 확인(orca 명령)을 쉰다
const alive = () => void orca.plugin.request('panel.alive', { id: panelId, mountedAt, visible: document.visibilityState === 'visible' }).catch(() => {})
alive()
setInterval(alive, ALIVE_MS)
void orca.plugin.request('panel.locale', { locale: orca.locale }).catch(() => {})
void load('sessions.get')
void loadCustom()
// 다른 패널·창에서 바꾼 캐릭터도 따라간다
void loadOrder()
void loadSize()
// 보관·알림: Orca 설정 화면에서 바꾼 값도 열린 패널이 따라간다
void loadPrefs()
try {
  settingsApi()?.onDidChange?.(() => void loadPrefs())
} catch {} // 여기서 막히면 아래의 저장소 따라가기·30초 다시 그리기까지 안 돈다
orca.storage.onDidChange(({ key }) => {
  if (isCharacterKey(key)) void loadCustom()
  if (key === ORDER_KEY) void loadOrder()
  if (key === SIZE_KEY) void loadSize()
})
// "몇 분 전" 글자만 30초마다 다시 그린다
setInterval(() => { if (loaded) render() }, 30_000)
