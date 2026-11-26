# 测试覆盖基线：红线守护状态与缺口裁决记录

本文件是测试覆盖裁决状态的**唯一载体**，与 complexity-baseline.md 同范式：

- **探测（无状态）**：`bun test --coverage`（Bun 自带，无配置、无基线概念），输出当期函数/行覆盖率与未覆盖行号。
- **裁决（本文档 + 人/LLM）**：报告与本文各表的**差集 = 新增嫌疑**，由人/LLM 对照裁决后更新本文；补测、豁免、日志追加全部发生在这一层。**不要把百分比阈值塞进脚本或 CI**——那是双源真相。

**判定标准（定性，非定量）**：缺口 = 红线断供 ∨ 变更热点零守护 ∨ 某链路在 CI 无任何端到端形态。
百分比只是信号：15% 的薄委托 port 可以由真 CLI e2e 承担（刻意），100% 的叶子工具函数也不抵消旁边红线的断供。
裁决一律回答「这条行为改坏了，哪个自动化闸门会红？」——答不上来的才算缺口。

## 2026-10-05 首轮全仓裁决

基线数据：master@a1e48c5（未含当日合入的 check-install-sources，该文件自带测试，不影响下列结论），
全盘 **78.32% 函数 / 79.92% 行**，960 用例 / 91 文件全绿。采集命令 `bun test --coverage`。

### 红线守护状态表

答得上「哪道闸会红」的红线（**已守护，勿重复补**）：

| 红线 | 守护位置 |
|---|---|
| 审批规则服务端裁决 / 坏规则 fail fast / `approval_auto` 必广播 | `approvalRules.test.ts`（100%）、`hub/callbacks.test.ts` |
| sessionKey 构造/解析走 port、禁自造前缀 | `backends/port.test.ts`、`codex/backend.test.ts`、`push/fanout.test.ts` |
| ingest 三路归并 / 孤儿 tool_result 延迟浮现 | `web/src/lib/ingest.test.ts`（100%）、`cliIngest.test.ts`（100%） |
| Hub 生命周期（存活期不删、/clear 三层重键） | `hub/lifecycle.test.ts` + e2e-mock（CI 内） |
| 懒启动 + 升键 moved（**claude 侧**） | e2e-mock（CI 内） |
| 断线重连 fromSeq 游标补放（**服务端侧**） | `hub/messages.test.ts` + e2e-mock（CI 内） |
| 窗口化三条红线 / 工具卡恒默认折叠 | `Transcript.dom.test.tsx`、`ToolCard.dom.test.tsx`、replay 回放 |
| 下载链路策略跨运行时漂移 | `scripts/check-install-sources.ts` POLICY（verify + CI，2026-10-05 合入） |

**断供红线（改坏了没有任何闸门会红）**——按优先级裁决如下：

| # | 红线 / 行为 | 承载代码 | 守护现状 | 处置方向 |
|---|---|---|---|---|
| 1 | codex 回滚「清环形缓冲、**序号保持单调**，否则重连补放复活被回滚的未来」 | `codex/session.ts`、`runtime.ts`、`history.ts` | 单测零命中；e2e-rewind / e2e-codex-paginated 均**无序号单调断言** | 环形缓冲 revert 路径补单测（截断后新事件序号不回退、重连补放不含已回滚 seq） |
| 2 | codex 懒启动（新线程首条 user 前不启动；已有线程 attach 即 resume） | `codex/port.ts`（15.6% 函数覆盖）、`backend.ts`（36.4%） | 零守护——claude 侧有 e2e-mock，codex 侧连 CI 外的单测都没有 | 与 #4 合并处置（mock codex 进 CI 后同形覆盖） |
| 3 | 前端重连补放：`replay_gap` → 权威重载、`gapReloading` 守卫、切会话异步竞态（三处 `sockRef.current?.key !== gapKey`） | `web/src/hooks/useSessionSocket.ts` | **零测试触达**；服务端侧有测但客户端半边没有 | dom 层测试（借 `web/src/test/dom.ts` + ws mock），断言 replay_gap 后拉取 limit=已加载+余量、竞态返回不污染新会话 |
| 4 | codex 全链路在 CI 无任何端到端形态 | codex 适配器整体 | CI 唯一 e2e 是 e2e-mock（mock claude wrapper）；16 个真 CLI e2e 全部只能本地手跑 | 复用 e2e-mock 的 wrapper 注入机制做 mock codex（JSON-RPC 形状），覆盖：懒启动 / revert 序号 / delta 合并 partial tool_result / reasoning 侧车回插 |
| 5 | 时序红线「ensure 零 await」 | `claude/processManager.ts` 等 5 处 | 仅注释守护（AGENTS.md 自认 GritQL 够不到 class 方法） | 低优先级：接受注释守护现状；若未来踩坑再升级为测试或评审清单项 |
| 6 | `runSlashAction` 十二分支斜杠拦截（`/btw` `/branch` `/exit` 是 headless 下必须拦的红线行为） | `web/src/pages/Chat.tsx`（687 行、85 次变更/6 月全仓第一热点，**零测试触达**） | 零守护 | 随复杂度基线已排期的 `useSlashActions` 下沉手术一并补测，不单独为页面层写测 |
| 7 | `useTranscriptScroll` 滚动守卫（扩窗只认向上滚动、prepend 前捕获锚点） | `web/src/hooks/useTranscriptScroll.ts` | 零测试触达（Transcript.dom.test 测渲染不变量，不测滚动触发） | 中优先级 dom 测试；与 #3 同批做 |

