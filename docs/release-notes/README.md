# Release notes 目录

每版本一个文件 `v<x.y.z>.md`（文件名 = tag 名）。CI（release.yml 的 publish job 首步）强校验其存在，
缺失即流水线在 npm publish 之前失败——**版本 bump 提交必须同 commit 带上该文件**。

## 写法约定

- 分节固定为 `## 新功能 / ## 修复 / ## 安全 / ## 其他`，空节整节删除。
- 面向用户写：每条说「多了什么 / 修了什么体验」，关键机制附一句话；**不丢 commit 列表**。
- 迁移要点 / 破坏性变更写进对应节（0.x 阶段并入「其他」，不另立机制）。
- 风格参照 GitHub 上 v0.3.0 的 Release。v0.3.x 及更早为手动建 Release 时代，notes 未入库，不补。

## 消费链路

`gh release create --notes-file` 直接以该文件为 Release 正文（release job）。
releasing.md 的版本史保留一行简报作索引，详版以此目录为准——两边在 bump 提交里一起写。
