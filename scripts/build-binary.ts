// 原生二进制构建（bun build --compile）：发版 CI（release.yml binaries job）与本机验证共用。
// 无状态：只产当期产物（packaging/out/），不记基线。
//
// 用法：
//   bun scripts/build-binary.ts --target bun-windows-x64 [--version x.y.z] [--outdir packaging/out] [--include packaging/anyplane.ico]
//
// 关键构建决策（2026-10-04 spike 实测，见 docs/research/2026-10-04-bun-compile-standalone.md）：
// - compile 后所有模块 import.meta.dir 拍平为 $bunfs/root，web/dist 经 --asset 按 basename
//   嵌入根下（./.staging/asset/web → $bunfs/root/web/dist），与 pkgRoot() 的 standalone 解析对齐；
// - 版本号经 --define __ANYPLANE_VERSION__ 注入（server/src/pkgVersion.ts 的 typeof 守卫消费）；
// - compile 产物默认 autoload cwd 的 .env / bunfig.toml——实测污染进程（scratch 的
//   ANYPLANE_PORT / preload 标记均漏入），必须 --no-compile-autoload-* 关掉。

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { parseSemver } from '../server/src/updateCheck'

export {}

// import.meta.dir 是 scripts/ 自身，仓库根是其上一级
const root = import.meta.dir.replace(/[/\\][^/\\]+$/, '')

function argValue(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? (process.argv[i + 1] ?? null) : null
}

function fail(msg: string): never {
  console.error(`[build-binary] ${msg}`)
  process.exit(1)
}

const target = argValue('target') ?? fail('缺少 --target（bun-windows-x64 / bun-linux-x64）')
if (!/^bun-(windows|linux|darwin)-(x64|arm64)(-.+)?$/.test(target)) fail(`未知 target：${target}`)

const version =
  argValue('version') ??
  (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version?: string }).version
if (!version || !parseSemver(version)) fail(`版本号不是 x.y.z：${version}`)

const outdir = resolve(root, argValue('outdir') ?? 'packaging/out')
const include = argValue('include')

if (!existsSync(join(root, 'web', 'dist', 'index.html'))) {
  fail('缺少 web/dist（前端未构建）——先执行 bun run build')
}

// staging：asset/web 供 --asset 嵌入（basename 必须是 web）；pkg/ 是压缩包内容根
const staging = join(root, '.staging')
rmSync(staging, { recursive: true, force: true })
mkdirSync(join(staging, 'asset', 'web'), { recursive: true })
cpSync(join(root, 'web', 'dist'), join(staging, 'asset', 'web', 'dist'), { recursive: true })
const pkgDir = join(staging, 'pkg')
mkdirSync(pkgDir, { recursive: true })

const isWin = target.startsWith('bun-windows')
const exePath = join(pkgDir, isWin ? 'anyplane.exe' : 'anyplane')

console.log(`[build-binary] compile ${target} v${version} …`)
const build = spawnSync(
  process.execPath,
  [
    'build',
    'cli/anyplane.ts',
    '--compile',
    '--minify',
    '--asset',
    './.staging/asset/web',
    '--no-compile-autoload-dotenv',
    '--no-compile-autoload-bunfig',
    '--define',
    `__ANYPLANE_VERSION__="${version}"`,
    `--target=${target}`,
    '--outfile',
    exePath,
  ],
  { cwd: root, stdio: 'inherit' },
)
if (build.status !== 0) fail(`bun build --compile 失败（exit ${build.status}）`)

if (include) copyFileSync(resolve(root, include), join(pkgDir, basename(include)))

// 打包：zip（Windows）/ tar.gz（Linux）。产物带版本号 + 无版本号别名
//（别名供 install 脚本走 releases/latest/download/ 直取，免 API 解析）。
// 不用 tar 产 zip：Git Bash 的 tar 是 GNU tar（-a 产的是裸 tar 改名 .zip），系统 bsdtar 的
// zip writer 默认 STORE 不压缩——Windows 统一走 Compress-Archive，Linux 统一 GNU tar -czf。
const platformArch = target.replace(/^bun-/, '')
mkdirSync(outdir, { recursive: true })
const ext = isWin ? 'zip' : 'tar.gz'
const versionedName = `anyplane-v${version}-${platformArch}.${ext}`
const versioned = join(outdir, versionedName)
if (isWin) {
  const psq = (s: string) => `'${s.replace(/'/g, "''")}'`
  const zip = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Compress-Archive -Path ${psq(join(pkgDir, '*'))} -DestinationPath ${psq(versioned)} -CompressionLevel Optimal -Force`,
    ],
    { stdio: 'inherit' },
  )
  if (zip.status !== 0) fail(`Compress-Archive 失败（exit ${zip.status}）`)
} else {
  const tar = spawnSync('tar', ['-czf', versionedName, '-C', pkgDir, '.'], { cwd: outdir, stdio: 'inherit' })
  if (tar.status !== 0) fail(`tar 打包失败（exit ${tar.status}）`)
}
const alias = join(outdir, `anyplane-${platformArch}.${ext}`)
copyFileSync(versioned, alias)

// sha256sum -c 兼容的校验和（本 tar 包内的两个文件）
function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}
const lines = [versioned, alias].map((p) => `${sha256(p)}  ${basename(p)}`)
writeFileSync(join(outdir, 'checksums.txt'), `${lines.join('\n')}\n`)

for (const l of lines) console.log(`[build-binary] ${l}`)
console.log(`[build-binary] 产物在 ${outdir}`)
