# Looknme Dam + Kimi Work

<p align="center">
  <a href="#en"><strong>English</strong></a> &nbsp;·&nbsp;
  <a href="#zh-cn"><strong>简体中文</strong></a> &nbsp;·&nbsp;
  <a href="#ko"><strong>한국어</strong></a>
</p>

<a id="en"></a>

## Kimi Work on macOS

See which Kimi Work sessions need your approval or just finished, alongside your Orca agents. Two sessions in the same project get two chips.

**This local edition (`0.16.0-local.3`) reads Kimi Work files on your Mac.** The [README](README.md) and its **Open in Orca** link are for the original Looknme Dam 0.16.0.

### Install

You need Orca 1.4.259 or later and Kimi for macOS. The plugin looks for `/Applications/Kimi.app` and uses the file layout of Kimi 3.2.33.

1. Turn on plugins in Orca Settings → Plugins. In the folder with this file, run `orca plugin install . --json`. Check the folder, access list and approval fingerprint Orca shows.
2. If the original is on, run `orca plugin disable meteorpark.looknmedam --json` first. Then run the approval command Orca gave you in step 1. The two editions keep separate settings.
3. Run `orca plugin list --json` and check that `local.looknmedam-kimi-work` is enabled and the original is off. Click the bell in the right sidebar once.

**To go back**, run `orca plugin disable local.looknmedam-kimi-work --json`, then `orca plugin enable meteorpark.looknmedam --json`. Approve it again when asked. If installation failed, just re-enable the original.

### When a session needs you

- Click a chip or press Enter or Space to **open Kimi Work**. Choose the project and title shown on the chip. Opening the app leaves the chip as it was. Use ✓ to mark a finished session as **Seen**, or × to remove it from the list.
- `Cmd+Option+L` and the status bar pick the oldest approval across Orca and Kimi Work. For Kimi, the plugin opens only `kimi-work://home`. In Kimi 3.2.33, trying `kimi-work://chat/…` with two existing sessions left the same session selected.
- Desktop notifications can't take you to a session. Open **Looknme Dam → Approval** and click the Kimi Work chip. Review and answer the request in Kimi Work.

Only a pending `interaction.request` with `kind=approval` for the main agent in the current session and turn goes under **Approval**. Each request alerts at most once. A matching `interaction.resolved` clears it. Ending the turn or starting a new one clears the rest.

Questions and `blocked` or `waiting` alone show **Waiting for input**. A session with no status shows **Unknown**. Both appear only under **All**. Tool calls (`user_tool`) and silence never count as approval requests.

The request format comes from the kernel bundled with Kimi 3.2.33 and [tests with synthetic events](src/kimi.test.ts). **A live permission request hasn't been verified yet.**

### Settings and notifications

Orca Settings → Plugins → Looknme Dam + Kimi Work, or **⚙** in the panel.

| Setting | Default | What it does |
|---|---|---|
| `Keep finished sessions (days)` | 7 | Days to keep Done, Stopped, Seen and Unknown. 0 turns off expiry |
| `Notify when approval is needed` | on | Kimi Work permission requests, Orca approvals and Orca failures |
| `Notify when an Orca agent is done` | off | Orca completions |
| `Notify when Kimi Work is done` | on | Once per turn, after the worker sees `running` followed by `completed` |

**Working** turns can move to **Done** or **Stopped**. Failures and interruptions show as **Stopped** without a Kimi alert. Old completions don't notify. The worker remembers runs it saw before a restart. It can't catch up on a whole turn it missed while Orca was closed or the worker was paused.

In the Looknme Dam panel, open **⚙ Settings → Kimi Work status log**. Expand again to refresh. Select and copy the latest 200 changes across sessions, newest first. Each line shows UTC time, a shortened session hash, client status → plugin status and reason. Unrecognized values appear as `other`. The first scan sets the baseline. Closing the panel preserves the log in worker memory. Restarting the worker clears it. No log goes to disk or the console.

