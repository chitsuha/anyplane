// 包内只读资产（web/dist、package.json）的定位锚点——包根。
// 源码 / npm 包：本文件位于 server/src/，包根 = 上两级。
// bun build --compile 产物：所有模块的 import.meta.dir 被拍平为嵌入 FS 根（$bunfs/root），
// --asset 嵌入的目录按 basename 挂在根下（web/dist → $bunfs/root/web/dist），包根即 import.meta.dir。
//（2026-10-04 spike 实测：compile 后不存在 server/src 层级，用 '../..' 会逃逸出虚拟根；
//  嵌入资产经 existsSync / readFileSync / Bun.file 均可正常读。）
// 消费方：index.ts（静态托管）、cli/anyplane.ts（dist 前置检查）、pkgVersion、config、portTakeover。
// 新增包内资产读取一律走这里，禁止再写 import.meta.dir 相对路径。

import { resolve } from 'node:path'

/** 是否运行在 bun build --compile 的单文件产物中（native 分发渠道的官方判据）。
 *  @types/bun ^1.3 尚未声明该字段（运行时已实测存在，Bun 1.4.0 起），故收窄断言。 */
export function isStandaloneBinary(): boolean {
  return (Bun as unknown as { isStandaloneExecutable?: boolean }).isStandaloneExecutable === true
}

export function pkgRoot(): string {
  return isStandaloneBinary() ? import.meta.dir : resolve(import.meta.dir, '..', '..')
}

/** 端口接管「自己人」判定的 ownExe（portTakeover.sameInstallExe 的第二参）：
 *  standalone 产物 = 本进程 exe；源码/测试恒 null（exe 分支关闭）。
 *  必须走这里取——源码态直接传 process.execPath 的话那是 bun 本体，
 *  exe 全等会把一切 bun 进程误判成自己人并接管杀掉。
 *  消费方：index.ts（server 接管）、scripts/gateway.ts（网关 --replace）。 */
export function standaloneOwnExe(): string | null {
  return isStandaloneBinary() ? process.execPath : null
}
