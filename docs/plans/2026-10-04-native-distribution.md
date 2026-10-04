# 原生分发渠道实施方案（2026-10-04）

> 状态：**已完成**（2026-10-04 当日四棒 + 演练全落地）。本文归档为历史档案，不再更新；
> 长期规则以 releasing.md / configuration.md / release-notes/README.md 为准。

## 背景

anyplane 只能通过 `bunx anyplane` / `npx anyplane` 运行，要求预装 Bun/npm。目标：原生安装渠道——tag 发版时 CI 自动构建 Windows/Linux 单文件二进制（`bun build --compile`，内嵌 Bun 运行时与 web/dist），自动创建 GitHub Release，`irm | iex` / `curl | sh` 一行安装，零运行时依赖。

## 决策（与用户对齐，改动需回这里同步）

1. **CI 挂现有 `release.yml`**（tag v* 触发）：binaries 矩阵 job 与 npm publish 并行；release job `needs: [publish, binaries]` 双成功才建 Release。permissions `contents: read → write`。
2. **Release notes 人写**：bump 提交必须同 commit 带 `docs/release-notes/v<x.y.z>.md`（分节对标 v0.3.0：新功能/修复/安全/其他，空节删）；CI `--notes-file` 消费，缺失 fail fast；不用 `--generate-notes`，不做 Full Changelog 链接。releasing.md 版本史保留一行简报作索引。
3. **多渠道共存只提示不清理**：install 脚本检测 `~/.bun/bin/anyplane*` / npm 全局目录，打印精确卸载命令；bunx/npx 缓存无害不提醒。
4. **Linux 零 sudo**：只装 `~/.local/bin`；`--service` 可选 systemd --user 单元；不做 deb/rpm。
5. **Windows**：装 `%LOCALAPPDATA%\Programs\anyplane\` + 用户 PATH（幂等）+ 开始菜单/桌面快捷方式（`packaging/anyplane.ico` 随 zip）；SHA256 校验；不做 NSIS；SmartScreen 提示如实写文档，签名 TODO。
6. **更新**：渠道识别 `Bun.isStandaloneExecutable`；native → GitHub Releases latest API，npm → registry；只提醒不自动更新；`anyplane update` TODO（设计结论：Windows exe 运行中锁定，需 detached 替换脚本）。
7. **安装脚本分发走 jsDelivr**（大陆可访问性）：`https://cdn.jsdelivr.net/gh/OneCuriousLearner/anyplane@master/scripts/install.ps1`；二进制本体仍从 GitHub Releases 下载（镜像 TODO）。
8. **Bun 钉版分渠道**：binaries job **钉 1.4.0**（与本地开发基线一致；产物内嵌运行时=构建机版本，钉住才可复现）；publish job 与 ci.yml 不钉作上游哨兵。releasing.md 留一句并标注「后续更新 bun 版本时再议」。
9. **资源定位单套逻辑**：`server/src/pkgRoot.ts` 唯一锚点（standalone → import.meta.dir=$bunfs/root；源码/npm → 上两级），web/dist 经 `--asset` 按 basename 嵌入，调用点不扩散。

## 实测结论（Bun 1.4.0 spike，2026-10-04）

详录 `docs/research/2026-10-04-bun-compile-standalone.md`。要点：import.meta.dir 全模块拍平为 `$bunfs/root`（"零改动嵌入"假设被推翻 → pkgRoot 帮手方案）；--asset 按 basename 挂载且 fs/Bun.file 可读；**autoload .env/bunfig 会污染产物进程**（构建固化 `--no-compile-autoload-*`）；字面量动态 import 与 qrcode CJS 正常；体积 89.7MB / zip deflate 40.3MB；Windows 打包走 Compress-Archive（GNU tar -a 产假 zip、bsdtar zip 默认 STORE）。

## PR 拆解

- **PR-1 代码适配**（pkgRoot/版本注入/updateCheck 分流/接管 standalone 识别/build-binary+smoke 脚本）——✅ 已合入（#109，含一轮 review 修复：宿主×target 校验、smoke HOME 隔离、checksums 分 target、darwin 提示、接管 argv 对称）。
- **PR-2 CI**：release.yml 加 binaries 矩阵（钉 Bun 1.4.0）+ release job（notes 文件 fail fast + gh release create + checksums 聚合）——✅ 已合入（#110，含一轮 review 修复：notes 闸前移 publish job 首步、权限最小化 workflow 级 read + release job 级 write、bun -e 去模板字符串兼容 pwsh）。
- **PR-3 安装脚本**：install.ps1 / install.sh + packaging/anyplane.ico + README 双语与 site/index.html 安装入口（原生优先，bunx 备选）——✅ 已合入（#111，含 review 修复：ETXTBSY 改 mv、--service 无条件 restart、空 PATH 守卫、CI 补 --include ico、exe 内嵌 --windows-icon）。
- **PR-4 文档收口**：docs/release-notes/ 约定、releasing.md 重写（自动 Release + bump 义务 + 钉版分工 + checksums 信任边界）、configuration.md 原生渠道小节、AGENTS.md 指针——✅ 已合入（#112，含 release-notes 机制重写：语义词汇表 + 升级指南节 + 撰写工作流）。
- **首次端到端演练**：✅ 已完成（v0.3.1 首轮 linux 腿炸 `--windows-icon` 跨平台误用 → #115 修正；v0.3.2 全链路绿 + Release 5 附件 + 本机真实下载安装 + native 更新提醒实测；演练再炸 `Get-FileHash` 不可假设 → #116 改纯 .NET）。制度化收尾：#117 verify-installers 发布后验证 job（双平台对真实 Release 跑安装脚本，每次发版自动回归）+ jsDelivr purge。下版本（v0.4.0）起发版即全自动验证。
- plan 文档至此归档为历史（2026-10-04 当日完结）；长期规则已提炼进 releasing.md / configuration.md / release-notes/README.md。

## 不做清单（TODO）

NSIS、deb/rpm、winget/Homebrew；`anyplane update` 自更新；代码签名（EV 证书）；macOS 与 arm64 构建（含 standalone 端口接管 darwin 分支）；`--bytecode`；GitHub Releases 大陆镜像。

## 产物命名契约（PR-2/PR-3 共用）

`anyplane-v<x.y.z>-windows-x64.zip` / `anyplane-v<x.y.z>-linux-x64.tar.gz` + 无版本号别名 `anyplane-windows-x64.zip` / `anyplane-linux-x64.tar.gz`（install 脚本走 `releases/latest/download/` 别名免 API）+ 聚合 `checksums.txt`（各 job 产 `checksums-<platformArch>.txt`，release job 合并）。
