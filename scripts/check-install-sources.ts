// 下载链路一致性闸（check:install-sources）：镜像路由形状 / 资产命名 / 镜像优先顺序
// 这套策略被四种运行时各抄一份，无法共享 import，本闸是唯一把它们钉在一起的机制：
//   ① functions/dl/_map.ts      —— 镜像白名单（认哪些文件名/路径）
//   ② scripts/build-binary.ts   —— CI 产物命名（产出什么文件名）
//   ③ site/install.sh / install.ps1 —— 用户侧拼 URL 下载（镜像优先、GitHub 兜底）
//   ④ server/src/updateCheck.ts —— 版本检测（镜像优先、GitHub 兜底）
//   ⑤ .github/workflows/release.yml —— 发布侧聚合（checksums-*.txt → 发布的 checksums.txt）
// 漂移的凶险在于静默：白名单不认新资产返回 404，和「版本不存在」长得一样；
// updateCheck 失败语义本就是静默降级——每层容错都把不一致的信号吃掉，只剩线上用户装不上。
//
// POLICY 是这套策略的正本（矩阵本身没有别的可读来源，借本闸承载）。改下载链路任何一处
// （加平台/架构、改镜像路由、改命名），必须同步其余各处并更新 POLICY——本闸红就是在提醒这件事。
//
// 校验方式：②③④⑤ 做精确字符串断言（片段即策略，顺序写在同一字面量里）；
// ① 直接 import mapDlPath 做功能探测（真实调用白名单，比对期望 upstream——字符串长得像
// 但语义跑偏也拦得住）。纯函数部分就近单测（check-install-sources.test.ts）。

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mapDlPath } from '../functions/dl/_map'

// ---------- 策略正本 ----------

const POLICY = {
  mirrorBase: 'https://anyplane.run/dl',
  repo: 'OneCuriousLearner/anyplane',
  targets: [
    { platformArch: 'windows-x64', ext: 'zip' },
    { platformArch: 'linux-x64', ext: 'tar.gz' },
  ],
} as const

const ghReleases = `https://github.com/${POLICY.repo}/releases`
const ghApiLatest = `https://api.github.com/repos/${POLICY.repo}/releases/latest`
const aliasName = (t: (typeof POLICY.targets)[number]) => `anyplane-${t.platformArch}.${t.ext}`
const versionedName = (t: (typeof POLICY.targets)[number], v: string) => `anyplane-v${v}-${t.platformArch}.${t.ext}`

// ---------- 各文件断言（纯函数，入参为文件内容，返回问题清单） ----------

function missing(src: string, needles: Array<{ desc: string; text: string }>): string[] {
  return needles.filter((n) => !src.includes(n.text)).map((n) => `缺少「${n.desc}」期望片段：${n.text}`)
}

export function checkInstallSh(src: string): string[] {
  return missing(src, [
    { desc: 'linux 别名资产名', text: 'PKG_NAME=anyplane-linux-x64.tar.gz' },
    { desc: 'linux 版本化资产名', text: 'PKG_NAME="anyplane-v$VERSION-linux-x64.tar.gz"' },
    { desc: 'checksums 拉取（发布侧聚合文件名契约）', text: 'fetch "$base/checksums.txt"' },
    {
      desc: 'latest 源顺序（镜像优先，同一字面量内）',
      text: `BASES="${POLICY.mirrorBase} ${ghReleases}/latest/download"`,
    },
    {
      desc: '版本路径源顺序（镜像优先）',
      text: `BASES="${POLICY.mirrorBase}/v$VERSION ${ghReleases}/download/v$VERSION"`,
    },
  ])
}

export function checkInstallPs1(src: string): string[] {
  return missing(src, [
    { desc: 'windows 别名资产名', text: "$zipName = 'anyplane-windows-x64.zip'" },
    { desc: 'windows 版本化资产名', text: '$zipName = "anyplane-v$Version-windows-x64.zip"' },
    { desc: 'checksums 拉取（发布侧聚合文件名契约）', text: 'Invoke-WebRequest -Uri "$base/checksums.txt"' },
    {
      desc: 'latest 源顺序（镜像优先，同一数组字面量内）',
      text: `$bases = @('${POLICY.mirrorBase}', '${ghReleases}/latest/download')`,
    },
    {
      desc: '版本路径源顺序（镜像优先）',
      text: `$bases = @("${POLICY.mirrorBase}/v$Version", "${ghReleases}/download/v$Version")`,
    },
  ])
}

