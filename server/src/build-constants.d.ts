// bun build --compile 的 --define 注入点（scripts/build-binary.ts 在构建期注入当前版本）。
// 源码 / 测试 / npm 渠道不存在该标识符——消费方必须用 typeof 守卫，直接引用会 ReferenceError。
declare const __ANYPLANE_VERSION__: string
