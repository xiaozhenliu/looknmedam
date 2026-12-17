// 의견·문제 보내기: 패널의 말풍선 버튼이 여는 GitHub 이슈 주소를 만든다 (순수 함수).
// 진단 정보에는 개수·버전만 넣는다. 워크스페이스 이름·경로·세션 제목·터미널 내용은 넣지 않는다.
import type { Lang } from './i18n'

/** orca-plugin.json 의 version 과 같아야 한다 (report.test.ts 가 확인) */
export const PLUGIN_VERSION = '0.16.1-local.3'
export const ISSUE_NEW_URL = 'https://github.com/meteorpark/looknmedam/issues/new'
/** 브라우저·GitHub 가 받는 주소 길이에 여유를 둔 한도 */
export const MAX_URL = 7000

/** 워커가 모아 패널에 주는 진단 정보 */
export type Diagnostics = {
  /** Orca host API 버전 (예: 1.10) */
  api: string
  workspaces: { total: number; read: number; idle: number }
  agents: { terminal: number; chat: number; noId: number }
  untitled: number
  /** 마지막 다시 읽기가 끝난 뒤 지난 초 (아직 없으면 null) */
  lastSyncSec: number | null
  failed: number
  settings: { keepDays: number; notifyWaiting: boolean; notifyDone: boolean }
  /** 최근 오류 (오래된 것부터, 최대 5줄) */
  errors: string[]
  /** orca 명령으로 탭 정보를 읽었는지: ok = 마지막 읽기 성공, none = 명령을 못 찾음·아직 안 읽음, error = 실행·해석 실패 */
  tabs: 'ok' | 'none' | 'error'
}

/** 패널에서 아는 것: OS 와 화면 언어 */
export type Env = { os: string; lang: Lang }

/** navigator.userAgent → OS 이름 */
export function osOf(ua: string): string {
  if (/Windows/i.test(ua)) return 'Windows'
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macOS'
  if (/Linux/i.test(ua)) return 'Linux'
  return 'unknown'
}

type Words = {
  title: string
  what: string
  whatHint: string
  expected: string
  expectedHint: string
  shot: string
  shotHint: string
  diag: string
  item: string
  value: string
  plugin: string
  os: string
  lang: string
  workspaces: (w: Diagnostics['workspaces']) => string
  agents: (a: Diagnostics['agents']) => string
  untitled: string
  labels: { workspaces: string; agents: string; sync: string; settings: string }
  lastSync: (sec: number | null, failed: number) => string
  settings: (s: Diagnostics['settings']) => string
  tabs: { label: string } & Record<Diagnostics['tabs'], string>
  errors: string
  noErrors: string
}
const onOff = (on: boolean, yes: string, no: string) => (on ? yes : no)

