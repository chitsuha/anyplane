// /dl/* 到上游 GitHub 的映射（纯函数，_map.test.ts 覆盖）。白名单即安全边界：
// 只代理本仓 Release 命名空间内固定形态的资产，防 anyplane.run 被当开放代理滥用。

const RELEASES = 'https://github.com/OneCuriousLearner/anyplane/releases'
const API_LATEST = 'https://api.github.com/repos/OneCuriousLearner/anyplane/releases/latest'

const ASSET = /^anyplane(?:-v\d+\.\d+\.\d+)?-(?:windows|linux)-x64\.(?:zip|tar\.gz)$/
const VERSION = /^v\d+\.\d+\.\d+$/

export interface DlMapping {
  upstream: string
  /** 边缘与下游缓存秒数：版本化资产 immutable 长缓存；alias/checksums/api 短缓存 */
  cacheTtl: number
}

export function mapDlPath(segments: string[]): DlMapping | null {
  if (segments.length === 1) {
    const [name] = segments
    // alias 资产（anyplane-windows-x64.zip）与版本化名（anyplane-v0.3.2-…）同走
    // latest/download——版本化名在每个 Release 都存在，60s 短缓存统一兜底
    if (name === 'checksums.txt' || ASSET.test(name)) {
      return { upstream: `${RELEASES}/latest/download/${name}`, cacheTtl: 60 }
    }
    return null
  }
  if (segments.length === 2 && segments[0] === 'api' && segments[1] === 'latest') {
    return { upstream: API_LATEST, cacheTtl: 60 }
  }
  if (segments.length === 2 && VERSION.test(segments[0])) {
    // 版本路径的资产与 checksums（install -Version 的校验链）长缓存
    if (ASSET.test(segments[1]) || segments[1] === 'checksums.txt') {
      return {
        upstream: `${RELEASES}/download/${segments[0]}/${segments[1]}`,
        cacheTtl: 86400,
      }
    }
    return null
  }
  return null
}