export function checkUpdateCheck(src: string): string[] {
  return missing(src, [
    { desc: '镜像版本检测端点', text: `const MIRROR_LATEST = '${POLICY.mirrorBase}/api/latest'` },
    { desc: 'GitHub 版本检测端点', text: `const GITHUB_LATEST = '${ghApiLatest}'` },
    {
      desc: '版本检测回退顺序（镜像优先）',
      text: '(await fetchJson(MIRROR_LATEST, timeoutMs)) ?? (await fetchJson(GITHUB_LATEST, timeoutMs))',
    },
  ])
}

export function checkBuildBinary(src: string): string[] {
  const problems = missing(src, [
    { desc: '版本化产物命名模板', text: '`anyplane-v${version}-${platformArch}.${ext}`' },
    { desc: '别名产物命名模板', text: '`anyplane-${platformArch}.${ext}`' },
    { desc: '扩展名映射（win→zip / 其余→tar.gz）', text: "const ext = isWin ? 'zip' : 'tar.gz'" },
    { desc: 'per-target checksums 命名（release.yml 的 cat glob 与之配对）', text: '`checksums-${platformArch}.txt`' },
  ])
  // target 白名单正则必须认 POLICY 里的每个 platformArch（允许它是超集——arm64 属「可构建未发布」）
  const m = src.match(/\/\^bun-\(([^)]+)\)-\(([^)]+)\)\$\//)
  if (!m) {
    problems.push('缺少「target 白名单正则」期望形态：/^bun-(os…)-(arch…)$/')
  } else {
    const re = new RegExp(`^bun-(${m[1]})-(${m[2]})$`)
    for (const t of POLICY.targets) {
      if (!re.test(`bun-${t.platformArch}`)) problems.push(`target 白名单不认 POLICY 平台：bun-${t.platformArch}`)
    }
  }
  return problems
}

/** 发布侧聚合：cat 的 glob 与 build-binary 的 per-target 命名配对，输出名 checksums.txt 是
 *  安装脚本与镜像白名单共同依赖的发布契约 */
export function checkReleaseYml(src: string): string[] {
  return missing(src, [
    { desc: 'checksums 聚合（glob 配对 + 发布文件名）', text: 'cat dist/checksums-*.txt > dist/checksums.txt' },
  ])
}

/** 镜像白名单功能探测：POLICY 派生的每条路由都必须映射到期望的 GitHub upstream */
export function checkMirror(): string[] {
  const problems: string[] = []
  const probe = '9.9.9' // 探测用占位版本，只需形状合法
  const expect = (segments: string[], upstream: string, desc: string) => {
    const got = mapDlPath(segments)
    if (got?.upstream !== upstream) {
      problems.push(`镜像路由「${desc}」upstream 不符：期望 ${upstream}，实际 ${got?.upstream ?? '(404)'}`)
    }
  }
  for (const t of POLICY.targets) {
    expect([aliasName(t)], `${ghReleases}/latest/download/${aliasName(t)}`, `/${aliasName(t)}`)
    expect(
      [`v${probe}`, versionedName(t, probe)],
      `${ghReleases}/download/v${probe}/${versionedName(t, probe)}`,
      `/v${probe}/${versionedName(t, probe)}`,
    )
  }
  expect(['checksums.txt'], `${ghReleases}/latest/download/checksums.txt`, '/checksums.txt')
  expect([`v${probe}`, 'checksums.txt'], `${ghReleases}/download/v${probe}/checksums.txt`, `/v${probe}/checksums.txt`)
  expect(['api', 'latest'], ghApiLatest, '/api/latest')
  return problems
}

// ---------- main ----------

if (import.meta.main) {
  const root = import.meta.dir.replace(/[/\\][^/\\]+$/, '')
  const files: Array<{ path: string; check: (src: string) => string[] }> = [
    { path: 'site/install.sh', check: checkInstallSh },
    { path: 'site/install.ps1', check: checkInstallPs1 },
    { path: 'server/src/updateCheck.ts', check: checkUpdateCheck },
    { path: 'scripts/build-binary.ts', check: checkBuildBinary },
    { path: '.github/workflows/release.yml', check: checkReleaseYml },
  ]
  const all: string[] = []
  for (const f of files) {
    for (const p of f.check(readFileSync(join(root, f.path), 'utf8'))) all.push(`${f.path}: ${p}`)
  }
  for (const p of checkMirror()) all.push(`functions/dl/_map.ts: ${p}`)

  if (all.length > 0) {
    console.error(`[check-install-sources] 下载链路策略漂移（${all.length} 处）：`)
    for (const p of all) console.error(`  ${p}`)
    console.error('[check-install-sources] 策略正本在本脚本 POLICY；改下载链路任一处须同步镜像白名单/构建命名/安装脚本/版本检测/发布聚合并更新 POLICY。')
    process.exit(1)
  }
  console.log('[check-install-sources] 镜像路由 / 资产命名 / 源顺序 / checksums 契约 各处一致。')
}
