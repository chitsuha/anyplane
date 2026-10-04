#!/bin/sh
# AnyPlane native installer for Linux.
#   curl -fsSL https://anyplane.run/install.sh | sh
#
# What it does (user-scope only, never sudo):
#   1. downloads anyplane-linux-x64.tar.gz from GitHub Releases (+ checksums.txt, SHA256-verified)
#   2. installs the binary to ~/.local/bin/anyplane
#   3. optionally (--service) registers a systemd --user unit (autostart on login)
#   4. warns about conflicting bun/npm global installs (never removes anything itself)
#
# Update = run the same command again.
#
# Flags:
#   --version x.y.z     install a specific release instead of latest
#   --service           install + enable a systemd user service (anyplane start --no-open)
#   --archive <file>    dev/self-test: install from a local tarball (skips download + checksum)
set -eu

VERSION=latest
SERVICE=0
ARCHIVE=''
while [ $# -gt 0 ]; do
  case "$1" in
    --version) VERSION="$2"; shift 2 ;;
    --service) SERVICE=1; shift ;;
    --archive) ARCHIVE="$2"; shift 2 ;;
    *) echo "[install] unknown flag: $1" >&2; exit 1 ;;
  esac
done

die() { echo "[install] ERROR: $1" >&2; exit 1; }

[ "$(uname -s)" = "Linux" ] || die "only Linux is supported by this script (Windows: install.ps1; macOS: TODO)."
[ "$(uname -m)" = "x86_64" ] || die "only linux-x64 is published for now (arm64 is a TODO)."

DEST_DIR="$HOME/.local/bin"
DEST="$DEST_DIR/anyplane"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

if [ -n "$ARCHIVE" ]; then
  [ -f "$ARCHIVE" ] || die "--archive not found: $ARCHIVE"
  tar -xzf "$ARCHIVE" -C "$tmp"
  echo "[install] using local archive (download + checksum skipped): $ARCHIVE"
else
  if [ "$VERSION" = "latest" ]; then
    PKG_NAME=anyplane-linux-x64.tar.gz
    BASES="https://anyplane.run/dl https://github.com/OneCuriousLearner/anyplane/releases/latest/download"
  else
    PKG_NAME="anyplane-v$VERSION-linux-x64.tar.gz"
    BASES="https://anyplane.run/dl/v$VERSION https://github.com/OneCuriousLearner/anyplane/releases/download/v$VERSION"
  fi

  if command -v curl >/dev/null 2>&1; then
    # --connect-timeout 卡建连；--speed-time/--speed-limit 卡传输停滞（30s 内低于 10KB/s 判停滞）
    # ——不卡总时长（40MB 慢速健康下载实测 34s+）；输出 http code 由调用方区分 404 与传输错误
    fetch() { curl -sSL --connect-timeout 10 --speed-time 30 --speed-limit 10000 -w '%{http_code}' "$1" -o "$2" 2>/dev/null; }
  elif command -v wget >/dev/null 2>&1; then
    # wget 拿不到便捷 http code：-T 已是单网络操作超时（含停滞），失败一律按传输错误处理
    fetch() { wget -q -T 30 "$1" -O "$2" && echo 200 || echo 000; }
  else
    die "need curl or wget to download."
  fi

  # Mirror-first (Cloudflare edge, reliable from mainland networks), GitHub direct as fallback
  ok=0
  for base in $BASES; do
    echo "[install] downloading $base/$PKG_NAME"
    code="$(fetch "$base/$PKG_NAME" "$tmp/pkg.tar.gz")"
    if [ "$code" = 404 ]; then
      echo "[install] ERROR: $PKG_NAME not found (HTTP 404) - does the version exist?" >&2
      echo '        available versions: https://github.com/OneCuriousLearner/anyplane/releases' >&2
      exit 1
    fi
    if [ "$code" != 200 ]; then
      echo "[install] $base unreachable (http $code), trying next source..."
      continue
    fi
    code="$(fetch "$base/checksums.txt" "$tmp/checksums.txt")"
    if [ "$code" = 404 ]; then
      echo '[install] ERROR: checksums.txt not found (HTTP 404) - release layout changed?' >&2
      exit 1
    fi
    if [ "$code" = 200 ]; then
      ok=1
      break
    fi
    echo "[install] $base checksums unreachable (http $code), trying next source..."
  done
  if [ "$ok" != 1 ]; then
    echo '[install] ERROR: download failed (all sources unreachable).' >&2
    echo '        Direct GitHub access is unreliable from some networks (e.g. mainland China):' >&2
    echo '        retry with a proxy/accelerator, or download manually and install offline' >&2
    echo '        https://github.com/OneCuriousLearner/anyplane/releases/latest' >&2
    echo '        Offline install: install.sh --archive <path-to-downloaded-tar.gz>' >&2
    exit 1
  fi

  expected="$(grep "  $PKG_NAME\$" "$tmp/checksums.txt" | head -n1 | cut -d' ' -f1)"
  [ -n "$expected" ] || die "checksums.txt has no entry for $PKG_NAME (release layout changed?)"
  actual="$(sha256sum "$tmp/pkg.tar.gz" | cut -d' ' -f1)"
  [ "$actual" = "$expected" ] || die "SHA256 mismatch: expected $expected, got $actual (truncated download? retry)"
  echo '[install] SHA256 verified'

  tar -xzf "$tmp/pkg.tar.gz" -C "$tmp"