export const WORDS: Record<Lang, Words> = {
  en: {
    title: '[Feedback] ',
    what: 'What would you like to tell us?',
    whatHint: '(A problem or an idea, either is welcome. e.g. I run Claude in an Orca chat pane, but the panel shows nothing / I would like to group chips by project)',
    expected: 'What would you like to happen?',
    expectedHint: '(e.g. the chat session should show as done)',
    shot: 'Screenshot (if any)',
    shotHint: '(drag an image here)',
    diag: 'Diagnostics (added automatically; no names, paths, session titles or terminal text)',
    item: 'Item',
    value: 'Value',
    plugin: 'Plugin',
    os: 'OS',
    lang: 'Language',
    workspaces: (w) => `${w.total} total · ${w.read} read last time · ${w.idle} idle (all read every 2 min)`,
    agents: (a) => `${a.terminal} terminal · ${a.chat} chat · ${a.noId} without id`,
    untitled: 'Rows without a title',
    labels: { workspaces: 'Workspaces', agents: 'Agents', sync: 'Last sync', settings: 'Settings' },
    lastSync: (s, f) => `${s === null ? 'not yet' : `${s}s ago`} · ${f} workspace(s) failed`,
    settings: (s) => `keep ${s.keepDays} days · approval alert ${onOff(s.notifyWaiting, 'on', 'off')} · done alert ${onOff(s.notifyDone, 'on', 'off')}`,
    tabs: { label: 'Tab info (orca command)', ok: 'ok', none: 'not found', error: 'failed' },
    errors: 'Recent errors (up to 5 lines)',
    noErrors: '(none)'
  },
  ko: {
    title: '[의견] ',
    what: '어떤 이야기인가요?',
    whatHint: '(문제든 제안이든 좋아요. 예: Orca 채팅 창에서 Claude 를 돌리는데 패널에 아무것도 안 나와요 / 칩을 프로젝트별로 묶어 보고 싶어요)',
    expected: '어떻게 되면 좋을까요?',
    expectedHint: '(예: 채팅 세션이 완료로 보여야 해요)',
    shot: '스크린샷 (있으면)',
    shotHint: '(이미지를 여기로 끌어다 놓으세요)',
    diag: '진단 정보 (자동 첨부 · 이름·경로·세션 제목·터미널 내용은 넣지 않음)',
    item: '항목',
    value: '값',
    plugin: '플러그인',
    os: 'OS',
    lang: '언어',
    workspaces: (w) => `전체 ${w.total} · 이번에 읽음 ${w.read} · 쉬는 곳 ${w.idle} (2분마다 전체 읽기)`,
    agents: (a) => `터미널 ${a.terminal} · 채팅 ${a.chat} · id 없음 ${a.noId}`,
    untitled: '제목 없는 줄',
    labels: { workspaces: '워크스페이스', agents: '에이전트', sync: '마지막 다시 읽기', settings: '설정' },
    lastSync: (s, f) => `${s === null ? '아직 없음' : `${s}초 전`} · 실패한 워크스페이스 ${f}`,
    settings: (s) => `보관 ${s.keepDays}일 · 승인 알림 ${onOff(s.notifyWaiting, '켬', '끔')} · 완료 알림 ${onOff(s.notifyDone, '켬', '끔')}`,
    tabs: { label: '탭 정보 (orca 명령)', ok: '읽음', none: '못 찾음', error: '실패' },
    errors: '최근 오류 (최대 5줄)',
    noErrors: '(없음)'
  },
  zh: {
    title: '[反馈] ',
    what: '想告诉我们什么？',
    whatHint: '（问题或建议都欢迎。例：在 Orca 聊天窗口运行 Claude，但面板什么都不显示 / 希望能按项目把会话分组）',
    expected: '希望变成什么样？',
    expectedHint: '（例：聊天会话应显示为已完成）',
    shot: '截图（如有）',
    shotHint: '（把图片拖到这里）',
    diag: '诊断信息（自动附加；不含名称、路径、会话标题或终端内容）',
    item: '项目',
    value: '值',
    plugin: '插件',
    os: '操作系统',
    lang: '语言',
    workspaces: (w) => `共 ${w.total} · 本次读取 ${w.read} · 空闲 ${w.idle}（每 2 分钟全部读取）`,
    agents: (a) => `终端 ${a.terminal} · 聊天 ${a.chat} · 无 id ${a.noId}`,
    untitled: '无标题的行',
    labels: { workspaces: '工作区', agents: '智能体', sync: '上次同步', settings: '设置' },
    lastSync: (s, f) => `${s === null ? '尚未' : `${s} 秒前`} · 失败的工作区 ${f}`,
    settings: (s) => `保留 ${s.keepDays} 天 · 批准提醒${onOff(s.notifyWaiting, '开', '关')} · 完成提醒${onOff(s.notifyDone, '开', '关')}`,
    tabs: { label: '标签页信息（orca 命令）', ok: '正常', none: '未找到', error: '失败' },
    errors: '最近的错误（最多 5 行）',
    noErrors: '（无）'
  },
  ja: {
    title: '[フィードバック] ',
    what: 'どんな内容ですか？',
    whatHint: '（不具合でも提案でも歓迎です。例：Orca のチャットで Claude を動かしているのにパネルに何も出ない / チップをプロジェクトごとにまとめたい）',
    expected: 'どうなるとよいですか？',
    expectedHint: '（例：チャットのセッションが完了として表示されるべき）',
    shot: 'スクリーンショット（あれば）',
    shotHint: '（画像をここにドラッグ）',
    diag: '診断情報（自動添付・名前、パス、セッション名、ターミナルの内容は含みません）',
    item: '項目',
    value: '値',
    plugin: 'プラグイン',
    os: 'OS',
    lang: '言語',
    workspaces: (w) => `全 ${w.total} · 今回読んだ ${w.read} · 休止中 ${w.idle}（2 分ごとに全部読む）`,
    agents: (a) => `ターミナル ${a.terminal} · チャット ${a.chat} · id なし ${a.noId}`,
    untitled: 'タイトルのない行',
    labels: { workspaces: 'ワークスペース', agents: 'エージェント', sync: '前回の同期', settings: '設定' },
    lastSync: (s, f) => `${s === null ? 'まだ' : `${s} 秒前`} · 失敗したワークスペース ${f}`,
    settings: (s) => `保持 ${s.keepDays} 日 · 承認通知 ${onOff(s.notifyWaiting, 'オン', 'オフ')} · 完了通知 ${onOff(s.notifyDone, 'オン', 'オフ')}`,
    tabs: { label: 'タブ情報（orca コマンド）', ok: 'OK', none: '見つからない', error: '失敗' },
    errors: '最近のエラー（最大 5 行）',
    noErrors: '（なし）'
  }
}

