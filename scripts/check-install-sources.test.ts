import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  checkBuildBinary,
  checkInstallPs1,
  checkInstallSh,
  checkMirror,
  checkReleaseYml,
  checkUpdateCheck,
} from './check-install-sources'

// import.meta.dir 是 scripts/ 自身，仓库根是其上一级
const root = import.meta.dir.replace(/[/\\][^/\\]+$/, '')
const src = (p: string) => readFileSync(join(root, p), 'utf8')

describe('check-install-sources（真实文件：零问题）', () => {
  test('五文件 + 镜像白名单全部通过', () => {
    expect(checkInstallSh(src('site/install.sh'))).toEqual([])
    expect(checkInstallPs1(src('site/install.ps1'))).toEqual([])
    expect(checkUpdateCheck(src('server/src/updateCheck.ts'))).toEqual([])
    expect(checkBuildBinary(src('scripts/build-binary.ts'))).toEqual([])
    expect(checkReleaseYml(src('.github/workflows/release.yml'))).toEqual([])
    expect(checkMirror()).toEqual([])
  })
})

describe('check-install-sources（漂移检出）', () => {
  test('install.sh 源顺序对调（GitHub 在前）被检出', () => {
    const tampered = src('site/install.sh').replace(
      'BASES="https://anyplane.run/dl https://',
      'BASES="https://github.com/x https://',
    )
    expect(checkInstallSh(tampered).length).toBeGreaterThan(0)
  })
  test('install.sh 资产名改动被检出', () => {
    const tampered = src('site/install.sh').replace('PKG_NAME=anyplane-linux-x64.tar.gz', 'PKG_NAME=anyplane-linux-arm64.tar.gz')
    expect(checkInstallSh(tampered).length).toBeGreaterThan(0)
  })
  test('install.ps1 版本路径源顺序对调被检出', () => {
    const tampered = src('site/install.ps1').replace(
      '$bases = @("https://anyplane.run/dl/v$Version", "https://',
      '$bases = @("https://github.com/x", "https://',
    )
    expect(checkInstallPs1(tampered).length).toBeGreaterThan(0)
  })
  test('updateCheck 回退顺序对调被检出', () => {
    const good = src('server/src/updateCheck.ts')
    const tampered = good.replace('fetchJson(MIRROR_LATEST, timeoutMs)) ?? (await fetchJson(GITHUB_LATEST', 'fetchJson(GITHUB_LATEST, timeoutMs)) ?? (await fetchJson(MIRROR_LATEST')
    expect(checkUpdateCheck(tampered).length).toBeGreaterThan(0)
  })
  test('build-binary 命名模板改动被检出', () => {
    const tampered = src('scripts/build-binary.ts').replace(
      'anyplane-v${version}-${platformArch}',
      'anyplane-v${version}-bin-${platformArch}',
    )
    expect(checkBuildBinary(tampered).length).toBeGreaterThan(0)
  })
  test('build-binary target 白名单剔掉 POLICY 平台被检出', () => {
    const tampered = src('scripts/build-binary.ts').replace('bun-(windows|linux)-(x64|arm64)', 'bun-(linux)-(x64)')
    expect(checkBuildBinary(tampered).some((p) => p.includes('bun-windows-x64'))).toBe(true)
  })
  test('checksums 契约：安装脚本拉取行改名被检出', () => {
    expect(checkInstallSh(src('site/install.sh').replace('fetch "$base/checksums.txt"', 'fetch "$base/SHA256SUMS"')).length).toBeGreaterThan(0)
    expect(
      checkInstallPs1(src('site/install.ps1').replace('Invoke-WebRequest -Uri "$base/checksums.txt"', 'Invoke-WebRequest -Uri "$base/SHA256SUMS"')).length,
    ).toBeGreaterThan(0)
  })
  test('checksums 契约：build-binary 产出名 / release.yml 聚合输出名改动被检出', () => {
    expect(
      checkBuildBinary(src('scripts/build-binary.ts').replace('`checksums-${platformArch}.txt`', '`SHA256SUMS-${platformArch}.txt`')).length,
    ).toBeGreaterThan(0)
    expect(
      checkReleaseYml(src('.github/workflows/release.yml').replace('> dist/checksums.txt', '> dist/SHA256SUMS.txt')).length,
    ).toBeGreaterThan(0)
  })
})
