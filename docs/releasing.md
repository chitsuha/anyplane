# 发布流程（Releasing）

本文记录每次发 npm 版本的关键事项与信任模型。AGENTS.md 只放指针，细节以此文为准。

## 发版入口

master 有分支保护：功能先进 PR，**等 PR 的 CI 绿再合入**。然后：

```bash
# 1. 改根 package.json 的 version（0.x 阶段：功能 = minor，修复 = patch）
# 2. 写 docs/release-notes/v<x.y.z>.md（详版 Release notes，写法见该目录 README；
#    CI 强校验，缺失则流水线失败）
# 3. git commit（版本号 + notes 文件 + 本文版本史一行）
# 4. PR 合入 master
git tag v<x.y.z>
git push origin v<x.y.z>
```

**tag 必须打在 master 的合并提交上，由用户（owner）推送——agent/协作者不推 tag。**
tag 推送即真实发布（npm 不可逆）；从功能分支 tag 等于把未 review 的代码直接发上 npm
（版本一致性校验拦不住——分支上的 package.json 也是新版本号）。

tag 推送触发 `.github/workflows/release.yml` 三个 job：

1. **publish**（ubuntu）：**release notes 存在性检查（最先，publish 之前——publish 不可逆，忘带 notes 必须零副作用收场）** → `bun install --frozen-lockfile` → `bun test` → `bun run build` → 校验 tag 与 package.json 版本一致 → `npm publish`（Trusted Publishing，OIDC）。
2. **binaries**（windows/ubuntu 矩阵，**钉 Bun 1.4.0**）：build → `build-binary.ts`（compile + 打包 zip/tar.gz + 图标 + checksums）→ `smoke-binary.ts`（version 注入 + 嵌入前端托管断言）→ 上传 artifact。
3. **release**（`needs: [publish, binaries]`，双成功才执行——npm 失败不留半吊子 Release）：聚合各平台 checksums 为一份 → `gh release create --notes-file docs/release-notes/v<x.y.z>.md --latest <双平台包+别名+checksums>` → purge jsDelivr 上 install 脚本的缓存（失败仅告警）。
4. **verify-installers**（`needs: [release]`，**告警非闸门**——Release 已公开）：windows/ubuntu 双腿用 tag 内的安装脚本对真实 Release 走完整下载 + SHA256 + 安装 + 版本断言（Windows 腿显式跑 PowerShell 5.1——兼容风险面所在；Linux 腿顺带验证 `--service` 在无用户总线环境的优雅降级）。失败 = 发版后告警，人工按「已踩过的坑」流程处置。

**绝不绕过 CI 手动 `npm publish`**——除非 CI 本身坏了（此时先修 CI）。等这次 job 打出 `+ anyplane@x.y.z` 再往下走。

**GitHub Release 由 CI 自动创建**（v0.4.0 起），notes 取自 bump 提交带入的 `docs/release-notes/v<x.y.z>.md`。要修订已发布 Release 的 notes 直接在网页编辑，不要删了重建（二进制附件重建成本高）。

## Bun 版本钉法（分渠道）

- **binaries job 钉 1.4.0**：`bun build --compile` 产物内嵌的 Bun 运行时 = 构建机版本，钉住才可复现，也防上游 compile 行为漂移弄坏发版链路。与本地开发基线一致（`engines.bun >= 1.4.0`）——**后续更新 bun 版本时再议**。
- **publish job 与 ci.yml 不钉**：跟随 `engines.bun` 解析最新稳定版，兼任上游破坏性变更的哨兵（npm 渠道本就跑在用户自己的 Bun 上）。
- 钉的版本必须是**真实发布过**的版本（见下方 1.3.15 钉版 404 事故）。

## 二进制附件的信任边界

Release 附件的 `checksums.txt` 与二进制同处一个 Release：防传输损坏，**不防供应链篡改**——信任模型与 npm 渠道同级（能推 tag 的人 = 能发布的人，见下节）。二进制未做代码签名（TODO），Windows 首装的一次 SmartScreen 提示属预期。

