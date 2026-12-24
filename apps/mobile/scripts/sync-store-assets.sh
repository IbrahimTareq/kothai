#!/usr/bin/env bash
# Copies Goldie's pictures into the folders fastlane sends from.
#   goldie/out/screenshots/iphone-6.9/en-US/    -> fastlane/screenshots/en-US/
#   goldie/out/screenshots/pixel-10-pro/en-US/  -> fastlane/metadata/android/en-US/images/phoneScreenshots/
set -euo pipefail
cd "$(dirname "$0")/.."

copy() { # <device> <destination>
  local from="goldie/out/screenshots/$1/en-US"
  # Checked before the old ones go: an empty folder here would have fastlane take
  # the live screenshots down and put nothing up.
  compgen -G "$from/*.png" >/dev/null || { echo "No pictures in $from. Run Goldie first." >&2; exit 1; }
  rm -rf "$2"
  mkdir -p "$2"
  cp "$from"/*.png "$2/"
  echo "$(find "$2" -name '*.png' | wc -l | tr -d ' ') -> $2"
}
copy iphone-6.9 fastlane/screenshots/en-US
copy pixel-10-pro fastlane/metadata/android/en-US/images/phoneScreenshots
