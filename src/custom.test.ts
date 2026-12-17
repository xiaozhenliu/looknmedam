// 내 캐릭터 (순수 함수)
// @ts-expect-error 플러그인 타입에는 Node 가 없지만 orca plugin test 는 Node 에서 돈다
import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import { DAM } from './characters'
import { chipHtml } from './chips'
import { artOf, coverCrop, orderSectionHtml, settingsHtml, isCharacterKey, isImageDataUrl, keyOf, MAX_IMAGE_CHARS, parseCustom, parseSize, SIZE_KEY, SIZE_PX, sizeSectionHtml, sizeVars, charSectionHtml, PICTURE_PX, parsePrefs, PREF_KEYS, prefsSectionHtml, stepKeep } from './custom'
import { t } from './i18n'
import { DEFAULT_ORDER, isDefaultOrder, moveKind, parseOrder, sortRows, type Row } from './sessions'
import { tabsHtml } from './chips'

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const JPG = 'data:image/jpeg;base64,/9j/4AAQ'
const row = (state: Row['state']): Row => ({ key: 'k', terminalId: 'k', workspaceId: 'w', workspaceName: 'w', title: 't', agent: 'claude', state, since: 0, dismissed: false })

test('그림 값 검사: png·jpeg·webp·gif base64 data URL 만, 길이 한도 안에서', () => {
  assert.ok(isImageDataUrl(PNG))
  assert.ok(isImageDataUrl(JPG))
  assert.ok(!isImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='))
  assert.ok(!isImageDataUrl('javascript:alert(1)'))
  assert.ok(!isImageDataUrl('data:image/png;base64,AAA" onerror="x'))
  assert.ok(!isImageDataUrl('https://example.com/a.png'))
  assert.ok(!isImageDataUrl(42))
  assert.ok(!isImageDataUrl('data:image/png;base64,' + 'A'.repeat(MAX_IMAGE_CHARS)))
})

test('저장 값 읽기: 모르는 칸·잘못된 그림은 버리고, 남는 게 없으면 담이(null)', () => {
  assert.equal(parseCustom(null), null)
  assert.equal(parseCustom('x'), null)
  assert.equal(parseCustom([PNG]), null)
  assert.equal(parseCustom({ all: 'nope', extra: PNG }), null)
  assert.deepEqual(parseCustom({ all: PNG, done: 'bad', idle: JPG }), { all: PNG, idle: JPG })
})

test('캐릭터 고르기: 상태 그림 → 공통 그림 → 담이', () => {
  assert.equal(artOf(null), DAM)
  const onlyAll = artOf({ all: PNG })
  for (const s of ['waiting', 'stopped', 'done', 'working', 'idle'] as const) assert.ok(onlyAll[s].includes(`<img src="${PNG}"`))
  const mixed = artOf({ done: JPG })
  assert.ok(mixed.done.includes(JPG))
  assert.equal(mixed.waiting, DAM.waiting)
  // 멈춤 칸: 넣은 그림 → 공통 그림 → 담이의 멈춤 그림
  assert.ok(DAM.stopped && mixed.stopped === DAM.stopped)
  assert.ok(artOf({ stopped: JPG }).stopped.includes(JPG))
  const both = artOf({ all: PNG, done: JPG })
  assert.ok(both.done.includes(JPG) && both.working.includes(PNG))
})

test('칩: 내 그림이면 <img> 와 상태 표시(badge), 담이 그림이면 badge 없이 SVG (섞여 있어도 칩마다)', () => {
  const mine = chipHtml(row('done'), 0, artOf({ all: PNG }), 'ko')
  assert.match(mine, /class="art badge"><img src="data:image\/png/)
  const dam = chipHtml(row('done'), 0, DAM, 'ko')
  assert.match(dam, /class="art"><svg/)
  const mixed = artOf({ done: JPG })
  assert.match(chipHtml(row('done'), 0, mixed, 'ko'), /class="art badge"><img/)
  assert.match(chipHtml(row('blocked'), 0, mixed, 'ko'), /class="art"><svg/)
  // 멈춤 칩도 내 그림이면 상태 표시(badge)를 단다
  assert.match(chipHtml({ ...row('done'), stopped: true }, 0, artOf({ all: PNG }), 'ko'), /class="chip st-stopped"[^>]*><span class="art badge"><img src="data:image\/png/)
})

test('저장 키: 칸마다 따로', () => {
  assert.equal(keyOf('all'), 'character.all')
  assert.ok(isCharacterKey('character.idle') && isCharacterKey('character.stopped'))
  assert.ok(!isCharacterKey('character') && !isCharacterKey('dismissed'))
})

test('설정 화면: 여섯 칸(모든 상태 + 다섯 상태), 넣은 칸만 빼기 버튼, 그림이 있으면 담이로 되돌리기', () => {
  const empty = settingsHtml(null, DEFAULT_ORDER, 'normal', null, 'ko')
  assert.equal((empty.match(/data-pick=/g) ?? []).length, 6)
  assert.match(empty, /data-pick="stopped"/)
  assert.ok(!empty.includes('data-clear') && !empty.includes('resetDam'))
  assert.match(empty, /모든 상태/)
  const some = settingsHtml({ waiting: PNG }, DEFAULT_ORDER, 'normal', null, 'en')
  assert.equal((some.match(/data-clear=/g) ?? []).length, 1)
  assert.match(some, /data-clear="waiting"/)
  assert.match(some, /id="resetDam"/)
  assert.match(some, /Back to Dam/)
})

test('캐릭터 크기: 저장 값 검사(모르는 값은 보통), 크기별 CSS 변수', () => {
  assert.equal(SIZE_KEY, 'size')
  for (const ok of ['normal', 'large', 'xlarge'] as const) assert.equal(parseSize(ok), ok)
  for (const bad of [null, undefined, 'huge', 36, {}, ['large']]) assert.equal(parseSize(bad), 'normal')
  assert.deepEqual(SIZE_PX, { normal: 28, large: 36, xlarge: 48 })
  // 보통은 지금까지의 크기 그대로 (그림 28px, 상태 표시 12px·글자 8px)
  assert.deepEqual(sizeVars('normal'), { '--art': '28px', '--badge': '12px', '--badge-font': '8px' })
  // 내 그림의 상태 표시도 같은 비율로 커진다
  assert.deepEqual(sizeVars('large'), { '--art': '36px', '--badge': '15px', '--badge-font': '10px' })
  assert.deepEqual(sizeVars('xlarge'), { '--art': '48px', '--badge': '21px', '--badge-font': '14px' })
})

test('설정 화면 크기 부분: 세 단계 중 지금 크기만 눌린 상태로, 내 캐릭터와 순서 사이에', () => {
  const ko = sizeSectionHtml('large', 'ko')
  assert.match(ko, /<h4 id="sizeT">캐릭터 크기<\/h4>/)
  assert.equal(ko.split('aria-labelledby="sizeT"').length - 1, 1) // 이름표는 section 에 한 번만
  assert.match(ko, /data-size="normal" aria-pressed="false">보통</)
  assert.match(ko, /data-size="large" aria-pressed="true">크게</)
  assert.match(ko, /data-size="xlarge" aria-pressed="false">아주 크게</)
  assert.match(sizeSectionHtml('normal', 'en'), /data-size="normal" aria-pressed="true">Normal<.*data-size="xlarge" aria-pressed="false">Extra large</)
  assert.match(sizeSectionHtml('xlarge', 'zh'), /角色大小.*data-size="xlarge" aria-pressed="true">特大</)
  assert.match(sizeSectionHtml('normal', 'ja'), /キャラクターの大きさ.*>標準<.*>大<.*>特大</)
  const all = settingsHtml(null, DEFAULT_ORDER, 'xlarge', null, 'ko')
  assert.ok(all.indexOf('id="charT"') < all.indexOf('id="sizeT"') && all.indexOf('id="sizeT"') < all.indexOf('id="orderT"'))
  assert.match(all, /data-size="xlarge" aria-pressed="true"/)
})

test('가운데 정사각형 자르기', () => {
  assert.deepEqual(coverCrop(200, 100), { sx: 50, sy: 0, size: 100 })
  assert.deepEqual(coverCrop(100, 300), { sx: 0, sy: 100, size: 100 })
  assert.deepEqual(coverCrop(64, 64), { sx: 0, sy: 0, size: 64 })
})

test('순서: 저장 값 검사, 옮기기, 끝에서는 그대로', () => {
  assert.deepEqual(parseOrder(null), [...DEFAULT_ORDER])
  assert.deepEqual(parseOrder(['done', 'waiting']), [...DEFAULT_ORDER])
  assert.deepEqual(parseOrder(['done', 'done', 'working', 'idle']), [...DEFAULT_ORDER])
  assert.deepEqual(parseOrder(['idle', 'working', 'stopped', 'done', 'waiting']), ['idle', 'working', 'stopped', 'done', 'waiting'])
  assert.deepEqual(moveKind(DEFAULT_ORDER, 'done', -1), ['waiting', 'done', 'stopped', 'working', 'idle'])
  assert.deepEqual(moveKind(DEFAULT_ORDER, 'waiting', -1), [...DEFAULT_ORDER])
  assert.deepEqual(moveKind(DEFAULT_ORDER, 'idle', 1), [...DEFAULT_ORDER])
  assert.ok(isDefaultOrder(DEFAULT_ORDER) && !isDefaultOrder(['done', 'waiting', 'stopped', 'working', 'idle']))
})

test('순서: 탭과 전체 목록이 정한 순서를 따른다', () => {
  const order = parseOrder(['working', 'waiting', 'idle', 'done'])
  const rows = [row('done'), row('blocked'), row('working')].map((r, i) => ({ ...r, key: 'k' + i }))
  assert.deepEqual(sortRows(rows, order).map((r) => r.state), ['working', 'blocked', 'done'])
  assert.deepEqual(sortRows(rows).map((r) => r.state), ['blocked', 'done', 'working'])
  const c = { all: 3, waiting: 1, stopped: 0, done: 1, working: 1, idle: 0 }
  const tabs = [...tabsHtml(c, 'all', 'ko', order).matchAll(/data-filter="(\w+)"/g)].map((x) => x[1])
  assert.deepEqual(tabs, ['all', 'working', 'waiting', 'stopped', 'idle', 'done']) // 예전에 저장한 네 분류 순서에는 멈춤을 승인 뒤에 끼운다
})

test('설정 화면 순서 부분: 맨 위 ↑·맨 아래 ↓ 는 못 누르고, 기본이 아니면 되돌리기', () => {
  const html = orderSectionHtml(DEFAULT_ORDER, 'ko')
  assert.match(html, /data-up="waiting" aria-label="승인 위로" disabled/)
  assert.match(html, /data-down="idle" aria-label="확인함 아래로" disabled/)
  assert.ok(!html.includes('resetOrder'))
  assert.match(html, /<li class="t-stopped"><i><\/i><span>멈춤<\/span>/)
  assert.match(orderSectionHtml(['done', 'waiting', 'stopped', 'working', 'idle'], 'en'), /id="resetOrder">Default order/)
  const all = settingsHtml(null, DEFAULT_ORDER, 'normal', null, 'ja')
  assert.match(all, /id="setT">設定/)
  assert.match(all, /id="charT"/)
  assert.match(all, /id="orderT">順番/)
})

test('내 캐릭터 안내: 네 언어 모두 어떤 그림이 좋은지(정사각형, 저장 크기와 같은 128×128px 이상) 알려 준다', () => {
  assert.equal(PICTURE_PX, 128)
  for (const lang of ['en', 'ko', 'zh', 'ja'] as const) {
    const html = charSectionHtml(null, lang)
    assert.ok(html.includes(PICTURE_PX + '×' + PICTURE_PX), lang)
    assert.equal(html.split('<p>').length - 1, 2, lang) // 설명 한 줄 + 그림 크기 안내 한 줄
  }
})


test('순서: 예전에 저장한 네 분류 순서는 그대로 두고, 멈춤을 승인 바로 뒤에 끼운다', () => {
  assert.deepEqual([...DEFAULT_ORDER], ['waiting', 'stopped', 'done', 'working', 'idle'])
  assert.deepEqual(parseOrder(['idle', 'working', 'done', 'waiting']), ['idle', 'working', 'done', 'waiting', 'stopped'])
  assert.deepEqual(parseOrder(['working', 'waiting', 'idle', 'done']), ['working', 'waiting', 'stopped', 'idle', 'done'])
  // 다섯 분류로 저장한 순서는 그대로
  assert.deepEqual(parseOrder(['stopped', 'idle', 'working', 'done', 'waiting']), ['stopped', 'idle', 'working', 'done', 'waiting'])
  // 겹치거나 모르는 분류가 있거나, 예전 네 분류가 아닌 네 개면 기본 순서
  assert.deepEqual(parseOrder(['waiting', 'waiting', 'done', 'working', 'idle']), [...DEFAULT_ORDER])
  assert.deepEqual(parseOrder(['waiting', 'stopped', 'done', 'working', 'x']), [...DEFAULT_ORDER])
  assert.deepEqual(parseOrder(['stopped', 'done', 'working', 'idle']), [...DEFAULT_ORDER])
})

const PREFS = { keepDays: 7, notifyWaiting: true, notifyDone: false, notifyKimiDone: true }
/** 그 속성을 가진 여는 태그 하나 */
const tag = (html: string, attr: string) => html.match(new RegExp(`<[^>]*${attr}[^>]*>`))?.[0] ?? ''

test('설정 값 읽기: 워커와 같은 규칙 (보관은 0 이상 정수, 승인 알림은 끈 때만 꺼짐, 완료 알림은 켠 때만 켜짐)', () => {
  assert.deepEqual(parsePrefs(null), PREFS)
  assert.deepEqual(parsePrefs({}), PREFS)
  assert.deepEqual(parsePrefs({ keepDays: 3.9, notifyWaiting: false, notifyDone: true }), { keepDays: 3, notifyWaiting: false, notifyDone: true, notifyKimiDone: true })
  assert.equal(parsePrefs({ notifyKimiDone: false }).notifyKimiDone, false)
  assert.equal(parsePrefs({ keepDays: -5 }).keepDays, 0)
  assert.equal(parsePrefs({ keepDays: '9' }).keepDays, 7)
  assert.equal(parsePrefs({ keepDays: Number.NaN }).keepDays, 7)
  assert.equal(parsePrefs({ notifyWaiting: 'no' }).notifyWaiting, true)
  assert.equal(parsePrefs({ notifyDone: 1 }).notifyDone, false)
})

test('보관 기간 한 칸 옮기기: 0 아래로 내려가지 않는다', () => {
  assert.equal(stepKeep(7, 1), 8)
  assert.equal(stepKeep(7, -1), 6)
  assert.equal(stepKeep(0, -1), 0)
})

test('보관·알림 부분: 지금 값, 0일이면 줄이기를 못 누르고, 알림은 switch 로 켜짐·꺼짐을 알린다', () => {
  const html = prefsSectionHtml(PREFS, 'ko')
  assert.ok(html.includes('<output id="keepVal">7</output>'))
  assert.ok(!tag(html, 'data-keep="-1"').includes('disabled'))
  assert.ok(tag(html, 'data-keep="-1"').includes(`aria-label="${t('ko').keepLess}"`))
  assert.ok(tag(html, 'data-keep="1"').includes(`aria-label="${t('ko').keepMore}"`))
  assert.ok(tag(html, 'data-toggle="notifyWaiting"').includes('role="switch"'))
  assert.ok(tag(html, 'data-toggle="notifyWaiting"').includes('aria-checked="true"'))
  assert.ok(tag(html, 'data-toggle="notifyDone"').includes('aria-checked="false"'))
  assert.ok(tag(html, 'data-toggle="notifyKimiDone"').includes('aria-checked="true"'))
  const zero = prefsSectionHtml({ ...PREFS, keepDays: 0 }, 'ko')
  assert.ok(tag(zero, 'data-keep="-1"').includes('disabled'))
  assert.ok(!tag(zero, 'data-keep="1"').includes('disabled'))
  // 네 언어 모두 제목·줄 이름이 들어간다
  for (const lang of ['en', 'ko', 'zh', 'ja'] as const) {
    const m = t(lang)
    const h = prefsSectionHtml(PREFS, lang)
    for (const s of [m.keepTitle, m.keepLabel, m.keepHint, m.keepUnit(7), m.notifyTitle, m.notifyWaitingLabel, m.notifyWaitingHint, m.notifyDoneLabel, m.notifyDoneHint]) assert.ok(h.includes(s), `${lang}: ${s}`)
  }
  assert.equal(t('en').keepUnit(1), 'day')
  assert.equal(t('en').keepUnit(7), 'days')
  assert.ok(prefsSectionHtml({ ...PREFS, keepDays: 1 }, 'en').includes('<span id="keepUnit">day</span>'))
})

test('보관·알림 부분: 화면 낭독기가 −/+ 에서 지금 값을, 스위치에서 이름과 설명을 따로 읽는다', () => {
  const html = prefsSectionHtml(PREFS, 'ko')
  // −/+ 는 값과 단위를 설명으로 읽는다 (누를 때마다 다시 그려 포커스가 돌아오므로 바뀐 값이 들린다)
  for (const d of ['-1', '1']) assert.ok(tag(html, `data-keep="${d}"`).includes('aria-describedby="keepVal keepUnit"'), d)
  assert.ok(html.includes('<span id="keepUnit">일</span>'))
  // 숫자 묶음의 이름은 줄 제목
  assert.ok(tag(html, 'class="num"').includes('role="group"') && tag(html, 'class="num"').includes('aria-labelledby="keepL"'))
  assert.ok(html.includes(`<b id="keepL">${t('ko').keepLabel}</b>`))
  // 스위치 이름은 줄 제목만, 힌트는 설명
  for (const key of ['notifyWaiting', 'notifyDone', 'notifyKimiDone'] as const) {
    const sw = tag(html, `data-toggle="${key}"`)
    assert.ok(sw.includes(`aria-labelledby="${key}L"`) && sw.includes(`aria-describedby="${key}H"`), key)
    assert.ok(html.includes(`<b id="${key}L">${t('ko')[`${key}Label`]}</b>`) && html.includes(`<small id="${key}H">${t('ko')[`${key}Hint`]}</small>`), key)
  }
  // 연결한 id 는 한 번씩만 나온다
  for (const id of ['keepVal', 'keepUnit', 'keepL', 'notifyWaitingL', 'notifyWaitingH', 'notifyDoneL', 'notifyDoneH']) assert.equal(html.split(`id="${id}"`).length - 1, 1, id)
})

test('패널의 보관·알림은 Orca 설정에 선언한 키·기본값과 같다 (orca-plugin.json 의 contributes.settings)', () => {
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
  const declared: { key: string; default: unknown; type: string }[] = manifest.contributes.settings
  assert.deepEqual(declared.map((s) => s.key), [...PREF_KEYS])
  assert.deepEqual(parsePrefs({}), Object.fromEntries(declared.map((s) => [s.key, s.default])))
  // 패널은 보관 기간을 정수로 저장한다 (선언과 타입이 다르면 Orca 가 거절한다)
  assert.equal(declared.find((s) => s.key === 'keepDays')?.type, 'integer')
})

test('설정 화면: ← 가 제목 앞에 오고, 내 캐릭터 → 크기 → 순서 → 보관 → 알림 순서. 설정을 못 읽으면 보관·알림을 그리지 않는다', () => {
  const html = settingsHtml(null, DEFAULT_ORDER, 'normal', PREFS, 'ko')
  const at = (s: string) => html.indexOf(s)
  assert.ok(at('id="setClose"') >= 0 && at('id="setClose"') < at('id="setT"'))
  assert.ok(tag(html, 'id="setClose"').includes(`aria-label="${t('ko').back}"`))
  const order = ['id="charT"', 'id="sizeT"', 'id="orderT"', 'id="keepT"', 'id="notifyT"'].map(at)
  assert.ok(order.every((v, i) => v >= 0 && (i === 0 || order[i - 1] < v)), String(order))
  const none = settingsHtml(null, DEFAULT_ORDER, 'normal', null, 'ko')
  assert.ok(!none.includes('data-keep') && !none.includes('data-toggle') && !none.includes('id="keepT"'))
  assert.ok(none.includes('id="orderT"'))
})
