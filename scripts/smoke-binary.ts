// 二进制冒烟：version 断言 → start 起服务 → GET / 断言嵌入前端 → /assets 资源与 SPA 回退。
// release CI（binaries job）与本机验证共用同一份，防两处漂移。
//
// 用法：bun scripts/smoke-binary.ts --exe <path> [--version x.y.z] [--port 17487]

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export {}

function argValue(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? (process.argv[i + 1] ?? null) : null
}

function fail(msg: string): never {
  console.error(`[smoke] FAIL: ${msg}`)
  process.exit(1)
}

// 绝对化：spawn 带 cwd=scratch，相对 exe 会按 scratch 解析
const exe = resolve(argValue('exe') ?? fail('缺少 --exe'))
// CI 直接传 tag 名（v0.4.0），剥 v 前缀再断言
const expectVersion = argValue('version')?.replace(/^v/, '')
const port = Number(argValue('port') ?? 17487)
const base = `http://127.0.0.1:${port}`

// 1. version 子命令（--define 注入链路的直接断言）
if (expectVersion) {
  const v = Bun.spawnSync([exe, 'version'], { stdout: 'pipe', stderr: 'pipe' })
  const out = v.stdout.toString().trim()
  if (v.exitCode !== 0) fail(`version 退出码 ${v.exitCode}：${v.stderr.toString().slice(0, 200)}`)
  if (!out.includes(expectVersion)) fail(`version 输出 ${JSON.stringify(out)} 不含 ${expectVersion}`)
  console.log(`[smoke] version ok: ${out}`)
}

// 2. start：隔离 cwd 与 HOME（防仓库根 cwd、~/.anyplane/config.json 的 host/token 等字段干扰断言——
//    配置候选是「首个存在者优先」，光换 cwd 防不住 home 级配置；Bun 的 homedir 在 Windows 读
//    USERPROFILE、POSIX 读 HOME，两个都覆盖）
const scratch = mkdtempSync(join(tmpdir(), 'anyplane-smoke-'))
const server = Bun.spawn([exe, 'start', '--no-open'], {
  cwd: scratch,
  env: {
    ...process.env,
    HOME: scratch,
    USERPROFILE: scratch,
    ANYPLANE_PORT: String(port),
    ANYPLANE_NO_UPDATE_CHECK: '1',
    CI: 'true',
  },
  stdout: 'pipe',
  stderr: 'pipe',
})

try {
  // 3. 轮询首页（10s 超时），断言嵌入的 index.html 真实内容
  let html: string | null = null
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/`)
      if (res.ok) {
        html = await res.text()
        break
      }
    } catch {}
    await Bun.sleep(200)
  }
  if (html === null) fail('10s 内首页不可用（start 未起来或端口不对）')
  if (!html.includes('<div id="root">')) fail('首页不含 <div id="root">——嵌入的 web/dist 没生效？')
  console.log('[smoke] GET / ok（嵌入 index.html 命中）')

  // 4. /assets/ 资源 200 + immutable 缓存头
  const asset = html.match(/assets\/index-[^"]+\.js/)?.[0]
  if (!asset) fail('index.html 里找不到 assets/index-*.js 引用')
  const assetRes = await fetch(`${base}/${asset}`)
  if (!assetRes.ok) fail(`/${asset} 返回 ${assetRes.status}`)
  if (!assetRes.headers.get('cache-control')?.includes('immutable')) {
    fail(`/${asset} 缺 immutable 缓存头：${assetRes.headers.get('cache-control')}`)
  }
  console.log('[smoke] /assets/ ok（immutable 缓存头命中）')

  // 5. SPA 回退
  const spa = await fetch(`${base}/sessions/smoke-test`)
  if (!spa.ok || !(await spa.text()).includes('<div id="root">')) fail('SPA 回退未返回 index.html')
  console.log('[smoke] SPA 回退 ok')
} finally {
  // 正常 kill 的退出码各平台不一（Windows 常为 1），不据此判失败——断言只认 HTTP 层结果
  server.kill()
  await server.exited
  rmSync(scratch, { recursive: true, force: true })
}

console.log('[smoke] 全部通过')
