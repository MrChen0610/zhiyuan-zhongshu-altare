#!/usr/bin/env sh
# 虚穹枢本机版：./start.sh   （按 Ctrl+C 退出）
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null 2>&1 || { echo "没找到 Node.js，请先安装 https://nodejs.org （22.13 以上）"; exit 1; }
exec node start.js "$@"