## 镜像层（anyplane.run）

`anyplane.run/dl` 是 Cloudflare Pages Functions 对 GitHub Releases 的实时反代（源码在仓库 `functions/dl/`，随正常 PR review 合入，部署走 Pages Git 集成——与官网同一项目）。定位：

- **GitHub Release 仍是唯一正本**——镜像不持有第二份事实，只是读取代理；serve 的字节经安装脚本同一套 SHA256 校验。
- **白名单即安全边界**：只代理本仓 Release 命名空间内固定形态的资产 + `checksums.txt` + `api/latest`，其余路径一律 404，防域名被当开放代理。
- 信任链：我们的 CI → 我们的 Cloudflare 账号 → 用户，与 GitHub 托管同级；安装脚本本体自托管在 `anyplane.run`（`site/` 静态资产，仓库单源），jsDelivr（`.../site/install.*` 路径）为同内容备用渠道。
- 回退语义：消费方（install 脚本、updateCheck）全部镜像优先、GitHub 直连兜底——镜像层整体故障不会比没有镜像时更差。

## 谁能发布：默认只有仓库 owner

npm 包 `anyplane` 的发布入口只有两个，外人默认都走不通：

1. **npm 账号/Org 成员手动 publish**——npm 侧强制 2FA（账号绑了通行密钥）。
2. **GitHub Actions Trusted Publishing**——在 npmjs.com 包设置里绑定了
   `repository = OneCuriousLearner/anyplane` + `workflow = release.yml`。
   CI 里的 OIDC token 由 GitHub 现场签发，npm 校验这两个 claim 完全匹配才放行。

推论：

- **能推 tag 的人 = 能发布的人** = GitHub 仓库写权限持有者（默认仅 owner）。
- **fork 无法冒名发布**：fork 的 Actions 里 OIDC token 的 `repository` claim 是 fork 名，npm 直接拒绝。
- **仓库里没有任何 npm token**（无 `NPM_TOKEN` secret），泄露面收敛为 GitHub 写权限本身。
- master 分支保护要求 PR 合并；owner（admin）可 bypass，所以 owner 直推有效，协作者不行。
- workflow 权限最小化：默认 `contents: read`，仅 release job 级 `contents: write`（建 GitHub Release 需要）；publish/binaries job 持只读 token。

若要多人共管，两个维度都要加人：GitHub collaborator（推 tag）+ npm org member（手动 publish 兜底）。
可选再加一道闸：给 release job 配 GitHub Environment（required reviewers），发布前需人工批准。

## 已踩过的坑

- **v0.1.1 首发失败**：tag 与 `package.json` 版本不一致，被 CI 强校验拦下。处理 = 改版本号提交 →
  `git tag -d` + `git push origin :refs/tags/v<x>` 删旧 tag → 重打重推。npm 未收到任何发布，重名 tag 无残留风险。
- **不要给 setup-bun 钉 `bun-version`**：曾钉 1.3.15 导致 CI 404（该稳定版从未发布，Bun 由 1.3.14 直跳 1.4.0）。
  现在版本来源于 `package.json` 的 `engines.bun`（`>=1.4.0`），setup-bun 自动解析为满足条件的最新稳定版。
- **撤版**：`npm unpublish` 仅限发布后 72h 且有依赖检查；优先用 `npm deprecate <pkg>@<version> "<原因>"` 加发一个 patch 版本顶掉。
- **v0.3.1 binaries linux 腿失败**：`--windows-icon` 仅 Windows 宿主可用（Bun 报错 `Using --windows-icon is only available when compiling on Windows`），而 CI 矩阵双腿都传了该 flag。修复 = `build-binary.ts` 仅 Windows target 传（2026-10-04 首轮演练实测）。当时 npm 0.3.1 已先行发布（publish 与 binaries 并行）——该 bug 不进 npm 包（`scripts/build-binary.ts` 不在 files 白名单），npm 产物不受影响，按预案发 0.3.2 重练。教训：**CI 矩阵里任何平台专属 flag 都要按 target 条件化，本机单平台验证覆盖不到另一条腿**。

