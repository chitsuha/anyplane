import { describe, expect, test } from 'bun:test'
import { mapDlPath } from './_map'

describe('mapDlPath', () => {
  test('alias 资产 → latest/download，短缓存', () => {
    expect(mapDlPath(['anyplane-windows-x64.zip'])).toEqual({
      upstream: 'https://github.com/OneCuriousLearner/anyplane/releases/latest/download/anyplane-windows-x64.zip',
      cacheTtl: 60,
    })
    expect(mapDlPath(['anyplane-linux-x64.tar.gz'])?.cacheTtl).toBe(60)
  })

  test('版本化资产单段 → latest/download（每个 Release 都有全量资产）', () => {
    expect(mapDlPath(['anyplane-v0.3.2-windows-x64.zip'])?.upstream).toContain(
      'latest/download/anyplane-v0.3.2-windows-x64.zip',
    )
  })

  test('checksums.txt → latest/download，短缓存', () => {
    expect(mapDlPath(['checksums.txt'])).toEqual({
      upstream: 'https://github.com/OneCuriousLearner/anyplane/releases/latest/download/checksums.txt',
      cacheTtl: 60,
    })
  })

  test('版本路径 /dl/v<x.y.z>/<asset|checksums> → 对应 Release，immutable 长缓存', () => {
    expect(mapDlPath(['v0.3.2', 'anyplane-v0.3.2-linux-x64.tar.gz'])).toEqual({
      upstream:
        'https://github.com/OneCuriousLearner/anyplane/releases/download/v0.3.2/anyplane-v0.3.2-linux-x64.tar.gz',
      cacheTtl: 86400,
    })
    expect(mapDlPath(['v0.3.2', 'checksums.txt'])).toEqual({
      upstream: 'https://github.com/OneCuriousLearner/anyplane/releases/download/v0.3.2/checksums.txt',
      cacheTtl: 86400,
    })
  })

  test('/dl/api/latest → GitHub releases API（版本检测镜像）', () => {
    expect(mapDlPath(['api', 'latest'])).toEqual({
      upstream: 'https://api.github.com/repos/OneCuriousLearner/anyplane/releases/latest',
      cacheTtl: 60,
    })
  })

  test('白名单外一律 404：任意文件/遍历/多余段/非本仓路径', () => {
    expect(mapDlPath(['evil.exe'])).toBeNull()
    expect(mapDlPath(['anyplane-macos-arm64.zip'])).toBeNull()
    expect(mapDlPath(['..', 'etc', 'passwd'])).toBeNull()
    expect(mapDlPath(['v0.3.2', 'evil.exe'])).toBeNull()
    expect(mapDlPath(['v0.3.2', 'anyplane-v0.3.2-windows-x64.zip', 'extra'])).toBeNull()
    expect(mapDlPath(['api'])).toBeNull()
    expect(mapDlPath([])).toBeNull()
  })
})
