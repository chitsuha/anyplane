// anyplane.run/dl — GitHub Release 附件与版本检测端点的 Cloudflare 反代镜像。
// 存在理由：大陆直连 GitHub 通断交替（2026-10-04 实测），而 Cloudflare 边缘可达性稳定。
// 流式透传（不 302——302 等于把用户踢回 GitHub 直连）；路径白名单见 _map.ts。
// 文件名 [[path]].ts 是 Pages Functions 的 catch-all 路由约定；_ 前缀文件不进路由。

import { mapDlPath } from './_map'

// 最小 Pages Functions 类型：site/ 无 workers-types 依赖基建，本地声明够用
interface PagesContext {
  request: Request
  params: { path?: string | string[] }
}

function passthroughHeaders(upstream: Response, cacheTtl: number): Headers {
  const h = new Headers()
  // content-disposition 必须透传：GitHub 资产带 attachment——丢了浏览器手直下会内联渲染原始字节
  for (const k of ['content-type', 'content-length', 'content-disposition', 'etag', 'last-modified']) {
    const v = upstream.headers.get(k)
    if (v) h.set(k, v)
  }
  h.set('cache-control', `public, max-age=${cacheTtl}, s-maxage=${cacheTtl}`)
  return h
}

export async function onRequest(ctx: PagesContext): Promise<Response> {
  if (ctx.request.method !== 'GET' && ctx.request.method !== 'HEAD') {
    return new Response('method not allowed', { status: 405 })
  }
  const raw = ctx.params.path ?? []
  const segments = (Array.isArray(raw) ? raw : [raw]).filter((s) => s.length > 0)
  const mapped = mapDlPath(segments)
  if (!mapped) return new Response('not found', { status: 404 })

  const headers: Record<string, string> = { 'User-Agent': 'anyplane-dl-mirror (+https://anyplane.run)' }
  // 条件请求转发：我们透传了 etag/last-modified，就得兑现 revalidation 语义（304 免重传）
  const inm = ctx.request.headers.get('if-none-match')
  if (inm) headers['If-None-Match'] = inm
  const ims = ctx.request.headers.get('if-modified-since')
  if (ims) headers['If-Modified-Since'] = ims

  // method 透传：HEAD 探测上游也走 HEAD——否则每次 curl -I 都白拉一遍完整资产（40MB 级）
  const init: RequestInit = { method: ctx.request.method, headers, redirect: 'follow' }
  // cf 是 Cloudflare 的边缘缓存扩展字段，标准 RequestInit 类型没有，收窄断言挂上
  ;(init as { cf?: unknown }).cf = { cacheTtl: mapped.cacheTtl, cacheEverything: true }

  let upstream: Response
  try {
    upstream = await fetch(mapped.upstream, init)
  } catch {
    return new Response('upstream unreachable', { status: 502 })
  }
  if (upstream.status === 304) {
    return new Response(null, { status: 304, headers: passthroughHeaders(upstream, mapped.cacheTtl) })
  }
  if (upstream.status === 404) return new Response('not found', { status: 404 })
  if (!upstream.ok) return new Response(`upstream error: ${upstream.status}`, { status: 502 })

  return new Response(ctx.request.method === 'HEAD' ? null : upstream.body, {
    status: 200,
    headers: passthroughHeaders(upstream, mapped.cacheTtl),
  })
}