## 版本史备注

- `0.0.1` / `0.0.2`：改名期占位包（仅 README + package.json），历史遗留，勿再引用。
- `0.1.0`：首个真包（CLI + 服务端 + 预构建前端），发布链路落成。
- `0.1.1`：E2 液态玻璃视觉语言全量落地；首次走完"四步发版"全流程。
- `0.1.2`：子代理支持、上下文窗口占用、官网落地页；侧栏升级为「后台任务」（agent/task/shell 全类型入栏）。
- `0.1.3`：上下文窗口改用官方 `get_context_usage` 权威值；协议漂移预警自动化（CI 挂接）；Codex ThreadItem 补齐 5 种（live/历史同形）；下行事件序号与重连补发（断线不丢消息）；审批规则引擎 P1；结构化 logger；官网改版。
- `0.1.4`：体验批修——本地斜杠命令不再清零上下文环；刷新恢复当前会话（hash 路由）；codex 页脚补耗时；tail/离线会话回填模型；Markdown 空链接/相对路径拦截。
- `0.2.0`：Capacitor 原生壳落地（Android/iOS 包壳、原生审批通知链路、国产 ROM JSI 失效绕行与遥测定位）；方向十一 Onboarding（双后端登录状态页、单阶段 all-in-one Docker 镜像、公网一键脚本、安装漏斗修复、codex 读盘优先发现）；方向十二韧性（codex runtime 拆分、优雅停机）；方向十三结构债（`@anyplane/protocol` 共享类型包、Biome 依赖红线、mock CLI e2e 进 CI、后端能力声明化 + `portFor` 注册表、13.4 审批/Hub/store/props 四批重构）；网关 502/500 语义与 dev 孤儿修复；官网改版；测试大补课（688 用例）。
- `0.2.1`：启动收口——末行醒目提示打开地址，交互终端默认拉起系统浏览器（`--no-open` / `ANYPLANE_NO_OPEN=1` / CI / Docker 不弹）。
- `0.2.2`：启动横幅带 package.json 版本；对照 npm latest，落后则提示 `bunx anyplane@latest`（bunx/npx 缓存旧包）。
- `0.3.0`：资深用户走查大批改——@ 文件补全、改动摘要侧栏、worktree 生命周期（创建/移除）、Codex AI 标题、compact 摘要与显示（双端）、审批语义修正（放行集进程层权威、本会话允许内存裁决、僵尸审批卡治本）、会话列表可用性（mtime 排序/预览过滤/墓碑态/「需要我」上浮）、右栏调宽、斜杠面板 /plan /permissions 接管、改名回声去重、安全批修（8 项）、协议基线 codex 0.158.0、测试 688→920。
- `0.3.1`：原生安装渠道（Windows/Linux 自包含二进制 + install.ps1/install.sh + CI 自动 GitHub Release）；工具卡默认折叠；web 测试三层体系；发版链路自动化与 release-notes 机制。（首轮演练 linux 构建腿失败，仅 npm 发布，无 GitHub Release）
- `0.3.2`：0.3.1 内容重发——修正 `--windows-icon` 仅 Windows 宿主可用导致 binaries linux 腿失败；**原生渠道的首个 GitHub Release**。
- `0.3.3`：下载镜像层 anyplane.run/dl 落地（安装脚本自托管 anyplane.run、消费方镜像优先 GitHub 兜底）；安装脚本健壮性批修（SHA256 纯 .NET、下载失败人话提示、ps1 全 ASCII）；发版后安装链路自动回归（verify-installers）。

## 版本 bump 提交方式

发版 bump 提交（版本号 + `docs/release-notes/v<x.y.z>.md` + 本文版本史）**默认走 PR**——release notes 随 PR review 一道把关，也为「下个空上下文 agent」留索引；不再利用 owner bypass 直推。其他代码改动同理，按「先进 PR、CI 绿再合入」。