### What the plugin reads

Orca's Node worker (`trusted-worker`) runs as you. It reads these files under `~/Library/Application Support/kimi-desktop/` without writing to them.

- `kimi-agent/conversation-statuses.json` gives the status of each conversation.
- `daimon-share/daimon/agents/main/sessions/hosted-logical/conversations.sqlite` is opened read-only. The worker matches by `conversation_key` and reads the workspace path, title, update time and, when available, the kernel session ID and event file path.
- Under `daimon-share/daimon/runtime/kimi-code/home/sessions/`, the worker checks the matching session's `agents/main/wire.jsonl` for turn and interaction metadata. It follows new, complete lines without decoding message text, commands or approval details.

The panel shows project names and titles. Kimi notifications leave out names, titles, paths and request details. The plugin keeps session marks and hashes of session, turn and request IDs in its own local storage. It makes no network requests or model calls.

### If something is missing

- **No chips?** Start a Work session on this Mac and check that the local edition is enabled. The worker watches the status directory and checks again every two seconds. It keeps the last result while the status file is missing or incomplete.
- **No approval?** On startup the worker looks back 64 KiB from the end of the log, up to 8 MiB if needed. Without the current `turn.prompt` and a matching request it stays quiet. Completion alerts can still work if the event log is missing.
- **No banner?** Check **⚙** and macOS System Settings → Notifications → Orca. If Orca suspended the panel, run `Looknme Dam: Reload the panel` from the command palette.

<a id="zh-cn"></a>

## Kimi Work 桌面版（macOS）

在同一个侧边栏里查看 Orca 智能体和 Kimi Work 会话，看看谁在等你批准，谁刚刚完成。同一个项目里的两个会话会显示为两张卡片。

**这个本地修改版（`0.16.0-local.3`）会读取 Mac 上的 Kimi Work 文件。** [原版说明](README.zh-CN.md)和其中的 **Open in Orca** 链接对应 Looknme Dam 0.16.0。

### 安装

需要 Orca 1.4.259 或更高版本和 macOS 版 Kimi。插件按 Kimi 3.2.33 的文件布局读取数据，打开应用时使用 `/Applications/Kimi.app`。

1. 在 Orca 设置 → 插件中开启插件功能。在本文件所在目录运行 `orca plugin install . --json`，核对 Orca 显示的目录、权限和本次批准指纹。
2. 如果原版已启用，先运行 `orca plugin disable meteorpark.looknmedam --json`，再运行第 1 步返回的批准命令。两个版本的设置各自保存。
3. 运行 `orca plugin list --json`，确认两个版本中只有 `local.looknmedam-kimi-work` 启用。点击一次右侧边栏的铃铛。

**回退时**先运行 `orca plugin disable local.looknmedam-kimi-work --json`，再运行 `orca plugin enable meteorpark.looknmedam --json`，按提示重新批准原版。如果本地版安装失败，直接重新启用原版即可。

### 有会话在等你时

- 点击卡片或按回车、空格**打开 Kimi Work**，再按卡片上的项目和标题选择会话。打开应用不会改变卡片状态。已结束的会话可用 ✓ 标为**已查看**，或用 × 从列表移除。
- `Cmd+Option+L` 和状态栏会选中 Orca 和 Kimi Work 中等待批准最久的会话。轮到 Kimi 时，插件只打开 `kimi-work://home`。在 Kimi 3.2.33 上用两个已有会话试过 `kimi-work://chat/…`，选中的会话都没有变化。
- 桌面通知无法直达会话。请打开 **Looknme Dam → 待批准**，点击 Kimi Work 卡片，到 Kimi Work 里查看并答复请求。

只有当前会话、当前轮次中主智能体尚未解决的 `interaction.request`（`kind=approval`）才进入**待批准**。同一请求最多提醒一次。匹配的 `interaction.resolved` 会解除该请求，轮次结束或新一轮开始会清除本轮其余等待。

