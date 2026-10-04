import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { isStandaloneBinary, pkgRoot } from './pkgRoot'

describe('pkgRoot', () => {
  test('源码/测试运行时指向仓库根（package.json 与 web/ 存在）', () => {
    expect(isStandaloneBinary()).toBe(false)
    expect(existsSync(join(pkgRoot(), 'package.json'))).toBe(true)
    expect(existsSync(join(pkgRoot(), 'web'))).toBe(true)
  })
  // standalone 分支（import.meta.dir = 嵌入 FS 根）由 scripts/smoke-binary.ts 在真实 exe 上覆盖
})
