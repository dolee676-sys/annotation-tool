#!/usr/bin/env bash
# 版本一致性校验（三道闸）：
#   1) build.sh ↔ AndroidManifest.xml：源码版本双写；
#   2) latest.json ↔ 它指向的 APK：已发布版本的事实源（sha256 与 size 必须对得上）；
#   3) zhujie-tablet-latest.apk ↔ latest.json 指向的 APK：README 的直链下载必须拿到已发布版本。
# 说明：build.sh 的版本号允许高于 latest.json（未发布的开发版），但 latest.apk 不能落后于 latest.json。
# 用法：bash tools/check-version.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUILD_SH="$ROOT/android-tablet/build.sh"
MANIFEST="$ROOT/android-tablet/app/AndroidManifest.xml"
RELEASE_DIR="$ROOT/android-release"
LATEST_JSON="$RELEASE_DIR/latest.json"
LATEST_APK="$RELEASE_DIR/zhujie-tablet-latest.apk"

json_string() {
  { grep -o "\"$1\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" "$LATEST_JSON" || true; } | head -1 \
    | sed -E 's/.*:[[:space:]]*"//; s/"$//'
}
json_number() {
  { grep -o "\"$1\"[[:space:]]*:[[:space:]]*[0-9]*" "$LATEST_JSON" || true; } | head -1 \
    | sed -E 's/.*:[[:space:]]*//'
}
sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}
size_of() {
  if stat -c %s "$1" >/dev/null 2>&1; then
    stat -c %s "$1"
  else
    stat -f %z "$1"
  fi
}

fail=0
note() { echo "错误：$*" >&2; fail=1; }

# 1) 源码版本双写
code_sh="$(grep -E '^VERSION_CODE=' "$BUILD_SH" | cut -d= -f2)"
name_sh="$(grep -E '^VERSION_NAME=' "$BUILD_SH" | cut -d= -f2)"
code_mf="$(grep -o 'android:versionCode="[0-9]*"' "$MANIFEST" | grep -o '[0-9]*')"
name_mf="$(grep -o 'android:versionName="[^"]*"' "$MANIFEST" | cut -d'"' -f2)"

[ "$code_sh" = "$code_mf" ] || note "versionCode 不一致：build.sh=$code_sh，AndroidManifest.xml=$code_mf"
[ "$name_sh" = "$name_mf" ] || note "versionName 不一致：build.sh=$name_sh，AndroidManifest.xml=$name_mf"

# 2) latest.json ↔ 指向的 APK
name_json="$(json_string versionName)"
code_json="$(json_number versionCode)"
url_json="$(json_string url)"
sha_json="$(json_string sha256)"
size_json="$(json_number size)"
apk_name="${url_json##*/}"
apk_path="$RELEASE_DIR/$apk_name"

if [ -z "$name_json" ] || [ -z "$code_json" ] || [ -z "$url_json" ]; then
  note "latest.json 缺少 versionName / versionCode / url 字段"
elif [ ! -f "$apk_path" ]; then
  note "latest.json 指向的 APK 不存在：android-release/$apk_name"
else
  sha_apk="$(sha256_of "$apk_path")"
  size_apk="$(size_of "$apk_path")"
  [ "$sha_json" = "$sha_apk" ] || note "latest.json 的 sha256 与 $apk_name 不符：json=$sha_json，实际=$sha_apk"
  [ "$size_json" = "$size_apk" ] || note "latest.json 的 size 与 $apk_name 不符：json=$size_json，实际=$size_apk"

  # 3) 直链下载文件必须是同一个版本
  if [ ! -f "$LATEST_APK" ]; then
    note "缺少 android-release/zhujie-tablet-latest.apk（README 直链目标）"
  else
    sha_latest="$(sha256_of "$LATEST_APK")"
    [ "$sha_latest" = "$sha_apk" ] || note "zhujie-tablet-latest.apk 与已发布的 $apk_name 不一致（latest 落后或超前）"
  fi
fi

if [ "$fail" -ne 0 ]; then
  exit 1
fi
echo "版本一致：源码 $name_sh ($code_sh)；已发布 $name_json ($code_json)"