普通提问或单独的 `blocked`、`waiting` 显示为**等待输入**。缺少状态的会话显示为**状态未知**。两者都只出现在**全部**里。工具调用（`user_tool`）和静默不会触发批准提醒。

权限请求的格式依据 Kimi 3.2.33 随附的内核和[合成事件测试](src/kimi.test.ts)。**尚未用真实权限请求验证。**

### 设置和通知

在 Orca 设置 → 插件 → Looknme Dam + Kimi Work，或面板的 **⚙** 中修改。

| 设置 | 默认 | 含义 |
|---|---|---|
| `Keep finished sessions (days)` | 7 | 已完成、已停止、已查看和状态未知的会话保留天数。0 表示不过期 |
| `Notify when approval is needed` | 开 | Kimi Work 权限请求、Orca 智能体待批准或因失败停止时提醒 |
| `Notify when an Orca agent is done` | 关 | Orca 智能体完成时提醒 |
| `Notify when Kimi Work is done` | 开 | 先观察到 `running`，再收到明确的 `completed`，每轮提醒一次 |

**进行中**的会话结束后会显示为**已完成**或**已停止**。Kimi Work 失败或中断时显示**已停止**，不发通知。首次读到的历史完成记录也不提醒。工作器重启后仍记得之前见过的运行中会话。若整轮都发生在 Orca 关闭或工作器暂停期间，就无法补报。

在 Looknme Dam 面板底部点 **⚙ 设置 → Kimi Work 状态日志**，收起再展开即可刷新。所有会话合计保留最近 200 条变化，最新在前，可选中复制。每行显示 UTC 时间、会话哈希缩写、客户端状态 → 插件状态和判定原因。未识别的值显示为 `other`。首次读取只建立基线。日志仅存于 worker 内存，关闭面板后仍保留，worker 重启即清空，不写入磁盘或控制台。

### 插件读取哪些文件

Orca 的 Node 工作器（`trusted-worker`）以当前用户身份运行，只读访问 `~/Library/Application Support/kimi-desktop/` 下的文件。

- `kimi-agent/conversation-statuses.json` 提供各会话的状态。
- `daimon-share/daimon/agents/main/sessions/hosted-logical/conversations.sqlite` 以只读方式打开。工作器按 `conversation_key` 关联会话，读取工作区路径、标题、更新时间，以及可用的内核会话标识和事件文件路径。
- 在 `daimon-share/daimon/runtime/kimi-code/home/sessions/` 下，只从匹配会话的 `agents/main/wire.jsonl` 提取轮次和交互元数据。工作器按完整行增量读取，不解析对话正文、命令或批准请求的具体内容。

面板显示项目名和标题。Kimi 通知不含项目名、标题、路径或请求内容。插件在本机专用存储中保留会话标记，以及会话、轮次和请求标识的哈希值。不发起网络请求，也不调用模型。

### 没看到会话或通知时

- **没有卡片？** 在这台 Mac 上启动一次 Work 会话，确认已启用本地版。工作器监听状态文件所在目录，每 2 秒补查一次。状态文件短暂缺失或写入不完整时保留上次结果。
- **没有批准提醒？** 工作器启动时从日志末尾 64 KiB 开始向前查找，最多读 8 MiB。找不到本轮起点 `turn.prompt` 或匹配的请求就不提醒。缺少事件日志时，完成提醒仍可能正常工作。
- **没有横幅？** 检查面板的 **⚙** 和 macOS 系统设置 → 通知 → Orca。若 Orca 暂停了面板，在命令面板运行 `Looknme Dam: Reload the panel`。

<a id="ko"></a>

## macOS용 Kimi Work

나를 기다리거나 방금 끝난 Kimi Work 세션을 Orca 에이전트와 한곳에서 봅니다. 같은 프로젝트에서 세션 두 개를 열면 칩도 두 개가 보입니다.

