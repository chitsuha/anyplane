// 端口残留接管：server(:7480) 与 Vite(:5173) 启动时解除"自己人"残留进程的占用。
// 安全红线：cmdline（已知入口）与 cwd（本仓库对应子目录）双条件都命中才算自己人，
// 任一不明一律拒绝并打印手动指引——宁可启动失败，绝不误杀外来进程。
// 平台：Linux(ss+/proc) 与 macOS(lsof+ps) 支持自动接管；Windows 首版仅提示手动命令
//（Bun socket 继承 bug 的历史雷区，自动杀不值当）。
// ANYPLANE_PORT_TAKEOVER=0 可整体关闭（回退为旧行为：端口被占直接报错）。

import { readFileSync, readlinkSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { log } from './log'
import { pkgRoot } from './pkgRoot'

export interface PidDesc {
  /** 原始 cmdline（Linux /proc 的 \0 分隔未清洗，用 normCmd 后再匹配） */
  cmdline: string
  /** 进程工作目录；读不到为 null（→ 匹配一律判 false） */
  cwd: string | null
  /** 进程可执行文件真实路径（Linux /proc/<pid>/exe）；读不到或不支持为 null */
  exe: string | null
}

export function realpathSafe(p: string): string {
  try {
    return realpathSync(p)
  } catch {
    return p
  }
}

// 包根经 pkgRoot：standalone 产物中落在嵌入 FS 根，SERVER_DIR/WEB_DIR 永不命中——
// 无害，standalone 走 isOwnServerProcess 的 exe 全等分支（见下）。
const repoRoot = pkgRoot()
const SERVER_DIR = realpathSafe(resolve(repoRoot, 'server'))
const WEB_DIR = realpathSafe(resolve(repoRoot, 'web'))

/** \0 分隔的 cmdline 清洗成空格分隔再匹配 */
function normCmd(cmdline: string): string {
  return cmdline.replace(/\0/g, ' ')
}

function sameDir(a: string | null, b: string): boolean {
  if (!a) return false
  return realpathSafe(a) === b
}

/** argv 是否含 gateway 子命令（standalone 产物的 cmdline 是 exe 路径 + 子命令）。
 *  server 与 gateway 两个接管判定的互斥靠共用此正则结构性保证——
 *  server 侧取反、gateway-lib 侧取正，改一处两边同步。 */
export const GATEWAY_SUBCMD_RE = /(?:^|\s)gateway(?:\s|$)/

/** standalone 归属判据：目标进程 exe 真实路径与本进程可执行文件全等（同一安装二进制的残留）。
 *  ownExe 必须经 pkgRoot.standaloneOwnExe() 取得（源码态恒 null、此分支关闭）——
 *  源码运行时 execPath 是 bun 本体，若误传，exe 全等会误伤一切 bun 进程。 */
export function sameInstallExe(desc: PidDesc, ownExe: string | null): boolean {
  return ownExe !== null && !!desc.exe && realpathSafe(desc.exe) === realpathSafe(ownExe)
}

/** server 残留：cmdline 含 src/index.ts 且 cwd 是本仓库 server/；
 *  standalone 产物 cmdline 不含源码路径——传入 ownExe（= process.execPath）时改认 exe 全等，
 *  语义等价：同一安装二进制的残留实例才算自己人。
 *  exe 分支排除 gateway 子命令（与 gateway-lib.isOwnGatewayProcess 共用 sameInstallExe/GATEWAY_SUBCMD_RE：
 *  gateway 若被配置到 server 同端口，不归 server 接管）。 */
export function isOwnServerProcess(
  desc: PidDesc,
  serverDir: string = SERVER_DIR,
  ownExe: string | null = null,
): boolean {
  if (sameInstallExe(desc, ownExe) && !GATEWAY_SUBCMD_RE.test(normCmd(desc.cmdline))) {
    return true
  }
  return /[\/\s]src\/index\.ts(\s|$)/.test(normCmd(desc.cmdline)) && sameDir(desc.cwd, serverDir)
}

/** vite 残留：cmdline 含 vite 且 cwd 是本仓库 web/ */
export function isOwnViteProcess(desc: PidDesc, webDir: string = WEB_DIR): boolean {
  return /\bvite\b/.test(normCmd(desc.cmdline)) && sameDir(desc.cwd, webDir)
}

/** 从 `ss -tlnp` 文本里抽出监听指定 TCP 端口的 pid（:8080 不误伤 :80）。scripts/gateway-lib 也复用本函数 */
export function parseSsListenPids(ssOut: string, port: number): number[] {
  const pids = new Set<number>()
  const portRe = new RegExp(`(?:[:\\]])${port}(?:\\s|$)`)
  for (const line of ssOut.split('\n')) {
    if (!/\bLISTEN\b/.test(line) || !portRe.test(line)) continue
    for (const m of line.matchAll(/pid=(\d+)/g)) pids.add(Number(m[1]))
  }
  return [...pids]
}

/** 从 `lsof -t` 输出抽出 pid（每行一个数字） */
export function parseLsofPids(out: string): number[] {
  return [
    ...new Set(
      out
        .split('\n')
        .map((l) => Number(l.trim()))
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  ]
}

async function run(cmd: string[]): Promise<string | null> {
  try {
    const proc = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'ignore', stdin: 'ignore' })
    const out = await new Response(proc.stdout).text()
    await proc.exited
    return out
  } catch {
    return null
  }
}

