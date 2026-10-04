// 根 package.json 的 version。启动横幅与更新检查共用，避免两处各读一次对不上。

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pkgRoot } from './pkgRoot'

export function packageVersion(): string {
  // bun build --compile 产物由构建期 --define 注入（scripts/build-binary.ts 从根 package.json 取值）；
  // 源码 / npm 渠道走读盘。typeof 守卫：未注入时标识符不存在，直接引用会 ReferenceError。
  if (typeof __ANYPLANE_VERSION__ !== 'undefined' && __ANYPLANE_VERSION__) return __ANYPLANE_VERSION__
  try {
    const raw = JSON.parse(readFileSync(resolve(pkgRoot(), 'package.json'), 'utf8')) as {
      version?: unknown
    }
    return typeof raw.version === 'string' && raw.version ? raw.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}
