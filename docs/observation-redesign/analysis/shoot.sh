#!/bin/sh
# 用本机 Chrome 无头模式把 figures/*.html 截成 PNG。用法：sh shoot.sh [宽度] [文件名...]
set -eu
cd "$(dirname "$0")/../figures"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
WIDTH="${1:-1440}"
shift || true
FILES="${*:-$(ls *.html)}"
for f in $FILES; do
  height=$(grep -o 'data-height="[0-9]*"' "$f" | head -1 | tr -dc 0-9)
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --allow-file-access-from-files \
    --force-device-scale-factor=2 --window-size="$WIDTH,${height:-1400}" \
    --virtual-time-budget=4000 --screenshot="${f%.html}.png" "file://$PWD/$f" >/dev/null 2>&1
  echo "${f%.html}.png"
done
