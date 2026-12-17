// 이 컴퓨터의 `orca` CLI(Command Line Interface)를 실행해 JSON 을 읽는다 (워커 전용).
// 탭 이름·앞에 있는 탭은 플러그인 API 에 없고 CLI 에만 있다. 해석은 src/tabs.ts 가 한다.
// 명령 이름: macOS `orca`, Windows `orca.cmd`, Linux 데스크톱 `orca-ide`.
// Linux 에서 PATH 의 맨 이름 `orca` 는 GNOME 화면 낭독기일 수 있으니 절대 실행하지 않는다 (앱 안의 bin/orca 만 쓴다).
// Windows 는 아직 실제로 실행해 보지 못했다 (명령 이름·셸 실행·종료 코드 9009 는 확인하지 못한 가정이다).
// @ts-expect-error 플러그인 타입에는 Node 가 없지만 워커는 Node 에서 돈다
import { execFile } from 'node:child_process'
// @ts-expect-error 플러그인 타입에는 Node 가 없지만 워커는 Node 에서 돈다
import { existsSync } from 'node:fs'

/** `orca <args>` 를 실행해 JSON 을 돌려준다. 못 찾음 = 'none', 실행·해석 실패 = 'error' */
export type CliResult = { ok: true; json: unknown } | { ok: false; reason: 'none' | 'error'; message: string }

const TIMEOUT_MS = 5_000
/** 자식이 시간 초과 신호에도 끝나지 않을 때, 이만큼 더 기다린 뒤에는 끝난 것으로 치고 실패로 돌려준다 */
const HARD_EXTRA_MS = 1_000
const MAX_BUFFER = 8 * 1024 * 1024

/** 플랫폼마다 앱 안 bin/ 에서 찾을 이름 (앞의 것부터). Windows 의 bin/ 에 있을 수 있는 orca.exe 는 무엇인지 확인하지 못해 쓰지 않는다 */
const BUNDLED: Record<string, readonly string[]> = { win32: ['orca.cmd'], linux: ['orca-ide', 'orca'], darwin: ['orca'] }
/** 앱 안에 없을 때 PATH 에서 시도할 이름 하나 */
const ON_PATH: Record<string, string> = { win32: 'orca.cmd', linux: 'orca-ide', darwin: 'orca' }

/** 테스트용: 후보 경로 계산 (순수). resourcesPath 가 없으면 PATH 이름만. 목록에 없는 플랫폼은 후보가 없다 (맨 이름 orca 를 실행하지 않는다) */
export function cliCandidates(platform: string, resourcesPath: string | undefined, exists: (path: string) => boolean): string[] {
  const names = Object.hasOwn(BUNDLED, platform) ? BUNDLED[platform] : null
  if (!names) return []
  const sep = platform === 'win32' ? '\\' : '/'
  const bin = resourcesPath ? `${resourcesPath.replace(/[\\/]+$/, '')}${sep}bin${sep}` : ''
  const found = bin ? names.map((n) => bin + n).filter((p) => {
    try {
      return exists(p)
    } catch {
      return false
    }
  }) : []
  return found.length ? found : [ON_PATH[platform]]
}

type Proc = { platform?: string; resourcesPath?: string }
/** 플러그인 타입에는 Node 가 없어 process 를 globalThis 에서 꺼낸다 */
const proc = (): Proc => (globalThis as { process?: Proc }).process ?? {}

type ExecError = { code?: unknown; killed?: boolean; signal?: unknown }
/** node:child_process 의 execFile 과 같은 모양 (테스트가 바꿔 낀다). 돌려준 값에 kill 이 있으면 상한 시간에 부른다 */
export type ExecFileLike = (
  file: string,
  args: string[],
  options: Record<string, unknown>,
  done: (err: ExecError | null, stdout: unknown) => void
) => unknown
/** 명령 실행에 필요한 것. 기본값은 실제 process·파일·execFile */
export type RunnerDeps = { env: () => Proc; exists: (path: string) => boolean; execFile: ExecFileLike; timeoutMs?: number }

type Ran = { ok: true; stdout: string } | { ok: false; missing: boolean; message: string }

/** 명령 하나를 실행한다. Windows 의 .cmd 는 셸로만 실행되므로 명령 경로를 큰따옴표로 감싸 한 줄로 넘긴다 (인자는 모두 고정 문자열).
 *  cwd 는 앱의 resources 폴더 (있을 때만): Windows 셸이 현재 폴더의 같은 이름 파일을 먼저 집지 않게.
 *  시간 초과 때는 SIGKILL 로 끝내고, 그래도 콜백이 안 오면 상한 시간 뒤 실패로 돌려준다 */
