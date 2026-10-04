import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { pkgRoot } from './pkgRoot'
import { packageVersion } from './pkgVersion'

describe('packageVersion', () => {
  test('源码渠道与根 package.json 一致', () => {
    const pkg = JSON.parse(readFileSync(join(pkgRoot(), 'package.json'), 'utf8')) as {
      version: string
    }
    expect(packageVersion()).toBe(pkg.version)
  })
  // --define 注入分支（compile 产物）由 smoke-binary 的 version 断言覆盖——测试进程无法注入标识符
})
