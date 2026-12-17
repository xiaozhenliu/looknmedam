// 패널 <-> 워커 약속. src/panel.ts 와 src/worker.ts 가 함께 읽는다.
import type { Diagnostics } from './report'
import type { Counts, Row } from './sessions'

/** 패널에 보내는 목록. rev 는 워커가 만들 때마다 1씩 오른다 (늦게 온 옛 목록을 버리는 데 씀) */
export type Snapshot = { rev: number; rows: Row[]; counts: Counts }

declare module 'orca' {
  interface PluginRequests {
    /** 지금 보이는 에이전트 세션 목록과 분류별 개수 */
    'kimi.log': { output: import('./kimi').KimiChange[] }
    'sessions.get': { output: Snapshot }
    /** 그 세션의 터미널로 이동한다 (터미널을 모르면 워크스페이스를 연다) */
    'session.open': { input: { key: string }; output: { opened: boolean } }
    /** 완료 표시 하나를 지운다 (대기로 옮김) */
    'session.dismiss': { input: { key: string }; output: { ok: true } }
    /** 완료·확인함 세션 하나를 목록에서 지운다 (다시 일하면 다시 보임) */
    'session.hide': { input: { key: string }; output: { ok: true } }
    /** 패널이 Orca UI 언어(orca.locale)를 워커에 알려 준다 (상태 표시줄·알림 언어) */
    'panel.locale': { input: { locale: string }; output: { ok: true } }
    /** 패널이 살아 있다고 알린다 (3초마다, 그 패널이 시작한 시각과 함께). 끊기면 상태 표시줄 누름이 패널을 다시 띄운다.
     *  visible: 패널이 화면에 보이는지 (false 면 앞 탭 빠른 확인을 쉰다. 없으면 보이는 것으로 본다) */
    'panel.alive': { input: { id: string; mountedAt: number; visible?: boolean }; output: { ok: true } }
    /** 완료 표시를 모두 지운다 */
    'sessions.dismissDone': { output: { ok: true } }
    /** 처음부터 다시 읽는다 */
    'sessions.refresh': { output: Snapshot }
    /** 의견·문제 보내기에 붙일 진단 정보 (개수·버전만) */
    'report.diagnostics': { output: Diagnostics }
  }
  interface PluginPanelEvents {
    /** 세션이 바뀔 때마다 열린 패널 모두에 보낸다 */
    'sessions.changed': Snapshot
  }
}
