# packaging/

原生分发渠道的打包资源与产物（产物在 `out/`，gitignore）。

- `anyplane.ico`：Windows 快捷方式图标，**已提交**。由 `make-ico.ps1` 从 `site/icon-512.png`
  生成（多尺寸 PNG-ico：256/48/32/16），图标源改版时重跑：
  `powershell -NoProfile -File packaging/make-ico.ps1`
- `make-ico.ps1`：ico 生成器（System.Drawing 重采样 + 手写 ICO 容器，零外部依赖）。
- `out/`：`scripts/build-binary.ts` 的输出（zip / tar.gz / checksums）。