**이 로컬 버전(`0.16.0-local.3`)은 Mac에 있는 Kimi Work 파일을 읽습니다.** [원본 설명](README.ko.md)과 그 안의 **Open in Orca** 링크는 Looknme Dam 0.16.0용입니다.

### 설치

Orca 1.4.259 이상과 macOS용 Kimi가 필요합니다. Kimi 3.2.33의 파일 구조를 기준으로 하며, 앱을 열 때는 `/Applications/Kimi.app`을 찾습니다.

1. Orca 설정 → 플러그인에서 플러그인 기능을 켭니다. 이 파일이 있는 폴더에서 `orca plugin install . --json`을 실행하고 Orca가 보여 주는 폴더, 권한과 승인 지문을 확인합니다.
2. 원본이 켜져 있으면 먼저 `orca plugin disable meteorpark.looknmedam --json`을 실행합니다. 그다음 1단계에서 안내받은 승인 명령을 실행합니다. 두 버전은 설정을 따로 저장합니다.
3. `orca plugin list --json`으로 두 버전 중 `local.looknmedam-kimi-work`만 켜져 있는지 확인합니다. 오른쪽 사이드바의 종 아이콘을 한 번 누릅니다.

**원본으로 돌아가려면** `orca plugin disable local.looknmedam-kimi-work --json`을 먼저 실행하고 `orca plugin enable meteorpark.looknmedam --json`을 실행합니다. 승인을 다시 요청하면 승인합니다. 로컬 버전 설치에 실패했다면 원본만 다시 켜면 됩니다.

### 나를 기다리는 세션이 있을 때

- 칩을 누르거나 Enter 또는 스페이스 키로 **Kimi Work를 엽니다**. 칩에 나온 프로젝트와 제목으로 세션을 고르세요. 앱을 열어도 칩의 상태는 그대로입니다. 끝난 세션은 ✓로 **확인함**으로 옮기거나 ×로 목록에서 뺍니다.
- `Cmd+Option+L`과 상태 표시줄은 Orca와 Kimi Work를 통틀어 승인을 가장 오래 기다린 세션을 고릅니다. Kimi 차례라면 `kimi-work://home`만 엽니다. Kimi 3.2.33에서 기존 세션 두 개로 `kimi-work://chat/…`을 시험했을 때 선택된 세션이 바뀌지 않았습니다.
- 데스크톱 알림에서는 세션으로 바로 갈 수 없습니다. **Looknme Dam → 승인**에서 Kimi Work 칩을 누르고 Kimi Work에서 요청을 확인하고 답하세요.

현재 세션의 이번 턴에서 주 에이전트가 보낸 `interaction.request` 중 `kind=approval`이고 아직 답하지 않은 요청만 **승인** 탭에 뜹니다. 같은 요청은 한 번만 알립니다. 짝이 맞는 `interaction.resolved`가 오면 해당 요청이 사라집니다. 턴이 끝나거나 새 턴이 시작되면 남은 요청도 사라집니다.

일반 질문이나 `blocked` 또는 `waiting` 상태만 있는 세션은 **입력 대기**, 상태가 없는 세션은 **상태 모름**으로 표시합니다. 둘 다 **전체** 탭에만 보입니다. 도구 호출(`user_tool`)이나 응답이 없는 것만으로는 승인 알림을 보내지 않습니다.

권한 요청 형식은 Kimi 3.2.33에 포함된 커널과 [모의 이벤트 테스트](src/kimi.test.ts)로 확인했습니다. **실제 권한 요청으로는 아직 확인하지 못했습니다.**

### 설정과 알림

Orca 설정 → 플러그인 → Looknme Dam + Kimi Work 또는 패널의 **⚙**에서 바꿉니다.

| 설정 | 기본값 | 뜻 |
|---|---|---|
| `Keep finished sessions (days)` | 7 | 완료·멈춤·확인함·상태 모름 세션을 남겨 두는 날 수. 0이면 기간 제한 없음 |
| `Notify when approval is needed` | 켜짐 | Kimi Work 권한 요청과 Orca 에이전트의 승인 대기·실패 알림 |
| `Notify when an Orca agent is done` | 꺼짐 | Orca 에이전트 완료 알림 |
| `Notify when Kimi Work is done` | 켜짐 | `running`을 본 뒤 `completed`가 오면 턴마다 한 번 알림 |

