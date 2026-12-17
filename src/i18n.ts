// 화면 글자 (영어·한국어·중국어 간체·일본어). Orca 의 UI 언어(orca.locale)를 따른다.
// 모르는 언어는 영어로 보여 준다.
export type Lang = 'en' | 'ko' | 'zh' | 'ja'
export type Kind = 'waiting' | 'stopped' | 'done' | 'working' | 'idle'
export type Filter = 'all' | Kind

/** BCP-47 언어 태그 → 지원 언어 (ko-KR → ko, zh-Hans-CN → zh, 그 밖은 en) */
export function langOf(locale: unknown): Lang {
  const tag = typeof locale === 'string' ? locale.toLowerCase() : ''
  if (tag.startsWith('ko')) return 'ko'
  if (tag.startsWith('ja')) return 'ja'
  if (tag.startsWith('zh')) return 'zh'
  return 'en'
}

type Messages = {
  tab: Record<Filter, string>
  state: Record<Kind, string>
  justNow: string
  minutesAgo: (n: number) => string
  hoursAgo: (n: number) => string
  daysAgo: (n: number) => string
  chat: string
  agent: string
  agentChat: (agent: string) => string
  currentWorkspace: string
  viewing: string
  /** 보고 있는 워크스페이스인데 다른 터미널 탭 뒤에 있는 세션 */
  viewingOther: string
  openTerminal: string
  openWorkspace: string
  external: string
  kimiOpened: string
  kimiInput: string
  unknown: string
  markSeen: string
  remove: string
  emptyFilter: string
  emptyTitle: string
  emptyBody: string
  markAllSeen: string
  /** '완료 전체 읽음 처리' 버튼 설명: 몇 개를 어디로 옮기는지 */
  markAllSeenTip: (n: number) => string
  refresh: string
  /** 말풍선 버튼: GitHub 에 의견·문제 보내기 */
  feedback: string
  loading: string
  loadError: (msg: string) => string
  statusWaiting: (title: string, more: number) => string
  statusCounts: (parts: { waiting: number; stopped: number; done: number; working: number; background: number }) => string
  /** 답은 끝났는데 백그라운드 셸이 돌고 있어 에이전트가 '작업 중'으로 남은 세션 */
  background: (shells: number) => string
  statusSeenOnly: (n: number) => string
  statusNone: string
  tooltip: (c: Record<Filter, number>) => string
  notifyWaiting: string
  notifyDone: string
  kimiDoneBody: string
  kimiWaitingBody: string
  /** 실패·중단으로 끝난 세션 알림 (승인 알림 설정을 따른다) */
  notifyStopped: string
  movedTo: (title: string) => string
  moveFailed: (title: string) => string
  noneWaiting: string
  kimiLog: string
  kimiLogEmpty: string
  settings: string
  orderTitle: string
  orderHint: string
  moveUp: (what: string) => string
  moveDown: (what: string) => string
  resetOrder: string
  charTitle: string
  charHint: string
  charSizeHint: string
  charAll: string
  choose: string
  clear: string
  resetDam: string
  /** 설정 화면 머리줄의 ← 버튼: 목록 화면으로 돌아가기 */
  back: string
  charError: string
  charSaveError: string
  sizeTitle: string
  size: { normal: string; large: string; xlarge: string }
  /** 설정 화면 '보관' 부분 (Orca 설정의 keepDays 와 같은 값) */
  keepTitle: string
  keepLabel: string
  keepHint: string
  keepUnit: (n: number) => string
  keepLess: string
  keepMore: string
  /** 설정 화면 '알림' 부분 (Orca 설정의 notifyWaiting·notifyDone 과 같은 값) */
  notifyTitle: string
  notifyWaitingLabel: string
  notifyWaitingHint: string
  notifyDoneLabel: string
  notifyDoneHint: string
  notifyKimiDoneLabel: string
  notifyKimiDoneHint: string
}

const join = (parts: (string | false)[]) => parts.filter(Boolean).join(' · ')

