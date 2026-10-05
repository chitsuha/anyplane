// bunx / npx / npm -g 都会缓存旧包；原生二进制则钉在构建时的版本。启动后对照各自渠道的
// latest（npm → npm registry；native → anyplane.run/dl 镜像优先、GitHub Releases API 兜底），
// 落后就告诉用户怎么刷新。
// 不阻塞启动：调用方 fire-and-forget。网络失败静默。CI / ANYPLANE_NO_UPDATE_CHECK=1 跳过。

import { join } from 'node:path'
import { log } from './log'
import { isStandaloneBinary } from './pkgRoot'
import { ccDataDir, readJsonFile, writeJsonFile } from './util'

const REGISTRY_LATEST = 'https://registry.npmjs.org/anyplane/latest'
const GITHUB_LATEST = 'https://api.github.com/repos/OneCuriousLearner/anyplane/releases/latest'
// CF 反代镜像（anyplane.run/dl）：大陆可达性稳定，优先于 GitHub 直连
const MIRROR_LATEST = 'https://anyplane.run/dl/api/latest'
const FETCH_MS = 1500
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000

// 安装脚本自托管在 anyplane.run（CF 静态资产，与下载镜像同域——大陆可达性最稳的单域名链路；
// jsDelivr cdn.jsdelivr.net/gh/OneCuriousLearner/anyplane@master/site/ 为同内容备用渠道）
const INSTALL_PS1 = 'irm https://anyplane.run/install.ps1 | iex'
const INSTALL_SH = 'curl -fsSL https://anyplane.run/install.sh | sh'
const RELEASES_PAGE = 'https://github.com/OneCuriousLearner/anyplane/releases/latest'

/** 分发渠道：bun build --compile 产物 = native，其余（源码/bunx/npm）= npm */
export type DistChannel = 'npm' | 'native'

export function distChannel(): DistChannel {
  return isStandaloneBinary() ? 'native' : 'npm'
}

export interface UpdateCheckState {
  checkedAt: number
  latest: string
}

export function parseSemver(v: string): [number, number, number] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v.trim())
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

/** latest 是否严格新于 current。对不上 x.y.z 的串不当更新。 */
export function isNewerRelease(latest: string, current: string): boolean {
  const a = parseSemver(latest)
  const b = parseSemver(current)
  if (!a || !b) return false
  if (a[0] !== b[0]) return a[0] > b[0]
  if (a[1] !== b[1]) return a[1] > b[1]
  return a[2] > b[2]
}

export function updateHint(
  current: string,
  latest: string,
  channel: DistChannel = 'npm',
  platform: NodeJS.Platform = process.platform,
): string {
  if (channel === 'native') {
    // macOS 无原生渠道（TODO）——darwin 不给安装脚本命令，指 Releases 页
    if (platform === 'darwin') {
      return `[anyplane] 当前 ${current}，最新已是 ${latest}（macOS 暂无原生安装脚本）：\n        ${RELEASES_PAGE}`
    }
    const cmd = platform === 'win32' ? INSTALL_PS1 : INSTALL_SH
    return `[anyplane] 当前 ${current}，最新已是 ${latest}。重跑安装脚本即可更新：\n        ${cmd}`
  }
  return (
    `[anyplane] 当前 ${current}，npm latest 已是 ${latest}。bunx/npx 会缓存旧包，刷新：\n` +
    `        bunx anyplane@latest`
  )
}

export function shouldSkipUpdateCheck(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ANYPLANE_NO_UPDATE_CHECK === '1' || env.CI === 'true' || env.CI === '1'
}

export function statePath(): string {
  return join(ccDataDir(), 'update-check.json')
}

/** fetch JSON + 超时中止的统一骨架：两渠道共用，失败语义一致（静默 null，不阻塞启动） */
async function fetchJson(
  url: string,
  timeoutMs: number,
  headers?: Record<string, string>,
): Promise<unknown | null> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: ac.signal, headers })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function fetchNpmLatest(timeoutMs = FETCH_MS): Promise<string | null> {
  const body = (await fetchJson(REGISTRY_LATEST, timeoutMs)) as { version?: unknown } | null
  return body && typeof body.version === 'string' && parseSemver(body.version) ? body.version : null
}

async function fetchLatestJson(url: string, timeoutMs: number): Promise<string | null> {
  // GitHub API 强制 User-Agent；只要 tag_name，不碰 drafts/prerelease（latest 端点本身排除）
  const body = (await fetchJson(url, timeoutMs, {
    'User-Agent': 'anyplane',
    Accept: 'application/vnd.github+json',
  })) as { tag_name?: unknown } | null
  const tag = body && typeof body.tag_name === 'string' ? body.tag_name.replace(/^v/, '') : ''
  return parseSemver(tag) ? tag : null
}

/** native 渠道：镜像优先（CF 边缘，大陆稳定），GitHub API 直连兜底。失败语义与 npm 渠道一致（静默） */
export async function fetchNativeLatest(
  timeoutMs = FETCH_MS,
  fetchJson: (url: string, timeoutMs: number) => Promise<string | null> = fetchLatestJson,
): Promise<string | null> {
  return (await fetchJson(MIRROR_LATEST, timeoutMs)) ?? (await fetchJson(GITHUB_LATEST, timeoutMs))
}

export async function checkForUpdate(
  current: string,
  deps: {
    now?: number
    env?: NodeJS.ProcessEnv
    channel?: DistChannel
    fetchLatest?: () => Promise<string | null>
    loadState?: () => UpdateCheckState | undefined
    saveState?: (s: UpdateCheckState) => void
    warn?: (msg: string) => void
  } = {},
): Promise<void> {
  const env = deps.env ?? process.env
  if (shouldSkipUpdateCheck(env)) return
  const channel = deps.channel ?? distChannel()
  const now = deps.now ?? Date.now()
  const warn = deps.warn ?? ((msg) => log.warn(msg))
  const load = deps.loadState ?? (() => readJsonFile<UpdateCheckState>(statePath()))
  const save =
    deps.saveState ??
    ((s: UpdateCheckState) => {
      try {
        writeJsonFile(statePath(), s)
      } catch {
        /* 状态写失败不影响启动 */
      }
    })
  const fetchLatest = deps.fetchLatest ?? (channel === 'native' ? () => fetchNativeLatest() : fetchNpmLatest)

  const cached = load()
  if (cached?.latest && isNewerRelease(cached.latest, current)) {
    warn(updateHint(current, cached.latest, channel))
  }
  if (cached && now - cached.checkedAt < CHECK_EVERY_MS) return

  const latest = await fetchLatest()
  if (!latest) return
  save({ checkedAt: now, latest })
  if (isNewerRelease(latest, current) && latest !== cached?.latest) {
    warn(updateHint(current, latest, channel))
  }
}