fi

[ -f "$tmp/anyplane" ] || die 'archive did not contain the anyplane binary (unexpected layout)'
mkdir -p "$DEST_DIR"
# 同目录临时名 + mv：cp 对正在执行的二进制 O_TRUNC 会 ETXTBSY（systemd 常驻服务正是
# 该 inode 的持有者），rename 覆盖运行中的 exe 是合法的——「更新=重跑」才能对服务场景成立
cp "$tmp/anyplane" "$DEST_DIR/.anyplane.new.$$"
chmod 755 "$DEST_DIR/.anyplane.new.$$"
mv -f "$DEST_DIR/.anyplane.new.$$" "$DEST"
echo "[install] installed: $DEST"

# PATH hint
case ":$PATH:" in
  *":$DEST_DIR:"*) : ;;
  *)
    echo "[install] NOTE: $DEST_DIR is not on your PATH. Add to your shell rc:"
    echo "          export PATH=\"\$HOME/.local/bin:\$PATH\""
    ;;
esac

# Optional systemd --user service
if [ "$SERVICE" = 1 ]; then
  if ! command -v systemctl >/dev/null 2>&1; then
    echo '[install] NOTE: --service skipped (systemctl not found); the binary itself is installed.'
  else
    UNIT_DIR="$HOME/.config/systemd/user"
    mkdir -p "$UNIT_DIR"
    cat > "$UNIT_DIR/anyplane.service" <<EOF
[Unit]
Description=AnyPlane server
After=network-online.target

[Service]
ExecStart=%h/.local/bin/anyplane start --no-open
Restart=on-failure
Environment=ANYPLANE_NO_OPEN=1

[Install]
WantedBy=default.target
EOF
    # restart 同时覆盖首装（未运行=启动）与更新（已运行=换二进制后重载）；
    # 无用户总线的会话（SSH 无 lingering / 容器 / WSL）降级为提示——二进制已装好，不算失败
    if systemctl --user daemon-reload && systemctl --user enable anyplane && systemctl --user restart anyplane; then
      echo '[install] systemd user service enabled + (re)started (systemctl --user status anyplane)'
      echo '          To survive logout without a session: loginctl enable-linger $USER'
    else
      echo '[install] NOTE: service registration failed (no user systemd bus in this session?);'
      echo '        the binary itself is installed. Retry later:'
      echo '        systemctl --user daemon-reload && systemctl --user enable --now anyplane'
    fi
  fi
fi

# Coexisting channels: warn only, never uninstall on the user's behalf
if [ -e "$HOME/.bun/bin/anyplane" ]; then
  echo '[install] NOTE: bun global install detected (~/.bun/bin/anyplane). Which one wins depends on PATH order.'
  echo '        To remove it: bun remove -g anyplane'
fi
if command -v npm >/dev/null 2>&1 && [ -e "$(npm root -g 2>/dev/null)/anyplane" ]; then
  echo '[install] NOTE: npm global install detected. Which one wins depends on PATH order.'
  echo '        To remove it: npm uninstall -g anyplane'
fi

echo ''
echo '[install] done. Run: anyplane   (open a new terminal if the PATH hint above appeared)'
echo '          then visit http://localhost:7480 (a logged-in claude and/or codex CLI is required).'
