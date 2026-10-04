# Bun `--compile` 单文件产物行为实测（Bun 1.4.0，Windows x64）

2026-10-04，为原生分发渠道（`bun build --compile`）做的 spike。官方文档：
<https://bun.sh/docs/bundler/executables>。以下均为本机实测结论（探针程序验证，非文档转述）；
升级 Bun 构建工具链后应重跑 `scripts/build-binary.ts` + `scripts/smoke-binary.ts` 复核。

## import.meta.dir 被拍平

- compile 产物内**所有模块**（入口与子模块一致）的 `import.meta.dir` 恒为嵌入 FS 根
  （Windows 形如 `B:\~BUN\root`），**不保留源码目录层级**。
- 因此源码里 `resolve(import.meta.dir, '../../web/dist')` 一类相对路径全部失效：
  `../..` 会逃逸出虚拟根（`B:\~BUN\root` + `../..` → `B:\`）。
- 消费方正本：`server/src/pkgRoot.ts`（standalone → import.meta.dir；源码/npm → 上两级）。

## --asset 嵌入

- `--asset <dir>` 按 **basename** 挂载在嵌入根下，目录内部树保留：
  `--asset ./.staging/asset/web` → `$bunfs/root/web/dist/...`。
- 嵌入文件用普通 fs API 可读：`existsSync` / `readFileSync` / `Bun.file`（含 Response serve）均实测通过。
- 未嵌入路径（如 `$bunfs/root/package.json`）existsSync=false，不抛异常。

## autoload 污染（必须关）

- compile 产物默认 autoload **cwd 下的 .env 与 bunfig.toml**：实测 scratch 目录的
  `.env`（ANYPLANE_PORT=17999）与 bunfig `preload` 均漏进进程。
- 修复：`--no-compile-autoload-dotenv --no-compile-autoload-bunfig`（已固化进 build-binary.ts）。

## 其他实测点

- `Bun.isStandaloneExecutable`：产物内 true、源码态 false。注意 **@types/bun ^1.3 未声明该字段**
  （类型层面不存在，运行时存在），消费走 pkgRoot.ts 的收窄断言。
- 字面量动态 import（`await import('../server/src/index.ts')`、`await import('qrcode')`）正常打包，
  运行时动态语义保留（子命令按需加载）。qrcode terminal 输出实测正常。
- `process.execPath` 指向产物 exe 自身。
- 体积：Bun 1.4.0 + anyplane 全量 ≈ 89.7MB（`--minify` 只压代码不压运行时），zip deflate 后 ≈ 40.3MB。
- 打包工具坑：Git Bash 的 `tar` 是 GNU tar（`-a` 对 .zip 产出**裸 tar 改名**，Expand-Archive 打不开）；
  Windows 系统 bsdtar 的 zip writer 默认 STORE 不压缩，且把 `-f D:\...` 的盘符冒号误解析为远程主机。
  结论：Windows 打包走 `Compress-Archive`，Linux 走 GNU `tar -czf`（已在 build-binary.ts 固化）。