/** 표 칸에 들어갈 값: 줄바꿈과 | 를 없앤다 */
const cell = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/\|/g, '/')

/** 이슈 본문 (GitHub 마크다운) */
export function issueBody(d: Diagnostics, env: Env, errors = d.errors): string {
  const w = WORDS[env.lang] ?? WORDS.en
  const rows: [string, string][] = [
    [w.plugin, `Looknme Dam ${PLUGIN_VERSION}`],
    ['Orca host API', d.api],
    [w.os, env.os],
    [w.lang, env.lang],
    [w.labels.workspaces, w.workspaces(d.workspaces)],
    [w.labels.agents, w.agents(d.agents)],
    [w.untitled, String(d.untitled)],
    [w.labels.sync, w.lastSync(d.lastSyncSec, d.failed)],
    [w.labels.settings, w.settings(d.settings)],
    [w.tabs.label, w.tabs[d.tabs] ?? String(d.tabs)]
  ]
  return [
    `### ${w.what}`, '', w.whatHint, '',
    `### ${w.expected}`, '', w.expectedHint, '',
    `### ${w.shot}`, '', w.shotHint, '',
    '<details open>',
    `<summary>${w.diag}</summary>`, '',
    `| ${w.item} | ${w.value} |`, '|---|---|',
    ...rows.map(([k, v]) => `| ${cell(k)} | ${cell(v)} |`), '',
    `${w.errors}`, '', '```', ...(errors.length ? errors : [w.noErrors]), '```', '',
    '</details>'
  ].join('\n')
}

/** 새 이슈 주소. 너무 길면 오래된 오류부터 빼고, 그래도 길면 오류 줄을 자른다 */
export function issueUrl(d: Diagnostics, env: Env): string {
  const w = WORDS[env.lang] ?? WORDS.en
  const make = (errors: string[]) =>
    `${ISSUE_NEW_URL}?${new URLSearchParams({ title: w.title, body: issueBody(d, env, errors) }).toString()}`
  let errors = d.errors.slice(-5)
  let url = make(errors)
  while (url.length > MAX_URL && errors.length) {
    errors = errors.slice(1)
    url = make(errors)
  }
  return url
}