const exec = (deps: RunnerDeps, cmd: string, args: readonly string[], win: boolean, cwd: string | undefined): Promise<Ran> =>
  new Promise((resolve) => {
    const timeout = deps.timeoutMs ?? TIMEOUT_MS
    const options = { timeout, killSignal: 'SIGKILL', maxBuffer: MAX_BUFFER, windowsHide: true, ...(cwd ? { cwd } : {}), ...(win ? { shell: true } : {}) }
    let child: unknown
    let hard: ReturnType<typeof setTimeout> | null = null
    let settled = false
    const finish = (ran: Ran) => {
      if (settled) return
      settled = true
      if (hard) clearTimeout(hard)
      resolve(ran)
    }
    // 오류 글자에는 명령 경로(Windows 는 사용자 폴더)가 들어 있어 제보로 나갈 수 있다 → 종류만 남긴다
    const done = (err: ExecError | null, stdout: unknown) => {
      if (!err) return finish({ ok: true, stdout: String(stdout) })
      // Windows 셸은 명령을 못 찾으면 종료 코드 9009 로 끝난다
      const missing = err.code === 'ENOENT' || (win && err.code === 9009)
      const message = missing
        ? '명령을 찾지 못함'
        : err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
          ? '출력이 너무 큼'
          : err.killed
            ? `시간 초과 또는 중단 (${String(err.signal ?? '')})`
            : `실패 (${String(err.code ?? '?')})`
      finish({ ok: false, missing, message })
    }
    hard = setTimeout(() => {
      try {
        ;(child as { kill?: (s: string) => void } | undefined)?.kill?.('SIGKILL')
      } catch {
        // 이미 끝난 자식
      }
      finish({ ok: false, missing: false, message: '시간 초과 (끝나지 않음)' })
    }, timeout + HARD_EXTRA_MS)
    ;(hard as { unref?: () => void }).unref?.()
    try {
      child = win ? deps.execFile(`"${cmd}" ${args.join(' ')}`, [], options, done) : deps.execFile(cmd, [...args], options, done)
    } catch (e) {
      finish({ ok: false, missing: false, message: `실행하지 못함 (${String((e as { code?: unknown })?.code ?? '?')})` })
    }
  })

/** 명령 실행기를 만든다. 지난번에 JSON 을 돌려준 명령을 기억해 다음부터 그것부터 쓴다. 절대 예외를 던지지 않는다 */
export function createRunner(deps: RunnerDeps): (args: readonly string[]) => Promise<CliResult> {
  let preferred: string | null = null
  return async (args) => {
    try {
      const { platform = '', resourcesPath } = deps.env()
      const list = cliCandidates(platform, resourcesPath, deps.exists)
      if (!list.length) return { ok: false, reason: 'none', message: '이 플랫폼에서 쓸 명령이 없음' }
      const order = preferred && list.includes(preferred) ? [preferred, ...list.filter((c) => c !== preferred)] : list
      let missing = true
      let message = ''
      for (const cmd of order) {
        const ran = await exec(deps, cmd, args, platform === 'win32', resourcesPath || undefined)
        if (!ran.ok) {
          missing &&= ran.missing
          message = ran.message
          continue
        }
        try {
          const json: unknown = JSON.parse(ran.stdout)
          preferred = cmd
          return { ok: true, json }
        } catch {
          missing = false
          message = 'JSON 이 아닌 응답'
        }
      }
      return { ok: false, reason: missing ? 'none' : 'error', message }
    } catch {
      return { ok: false, reason: 'error', message: '실행하지 못함' }
    }
  }
}

/** `orca <args>` 를 실행해 JSON 을 돌려준다 (실제 process·파일·execFile) */
const system: RunnerDeps = { env: proc, exists: (p) => existsSync(p) === true, execFile: execFile as ExecFileLike }
export const runOrca = createRunner(system)

// Kimi 3.2.33 routes external Work links to openPage. No session or log data goes to Launch Services.
export async function openKimiWork(): Promise<boolean> {
  return proc().platform === 'darwin' &&
    (await exec(system, '/usr/bin/open', ['-a', '/Applications/Kimi.app', 'kimi-work://home'], false, undefined)).ok
}