### 非红线但应补的低覆盖区

| 文件 | 覆盖 | 理由 |
|---|---|---|
| `server/src/routes/sessions.ts` | 45.8% 函数 | REST 分发层大量分支未测；deps 注入本就为可测设计 |
| `server/src/config.ts` | 50% 函数 | 配置加载/校验，「坏规则 fail fast」的另一半 |
| `server/src/driftGuard.ts` | 零触达 | CLI 版本漂移告警自身无测——它是「升级 CLI 后跑 e2e」纪律的触发器，断了等于纪律失去引信 |
| `server/src/portTakeover.ts` | 34.4% 行 | dist 链路在改区（当前工作区批次） |
| `server/src/updateCheck.ts` | 47.1% 函数 | 同上；失败语义刻意静默，行为回归只能靠测试 |
| `web/src/components/TasksPanel.tsx` | 19.0% 行 | 后台任务侧栏红线的 UI 面（宽限期驱逐、终态语义） |
| `web/src/components/ApprovalCard.tsx`、`RewindPicker.tsx`、`ChangesPanel.tsx`、`DetailDrawer.tsx`、`Composer.tsx` | 零触达 | 审批裁决 UI / 组合回滚前端入口 / IME 守卫（刚修过 CJK bug）；随 dom 测试批处理，优先级低于 #3/#7 |
| `scripts/build-binary.ts`、`smoke-binary.ts`、`arg-lib.ts`、`gateway.ts` | 零触达 | dist 批次在改文件；同批次的 gateway-lib/pkgRoot/portTakeover/updateCheck 已有就近测试，应对齐 |

### 豁免清单（裁决过，刻意不测）

| 区域 | 豁免理由 |
|---|---|
| `protocol/src` 全部 7 文件 | 纯类型定义，0 个导出函数；协议正确性由 typecheck + protocol-drift.yml 承担 |
| `server/src/index.ts` | bootstrap 装配层；可测逻辑应下沉而不是给装配层写测 |
| `server/src/backends/types.ts`、`hub/types.ts` | 纯类型 |
| 纯 SVG/图标组件（AnyPlaneMark/ClaudeMark/CodexMark/ClaudeStar/BellIcon）、`theme.ts`、`main.tsx` | 无行为不变量可断言 |
| `functions/dl/[[path]].ts` | 薄 handler，策略已抽 `_map.ts` 且有测（分层正确）；线上行为由 site 实测承担 |
| `app/` TS 面（仅 `gen-assets.ts`） | 原生壳行为由 XCTest spike（CI app-ios-spike.yml）承担 |
| claude/codex `port.ts` 的低单测覆盖 | 宽接口薄委托，真实 CLI 行为按纪律走真 e2e（本地）；**此豁免不覆盖 codex 的 CI 盲区**——那是缺口 #4 |
| `useDragResize.ts`、`useEscapeClose.ts` | 低风险交互叶，实测成本低 |

### 不做的决策（防止将来重新论证）

- **不设全局/分包覆盖率阈值进 CI**：百分比是信号不是目标，阈值闸只会催生凑数测试；缺口裁决走本文档。
- **不给薄委托 port 追单测百分比**：真实 CLI 行为改 e2e 是既定纪律；port 的覆盖数字天然低且合理。
- **不为 Chat.tsx 页面层直接写测**：先下沉（复杂度基线已排期 `useSlashActions`），测试跟随下沉后的纯函数/hook，避免测一个注定要拆的形态。

## 裁决日志（倒序，最新在上）

每轮补测/豁免裁决结束后追加一节：裁决清单、补测内容、**不做的决策**。
上方各表是「现在时」快照，随处置就地更新；轨迹只留在这里。

### 2026-10-05 首轮扫描与裁决

- 探测：`bun test --coverage` 全量基线 + 零触达差集（源文件对照覆盖率报告缺席名单）+ 红线关键词反查（AGENTS.md 每条红线 grep 测试命中）+ CI workflow 审计 + 复杂度基线交叉加权。
- 裁决：断供红线 7 条（#1–#7）、非红线低覆盖 9 项、豁免 9 类；确认守护良好红线 8 条（见上表，防止重复补测）。
- 首轮最关键结论：**codex 是全仓唯一的「零 CI 端到端」链路**（单测覆盖同时也是服务端最低），而它是近 400 提交中服务端 fix 最密的区域——#4 是所有缺口中杠杆最大的一项。
- 未做：未改任何代码、未设任何阈值闸。
