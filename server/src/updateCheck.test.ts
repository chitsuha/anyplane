import { describe, expect, test } from 'bun:test'
import {
  checkForUpdate,
  fetchNativeLatest,
  isNewerRelease,
  parseSemver,
  shouldSkipUpdateCheck,
  updateHint,
} from './updateCheck'

describe('parseSemver / isNewerRelease', () => {
  test('只认 x.y.z', () => {
    expect(parseSemver('1.2.3')).toEqual([1, 2, 3])
    expect(parseSemver('1.0.0-beta')).toBeNull()
    expect(parseSemver('latest')).toBeNull()
  })

  test('严格新于才提醒，同版本或旧版本不提醒', () => {
    expect(isNewerRelease('1.2.4', '1.2.3')).toBe(true)
    expect(isNewerRelease('2.0.0', '1.9.9')).toBe(true)
    expect(isNewerRelease('1.2.3', '1.2.3')).toBe(false)
    expect(isNewerRelease('1.2.3', '1.2.4')).toBe(false)
    expect(isNewerRelease('not-a-version', '1.2.3')).toBe(false)
  })
})

describe('updateHint', () => {
  test('npm 渠道：文案带当前/最新版本，刷新命令钉 @latest 不钉具体号', () => {
    const msg = updateHint('1.2.3', '1.4.0', 'npm')
    expect(msg).toContain('1.2.3')
    expect(msg).toContain('1.4.0')
    expect(msg).toContain('bunx anyplane@latest')
    expect(msg).not.toContain('anyplane@1.4.0')
  })

  test('native 渠道：按平台给安装脚本命令（jsDelivr 分发），不提 bunx', () => {
    const win = updateHint('1.2.3', '1.4.0', 'native', 'win32')
    expect(win).toContain('install.ps1')
    expect(win).toContain('cdn.jsdelivr.net')
    expect(win).not.toContain('bunx')
    const linux = updateHint('1.2.3', '1.4.0', 'native', 'linux')
    expect(linux).toContain('install.sh')
    expect(linux).not.toContain('bunx')
  })

  test('native 渠道 darwin：无安装脚本渠道，指 Releases 页', () => {
    const mac = updateHint('1.2.3', '1.4.0', 'native', 'darwin')
    expect(mac).toContain('releases/latest')
    expect(mac).not.toContain('install.sh')
    expect(mac).not.toContain('bunx')
  })
})

describe('fetchNativeLatest（镜像优先）', () => {
  test('镜像命中则直连不被调用', async () => {
    const calls: string[] = []
    const v = await fetchNativeLatest(1000, async (url) => {
      calls.push(url)
      return '0.3.2'
    })
    expect(v).toBe('0.3.2')
    expect(calls).toEqual(['https://anyplane.run/dl/api/latest'])
  })

  test('镜像失败回退 GitHub 直连；全灭返回 null', async () => {
    const calls: string[] = []
    const v = await fetchNativeLatest(1000, async (url) => {
      calls.push(url)
      return url.includes('anyplane.run') ? null : '0.3.2'
    })
    expect(v).toBe('0.3.2')
    expect(calls).toEqual([
      'https://anyplane.run/dl/api/latest',
      'https://api.github.com/repos/OneCuriousLearner/anyplane/releases/latest',
    ])
    expect(await fetchNativeLatest(1000, async () => null)).toBeNull()
  })
})

describe('shouldSkipUpdateCheck', () => {
  test('CI 与显式关闭跳过', () => {
    expect(shouldSkipUpdateCheck({ CI: 'true' })).toBe(true)
    expect(shouldSkipUpdateCheck({ ANYPLANE_NO_UPDATE_CHECK: '1' })).toBe(true)
    expect(shouldSkipUpdateCheck({})).toBe(false)
  })
})

describe('checkForUpdate', () => {
  test('latest 更新则提醒，并写入状态', async () => {
    const saved: unknown[] = []
    const warns: string[] = []
    await checkForUpdate('1.2.3', {
      now: 1_000,
      env: {},
      channel: 'npm',
      fetchLatest: async () => '1.2.4',
      loadState: () => undefined,
      saveState: (s) => saved.push(s),
      warn: (m) => warns.push(m),
    })
    expect(warns).toHaveLength(1)
    expect(warns[0]).toContain('bunx anyplane@latest')
    expect(saved).toEqual([{ checkedAt: 1_000, latest: '1.2.4' }])
  })

  test('native 渠道：提醒文案给安装脚本而非 bunx', async () => {
    const warns: string[] = []
    await checkForUpdate('1.2.3', {
      now: 1_000,
      env: {},
      channel: 'native',
      fetchLatest: async () => '1.2.4',
      loadState: () => undefined,
      saveState: () => {},
      warn: (m) => warns.push(m),
    })
    expect(warns).toHaveLength(1)
    expect(warns[0]).toMatch(/install\.(ps1|sh)/)
    expect(warns[0]).not.toContain('bunx')
  })

  test('TTL 内不打 registry，但缓存已落后则每次都提醒', async () => {
    let fetched = 0
    const warns: string[] = []
    await checkForUpdate('1.2.3', {
      now: 10_000,
      env: {},
      channel: 'npm',
      fetchLatest: async () => {
        fetched++
        return '9.9.9'
      },
      loadState: () => ({ checkedAt: 9_000, latest: '1.2.4' }),
      saveState: () => {
        throw new Error('TTL 内不该写')
      },
      warn: (m) => warns.push(m),
    })
    expect(fetched).toBe(0)
    expect(warns).toHaveLength(1)
    expect(warns[0]).toContain('1.2.4')
  })

  test('已是 latest 不提醒；网络失败静默', async () => {
    const warns: string[] = []
    await checkForUpdate('1.2.4', {
      now: 1,
      env: {},
      channel: 'npm',
      fetchLatest: async () => '1.2.4',
      loadState: () => undefined,
      saveState: () => {},
      warn: (m) => warns.push(m),
    })
    await checkForUpdate('1.2.3', {
      now: 1,
      env: {},
      channel: 'npm',
      fetchLatest: async () => null,
      loadState: () => undefined,
      saveState: () => {
        throw new Error('失败不该写')
      },
      warn: (m) => warns.push(m),
    })
    expect(warns).toEqual([])
  })

  test('CI 整段跳过', async () => {
    let fetched = 0
    await checkForUpdate('1.2.3', {
      env: { CI: '1' },
      channel: 'npm',
      fetchLatest: async () => {
        fetched++
        return '1.2.4'
      },
      warn: () => {
        throw new Error('CI 不该提醒')
      },
    })
    expect(fetched).toBe(0)
  })
})
