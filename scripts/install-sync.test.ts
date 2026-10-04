import { describe, expect, test } from 'bun:test'

// site/ 下的安装脚本是 scripts/ 的部署副本（Pages 只发布 site/，用户命令是
// irm https://anyplane.run/install.ps1 | iex）——双源必须逐字节一致，防漂移。
describe('install 脚本双源一致', () => {
  for (const f of ['install.ps1', 'install.sh']) {
    test(`${f}: site/ == scripts/`, async () => {
      const src = await Bun.file(new URL(`../scripts/${f}`, import.meta.url)).text()
      const site = await Bun.file(new URL(`../site/${f}`, import.meta.url)).text()
      expect(site).toBe(src)
    })
  }
})