**작업 중**이던 세션은 턴이 끝나면 **완료**나 **멈춤**으로 바뀝니다. Kimi Work가 실패하거나 중단되면 **멈춤**으로 표시하고 알림은 보내지 않습니다. 처음부터 완료로 보인 지난 작업도 알리지 않습니다. 워커를 다시 시작해도 실행 중이던 세션은 기억합니다. Orca가 꺼져 있거나 워커가 멈춘 사이에 시작하고 끝난 턴은 나중에 알릴 수 없습니다.

Looknme Dam 패널에서 **⚙ 설정 → Kimi Work 상태 기록**을 펼치세요. 접었다 펼치면 갱신됩니다. 모든 세션의 최근 변경 200건을 최신순으로 선택해 복사할 수 있습니다. 각 줄에는 UTC 시각, 짧은 세션 해시, 클라이언트 상태 → 플러그인 상태와 판정 이유가 표시됩니다. 알 수 없는 값은 `other`로 표시합니다. 첫 조회는 기준만 설정합니다. 기록은 패널을 닫아도 워커 메모리에 남고 워커를 다시 시작하면 사라집니다. 디스크나 콘솔에는 기록하지 않습니다.

### 플러그인이 읽는 파일

Orca의 Node 워커(`trusted-worker`)는 현재 사용자의 권한으로 `~/Library/Application Support/kimi-desktop/` 아래 파일을 읽습니다. 이 파일에 쓰지는 않습니다.

- `kimi-agent/conversation-statuses.json`에서 각 세션의 상태를 읽습니다.
- `daimon-share/daimon/agents/main/sessions/hosted-logical/conversations.sqlite`를 읽기 전용으로 엽니다. `conversation_key`로 세션을 찾고 워크스페이스 경로, 제목, 갱신 시각을 읽습니다. 커널 세션 ID와 이벤트 파일 경로가 있으면 함께 읽습니다.
- `daimon-share/daimon/runtime/kimi-code/home/sessions/` 아래 해당 세션의 `agents/main/wire.jsonl`에서 턴과 상호 작용 메타데이터를 확인합니다. 새로 쓰인 줄이 완성되면 읽고 대화 본문, 명령이나 승인 요청 내용은 해석하지 않습니다.

패널에는 프로젝트 이름과 제목이 보입니다. Kimi 알림에는 프로젝트 이름, 제목, 경로나 요청 내용을 넣지 않습니다. 세션 표시와 세션·턴·요청 ID의 해시는 이 컴퓨터의 플러그인 전용 저장소에 둡니다. 네트워크 요청이나 모델 호출은 없습니다.

### 세션이나 알림이 보이지 않으면

- **칩이 없으면** 이 Mac에서 Work 세션을 시작하고 로컬 버전이 켜져 있는지 확인하세요. 워커는 상태 파일이 있는 폴더를 지켜보고 2초마다 다시 확인합니다. 파일이 잠시 없거나 아직 다 쓰이지 않았으면 마지막 결과를 유지합니다.
- **승인 알림이 없나요?** 워커는 시작할 때 로그 끝에서 64 KiB부터 최대 8 MiB까지 거슬러 올라갑니다. 이번 턴의 시작(`turn.prompt`)과 그에 맞는 요청을 모두 찾아야 알립니다. 이벤트 로그가 없어도 완료 알림은 올 수 있습니다.
- **배너가 안 뜨면** 패널의 **⚙**와 macOS 시스템 설정 → 알림 → Orca를 확인하세요. Orca가 패널을 일시 중단했다면 명령 팔레트에서 `Looknme Dam: Reload the panel`을 실행하세요.