export const MESSAGES: Record<Lang, Messages> = {
  en: {
    tab: { all: 'All', waiting: 'Approval', stopped: 'Stopped', done: 'Done', working: 'Working', idle: 'Seen' },
    state: { waiting: 'Needs approval', stopped: 'Stopped', done: 'Done', working: 'Working', idle: 'Seen' },
    justNow: 'just now',
    minutesAgo: (n) => `${n}m ago`,
    hoursAgo: (n) => `${n}h ago`,
    daysAgo: (n) => `${n}d ago`,
    chat: 'chat',
    agent: 'Agent',
    agentChat: (a) => `${a} chat`,
    currentWorkspace: 'Current workspace',
    viewing: "The workspace you're viewing",
    viewingOther: "Another tab in the workspace you're viewing",
    openTerminal: 'Click to go to this terminal',
    openWorkspace: 'Click to open this workspace',
    external: 'Open Kimi Work',
    kimiOpened: 'Opened Kimi Work. Select the session by its title.',
    kimiInput: 'Waiting for input',
    unknown: 'Unknown',
    markSeen: 'Mark as seen',
    remove: 'Remove from list',
    emptyFilter: 'No sessions here',
    emptyTitle: 'No agent sessions',
    emptyBody: 'Start an agent such as Claude Code in Orca and it shows up here.',
    markAllSeen: '✓ Mark all done as seen',
    markAllSeenTip: (n) => (n === 1 ? 'Move the done session to Seen' : `Move all ${n} done sessions to Seen`),
    refresh: '↻ Refresh',
    feedback: 'Send feedback or report a problem (GitHub)',
    loading: 'Loading…',
    loadError: (m) => `Could not read sessions: ${m}`,
    statusWaiting: (t, more) => `Approval: ${t}${more ? ` +${more}` : ''}`,
    statusCounts: (p) => join([p.waiting > 0 && `Approval ${p.waiting}`, p.stopped > 0 && `Stopped ${p.stopped}`, p.done > 0 && `Done ${p.done}`, p.working > 0 && `Working ${p.working}`, p.background > 0 && `Background ${p.background}`]),
    background: (n) => `Background shell${n > 1 ? `s ${n}` : ''}`,
    statusSeenOnly: (n) => `Seen ${n}`,
    statusNone: 'No sessions',
    tooltip: (c) => `Looknme Dam — ${c.all} sessions · approval ${c.waiting} · stopped ${c.stopped} · done ${c.done} · working ${c.working} · seen ${c.idle}`,
    notifyWaiting: 'Needs approval',
    notifyDone: 'Done',
    kimiDoneBody: 'View the finished session in Looknme Dam.',
    kimiWaitingBody: 'Open Looknme Dam → Approval and select the Kimi Work card. Choose the matching title in Kimi Work.',
    notifyStopped: 'Stopped',
    movedTo: (t) => `Went to: ${t}`,
    moveFailed: (t) => `Could not go to: ${t}`,
    noneWaiting: 'No session is waiting for approval',
    settings: 'Settings',
    kimiLog: 'Kimi Work status log',
    kimiLogEmpty: 'No status changes yet',
    orderTitle: 'Order',
    orderHint: 'Order of the tabs, and of the chips under All.',
    moveUp: (w) => `Move ${w} up`,
    moveDown: (w) => `Move ${w} down`,
    resetOrder: 'Default order',
    charTitle: 'My character',
    charHint: 'Use your own picture instead of Dam: one for every state, or a different one per state. Pictures stay on this computer.',
    charSizeHint: 'A square picture of 128×128 px or larger works best. It is cropped to a centered square and shown as a circle, so keep the face in the middle.',
    charAll: 'Every state',
    choose: 'Choose picture',
    clear: 'Remove',
    resetDam: 'Back to Dam',
    back: 'Back to the list',
    charError: 'Could not read that picture. Use PNG, JPG, GIF, WebP or SVG.',
    charSaveError: 'Could not save the picture. Try a smaller one.',
    sizeTitle: 'Character size',
    size: { normal: 'Normal', large: 'Large', xlarge: 'Extra large' },
    keepTitle: 'Retention',
    keepLabel: 'Keep finished sessions',
    keepHint: 'Done, stopped and seen sessions leave the list after this many days. 0 keeps them until the terminal closes.',
    keepUnit: (n) => (n === 1 ? 'day' : 'days'),
    keepLess: 'One day fewer',
    keepMore: 'One day more',
    notifyTitle: 'Notifications',
    notifyWaitingLabel: 'When approval is needed',
    notifyWaitingHint: 'Includes Kimi Work permission requests and Orca agent failures.',
    notifyDoneLabel: 'When an Orca agent is done',
    notifyDoneHint: 'Can be frequent with many sessions.',
    notifyKimiDoneLabel: 'When Kimi Work is done',
    notifyKimiDoneHint: 'Once when a running turn completes on this Mac.'
  },
  ko: {
    tab: { all: '전체', waiting: '승인', stopped: '멈춤', done: '완료', working: '작업', idle: '확인함' },
    state: { waiting: '승인 필요', stopped: '멈춤', done: '완료', working: '작업 중', idle: '확인함' },
    justNow: '방금',
    minutesAgo: (n) => `${n}분 전`,
    hoursAgo: (n) => `${n}시간 전`,
    daysAgo: (n) => `${n}일 전`,
    chat: '채팅',
    agent: '에이전트',
    agentChat: (a) => `${a} 채팅`,
    currentWorkspace: '현재 워크스페이스',
    viewing: '지금 보고 있는 워크스페이스',
    viewingOther: '보고 있는 워크스페이스의 다른 탭',
    openTerminal: '누르면 이 터미널로 이동',
    openWorkspace: '누르면 이 워크스페이스를 엶',
    external: 'Kimi Work 열기',
    kimiOpened: 'Kimi Work를 열었어요. 제목이 일치하는 세션을 선택하세요.',
    kimiInput: '입력 대기',
    unknown: '상태 모름',
    markSeen: '읽음 처리 (확인함으로 옮기기)',
    remove: '목록에서 빼기',
    emptyFilter: '해당 세션 없음',
    emptyTitle: '열린 에이전트 세션 없음',
    emptyBody: 'Orca 에서 Claude Code 같은 에이전트를 실행하면 여기에 보여요.',
    markAllSeen: '✓ 완료 전체 읽음 처리',
    markAllSeenTip: (n) => `완료 ${n}개를 모두 확인함으로 옮겨요`,
    refresh: '↻ 새로 고침',
    feedback: '의견·문제 보내기 (GitHub)',
    loading: '불러오는 중…',
    loadError: (m) => `세션을 읽지 못했어요: ${m}`,
    statusWaiting: (t, more) => `승인 대기: ${t}${more ? ` 외 ${more}` : ''}`,
    statusCounts: (p) => join([p.waiting > 0 && `승인 ${p.waiting}`, p.stopped > 0 && `멈춤 ${p.stopped}`, p.done > 0 && `완료 ${p.done}`, p.working > 0 && `작업 ${p.working}`, p.background > 0 && `백그라운드 ${p.background}`]),
    background: (n) => `백그라운드 셸 ${n}개`,
    statusSeenOnly: (n) => `확인함 ${n}`,
    statusNone: '세션 없음',
    tooltip: (c) => `룩앤미담 — 세션 ${c.all} · 승인 ${c.waiting} · 멈춤 ${c.stopped} · 완료 ${c.done} · 작업 ${c.working} · 확인함 ${c.idle}`,
    notifyWaiting: '승인 필요',
    notifyDone: '완료',
    kimiDoneBody: '완료된 세션을 Looknme Dam에서 확인하세요.',
    kimiWaitingBody: 'Looknme Dam → 승인에서 Kimi Work 카드를 누른 뒤 같은 제목의 세션을 선택하세요.',
    notifyStopped: '멈춤',
    movedTo: (t) => `승인 대기로 이동: ${t}`,
    moveFailed: (t) => `이동하지 못했어요: ${t}`,
    noneWaiting: '승인을 기다리는 세션이 없어요',
    settings: '설정',
    kimiLog: 'Kimi Work 상태 기록',
    kimiLogEmpty: '아직 상태 변경이 없습니다',
    orderTitle: '순서',
    orderHint: '위쪽 탭과 전체 목록에 보이는 순서예요.',
    moveUp: (w) => `${w} 위로`,
    moveDown: (w) => `${w} 아래로`,
    resetOrder: '기본 순서로',
    charTitle: '내 캐릭터',
    charHint: '담이 대신 내 그림을 써요. 한 장으로 모든 상태에 쓰거나, 상태마다 따로 넣을 수 있어요. 그림은 이 컴퓨터에만 저장돼요.',
    charSizeHint: '정사각형 그림, 128×128px 이상을 권해요. 가운데를 정사각형으로 잘라 동그랗게 보여 주니 얼굴이 가운데 오게 해 주세요.',
    charAll: '모든 상태',
    choose: '그림 고르기',
    clear: '빼기',
    resetDam: '담이로 되돌리기',
    back: '목록으로',
    charError: '그림을 읽지 못했어요. PNG·JPG·GIF·WebP·SVG 를 써 주세요.',
    charSaveError: '그림을 저장하지 못했어요. 더 작은 그림으로 해 보세요.',
    sizeTitle: '캐릭터 크기',
    size: { normal: '보통', large: '크게', xlarge: '아주 크게' },
    keepTitle: '보관',
    keepLabel: '끝난 세션 보관',
    keepHint: '완료·멈춤·확인함은 이 기간이 지나면 목록에서 빠져요. 0이면 터미널을 닫을 때까지 둬요.',
    keepUnit: () => '일',
    keepLess: '하루 줄이기',
    keepMore: '하루 늘리기',
    notifyTitle: '알림',
    notifyWaitingLabel: '승인이 필요할 때',
    notifyWaitingHint: 'Kimi Work 권한 요청과 Orca 에이전트 실패도 알려요.',
    notifyDoneLabel: 'Orca 에이전트가 완료했을 때',
    notifyDoneHint: '세션이 많으면 자주 올 수 있어요.',
    notifyKimiDoneLabel: 'Kimi Work가 완료했을 때',
    notifyKimiDoneHint: '이 Mac에서 실행 중인 작업이 완료되면 한 번 알려요.'
  },
  zh: {
    tab: { all: '全部', waiting: '待批准', stopped: '已停止', done: '已完成', working: '进行中', idle: '已查看' },
    state: { waiting: '需要批准', stopped: '已停止', done: '已完成', working: '进行中', idle: '已查看' },
    justNow: '刚刚',
    minutesAgo: (n) => `${n} 分钟前`,
    hoursAgo: (n) => `${n} 小时前`,
    daysAgo: (n) => `${n} 天前`,
    chat: '聊天',
    agent: '智能体',
    agentChat: (a) => `${a} 聊天`,
    currentWorkspace: '当前工作区',
    viewing: '正在查看的工作区',
    viewingOther: '正在查看的工作区中的其他标签页',
    openTerminal: '点击跳转到此终端',
    openWorkspace: '点击打开此工作区',
    external: '打开 Kimi Work',
    kimiOpened: '已打开 Kimi Work，请按标题选择会话。',
    kimiInput: '等待输入',
    unknown: '状态未知',
    markSeen: '标记为已查看',
    remove: '从列表中移除',
    emptyFilter: '没有相关会话',
    emptyTitle: '没有打开的智能体会话',
    emptyBody: '在 Orca 中运行 Claude Code 等智能体后，它们会显示在这里。',
    markAllSeen: '✓ 将已完成全部标为已查看',
    markAllSeenTip: (n) => `将 ${n} 个已完成会话全部移到“已查看”`,
    refresh: '↻ 刷新',
    feedback: '发送意见或反馈问题 (GitHub)',
    loading: '加载中…',
    loadError: (m) => `无法读取会话：${m}`,
    statusWaiting: (t, more) => `待批准：${t}${more ? ` 等 ${more + 1} 个` : ''}`,
    statusCounts: (p) => join([p.waiting > 0 && `待批准 ${p.waiting}`, p.stopped > 0 && `已停止 ${p.stopped}`, p.done > 0 && `已完成 ${p.done}`, p.working > 0 && `进行中 ${p.working}`, p.background > 0 && `后台 ${p.background}`]),
    background: (n) => `后台 shell ${n} 个`,
    statusSeenOnly: (n) => `已查看 ${n}`,
    statusNone: '没有会话',
    tooltip: (c) => `Looknme Dam — 会话 ${c.all} · 待批准 ${c.waiting} · 已停止 ${c.stopped} · 已完成 ${c.done} · 进行中 ${c.working} · 已查看 ${c.idle}`,
    notifyWaiting: '需要批准',
    notifyDone: '已完成',
    kimiDoneBody: '请在 Looknme Dam 侧栏查看已完成的会话。',
    kimiWaitingBody: '在 Looknme Dam 侧栏的「待批准」中点击 Kimi Work 卡片，再按标题选择会话。',
    notifyStopped: '已停止',
    movedTo: (t) => `已跳转：${t}`,
    moveFailed: (t) => `无法跳转：${t}`,
    noneWaiting: '没有等待批准的会话',
    settings: '设置',
    kimiLog: 'Kimi Work 状态日志',
    kimiLogEmpty: '暂无状态变化',
    orderTitle: '顺序',
    orderHint: '顶部标签和“全部”列表中的显示顺序。',
    moveUp: (w) => `${w} 上移`,
    moveDown: (w) => `${w} 下移`,
    resetOrder: '恢复默认顺序',
    charTitle: '我的角色',
    charHint: '用你自己的图片代替 Dam：一张图用于所有状态，或每个状态各放一张。图片只保存在这台电脑上。',
    charSizeHint: '建议使用 128×128px 以上的正方形图片。图片会从中间裁成正方形并显示为圆形，请把脸放在中间。',
    charAll: '所有状态',
    choose: '选择图片',
    clear: '移除',
    resetDam: '恢复为 Dam',
    back: '返回列表',
    charError: '无法读取这张图片。请使用 PNG、JPG、GIF、WebP 或 SVG。',
    charSaveError: '无法保存图片，请换一张小一些的。',
    sizeTitle: '角色大小',
    size: { normal: '标准', large: '大', xlarge: '特大' },
    keepTitle: '保留',
    keepLabel: '保留已结束的会话',
    keepHint: '已完成、已停止和已查看的会话超过这个天数后会从列表中移除。设为 0 则保留到终端关闭。',
    keepUnit: () => '天',
    keepLess: '减少一天',
    keepMore: '增加一天',
    notifyTitle: '通知',
    notifyWaitingLabel: '需要批准时',
    notifyWaitingHint: '包括 Kimi Work 权限请求和 Orca 智能体失败提醒。',
    notifyDoneLabel: 'Orca 智能体完成时',
    notifyDoneHint: '会话多时可能会很频繁。',
    notifyKimiDoneLabel: 'Kimi Work 完成时',
    notifyKimiDoneHint: '这台 Mac 上正在运行的每轮任务完成后提醒一次。'
  },
  ja: {
    tab: { all: 'すべて', waiting: '承認', stopped: '停止', done: '完了', working: '作業中', idle: '確認済み' },
    state: { waiting: '承認が必要', stopped: '停止', done: '完了', working: '作業中', idle: '確認済み' },
    justNow: 'たった今',
    minutesAgo: (n) => `${n}分前`,
    hoursAgo: (n) => `${n}時間前`,
    daysAgo: (n) => `${n}日前`,
    chat: 'チャット',
    agent: 'エージェント',
    agentChat: (a) => `${a} チャット`,
    currentWorkspace: '現在のワークスペース',
    viewing: 'いま表示しているワークスペース',
    viewingOther: '表示中のワークスペースの別のタブ',
    openTerminal: 'クリックでこのターミナルへ移動',
    openWorkspace: 'クリックでこのワークスペースを開く',
    external: 'Kimi Work を開く',
    kimiOpened: 'Kimi Work を開きました。タイトルを確認してセッションを選んでください。',
    kimiInput: '入力待ち',
    unknown: '状態不明',
    markSeen: '確認済みにする',
    remove: 'リストから外す',
    emptyFilter: '該当するセッションはありません',
    emptyTitle: 'エージェントのセッションはありません',
    emptyBody: 'Orca で Claude Code などのエージェントを起動するとここに表示されます。',
    markAllSeen: '✓ 完了をすべて確認済みにする',
    markAllSeenTip: (n) => `完了 ${n}件をすべて「確認済み」へ移します`,
    refresh: '↻ 更新',
    feedback: '意見・問題を送る (GitHub)',
    loading: '読み込み中…',
    loadError: (m) => `セッションを読み込めません: ${m}`,
    statusWaiting: (t, more) => `承認待ち: ${t}${more ? ` ほか${more}件` : ''}`,
    statusCounts: (p) => join([p.waiting > 0 && `承認待ち ${p.waiting}`, p.stopped > 0 && `停止 ${p.stopped}`, p.done > 0 && `完了 ${p.done}`, p.working > 0 && `作業中 ${p.working}`, p.background > 0 && `バックグラウンド ${p.background}`]),
    background: (n) => `バックグラウンド シェル ${n}件`,
    statusSeenOnly: (n) => `確認済み ${n}`,
    statusNone: 'セッションなし',
    tooltip: (c) => `Looknme Dam — セッション ${c.all} · 承認 ${c.waiting} · 停止 ${c.stopped} · 完了 ${c.done} · 作業中 ${c.working} · 確認済み ${c.idle}`,
    notifyWaiting: '承認が必要',
    notifyDone: '完了',
    kimiDoneBody: '完了したセッションは Looknme Dam で確認できます。',
    kimiWaitingBody: 'Looknme Dam の「承認」で Kimi Work カードを開き、同じタイトルのセッションを選んでください。',
    notifyStopped: '停止',
    movedTo: (t) => `移動しました: ${t}`,
    moveFailed: (t) => `移動できません: ${t}`,
    noneWaiting: '承認待ちのセッションはありません',
    settings: '設定',
    kimiLog: 'Kimi Work ステータスログ',
    kimiLogEmpty: 'まだ状態の変化はありません',
    orderTitle: '順番',
    orderHint: '上のタブと「すべて」の一覧に並ぶ順番です。',
    moveUp: (w) => `${w} を上へ`,
    moveDown: (w) => `${w} を下へ`,
    resetOrder: '既定の順番に戻す',
    charTitle: 'マイキャラクター',
    charHint: 'Dam の代わりに自分の画像を使います。1 枚をすべての状態に使うことも、状態ごとに別の画像を入れることもできます。画像はこのコンピューターにだけ保存されます。',
    charSizeHint: '128×128px 以上の正方形の画像がおすすめです。中央を正方形に切り抜いて丸く表示するので、顔が中央に来るようにしてください。',
    charAll: 'すべての状態',
    choose: '画像を選ぶ',
    clear: '外す',
    resetDam: 'Dam に戻す',
    back: '一覧に戻る',
    charError: '画像を読み込めません。PNG・JPG・GIF・WebP・SVG を使ってください。',
    charSaveError: '画像を保存できません。小さい画像で試してください。',
    sizeTitle: 'キャラクターの大きさ',
    size: { normal: '標準', large: '大', xlarge: '特大' },
    keepTitle: '保持',
    keepLabel: '終了したセッションの保持',
    keepHint: '完了・停止・確認済みのセッションは、この日数を過ぎると一覧から消えます。0 にするとターミナルを閉じるまで残します。',
    keepUnit: () => '日',
    keepLess: '1 日減らす',
    keepMore: '1 日増やす',
    notifyTitle: '通知',
    notifyWaitingLabel: '承認が必要なとき',
    notifyWaitingHint: 'Kimi Work の権限リクエストと Orca エージェントの失敗も通知します。',
    notifyDoneLabel: 'Orca のエージェントが完了したとき',
    notifyDoneHint: 'セッションが多いと頻繁になることがあります。',
    notifyKimiDoneLabel: 'Kimi Work が完了したとき',
    notifyKimiDoneHint: 'この Mac で実行中のターンが完了するたびに一度通知します。'
  }
}

export const t = (lang: Lang): Messages => MESSAGES[lang] ?? MESSAGES.en
