// scripts/* 一次性脚本共用的最小 argv 辅助（正本）。同 gateway-lib 的定位：
// 两个以上脚本共用才放这里，单脚本自用请就地写。

/** `--name value` 形态的参数取值；缺参或缺值返回 null（不会误吞下一个 flag 之外的值） */
export function argValue(name: string, argv: string[] = process.argv): string | null {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? (argv[i + 1] ?? null) : null
}

/** 统一报错退出：tag 是脚本日志前缀（build-binary / smoke / …） */
export function failWith(tag: string, msg: string): never {
  console.error(`[${tag}] ${msg}`)
  process.exit(1)
}