/** 监听指定 TCP 端口的 pid 列表；命令不可用或 Windows 返回 null（调用方按"拒绝接管"处理） */
export async function listListenPids(port: number): Promise<number[] | null> {
  if (process.platform === 'win32') return null
  if (process.platform === 'darwin') {
    const out = await run(['lsof', '-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'])
    return out === null ? null : parseLsofPids(out)
  }
  const out = await run(['ss', '-tlnp'])
  return out === null ? null : parseSsListenPids(out, port)
}

/** 进程 cmdline + cwd + exe；进程已退出或无权读取返回 null */
export async function describePid(pid: number): Promise<PidDesc | null> {
  if (process.platform === 'win32') return null
  if (process.platform === 'darwin') {
    const cmdline = await run(['ps', '-p', String(pid), '-o', 'command='])
    if (cmdline === null || !cmdline.trim()) return null
    const lsof = await run(['lsof', '-a', '-p', String(pid), '-d', 'cwd', '-Fn'])
    const m = lsof?.match(/^n(.+)$/m)
    // exe 恒 null：macOS 无等价廉价接口（standalone 接管随 macOS 渠道一起留 TODO）
    return { cmdline: cmdline.trim(), cwd: m?.[1] ?? null, exe: null }
  }
  try {
    const cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
    let cwd: string | null = null
    try {
      cwd = readlinkSync(`/proc/${pid}/cwd`)
    } catch {}
    let exe: string | null = null
    try {
      exe = readlinkSync(`/proc/${pid}/exe`)
    } catch {}
    return { cmdline, cwd, exe }
  } catch {
    return null
  }
}

export type TakeoverResult = 'noop' | 'freed' | 'refused' | 'unsupported'

/** 在 deadlineMs 内每 50ms 轮询 isClear；清场返回 true，超时返回 false */
async function pollUntil(isClear: () => Promise<boolean>, deadlineMs: number): Promise<boolean> {
  const deadline = Date.now() + deadlineMs
  while (Date.now() < deadline) {
    if (await isClear()) return true
    await Bun.sleep(50)
  }
  return false
}

/**
 * "自己人"进程的结束流：SIGTERM 全体 → 轮询清场(2s) → 未退者 SIGKILL → 再轮询(1s)。
 * 破坏性流程只此一份（takeoverStaleListeners 与 scripts/gateway 的 replaceStaleGateway 共用），
 * 超时/信号节奏调整不会两处漂移。isClear 由调用方定义"清场"（本模块=端口零监听——
 * 防新进程抢占误判；gateway=own pid 不再监听）；onEvent 供调用方接自家格式的日志。 */
export async function terminatePids(
  own: number[],
  isClear: () => Promise<boolean>,
  onEvent: (pid: number, signal: 'SIGTERM' | 'SIGKILL') => void,
): Promise<boolean> {
  for (const pid of own) {
    onEvent(pid, 'SIGTERM')
    try {
      process.kill(pid, 'SIGTERM')
    } catch {}
  }
  if (await pollUntil(isClear, 2000)) return true
  for (const pid of own) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
    onEvent(pid, 'SIGKILL')
  }
  return pollUntil(isClear, 1000)
}

/**
 * 解除 port 上"自己人"残留进程的占用。
 * - 无占用 / 已禁用 → noop
 * - 全部占用者通过 isOurs 校验 → SIGTERM，2s 内端口释放即 freed；未退 → SIGKILL 再等 1s
 * - 任一占用者校验不过（含读不到进程信息）→ 打印手动指引，refused，一个都不杀
 * - 平台不支持（Windows/无 ss/lsof）→ unsupported（同样不杀）
 */
export async function takeoverStaleListeners(
  port: number,
  isOurs: (desc: PidDesc) => boolean,
): Promise<TakeoverResult> {
  if (process.env.ANYPLANE_PORT_TAKEOVER === '0') return 'noop'
  const pids = await listListenPids(port)
  // 平台不支持时静默返回：dev.ts 是启动前预防性调用（端口可能根本没被占），不该产生噪音；
  // index.ts 只在 EADDRINUSE 后调用，走到原报错路径即可（Windows 指引已有）。
  if (pids === null) return 'unsupported'
  const holders = pids.filter((p) => p !== process.pid)
  if (!holders.length) return 'noop'

  const own: number[] = []
  const foreign: Array<{ pid: number; desc: PidDesc | null }> = []
  for (const pid of holders) {
    const desc = await describePid(pid)
    if (desc && isOurs(desc)) own.push(pid)
    else foreign.push({ pid, desc })
  }
  if (foreign.length) {
    for (const f of foreign) {
      const cmd = f.desc ? normCmd(f.desc.cmdline).trim() || '(unknown)' : '(无法读取进程信息)'
      log.error(`[port-takeover] :${port} 被 pid=${f.pid} 占用，不是本仓库进程：${cmd}`)
    }
    log.error('[port-takeover] 拒绝覆盖。确认后请手动结束该进程。')
    return 'refused'
  }

  const cleared = await terminatePids(
    own,
    // 清场 = 端口零监听（防kill后新进程抢占同名端口被误判为已释放）
    async () => (await listListenPids(port))?.length === 0,
    (pid, signal) => {
      if (signal === 'SIGTERM') log.warn(`[port-takeover] :${port} 结束残留进程 pid=${pid}`)
      else log.warn(`[port-takeover] pid=${pid} 未退出，已 SIGKILL`)
    },
  )
  if (cleared) return 'freed'
  log.error(`[port-takeover] :${port} SIGKILL 后仍被占用，接管失败`)
  return 'refused'
}
