#!/usr/bin/env bash
# Local Debug simulator build / verification; never boots, signs or uploads.
set -euo pipefail
: "${RUNNER_TEMP:?Set RUNNER_TEMP to a disposable local directory}"
dd="$RUNNER_TEMP/sm-ios-derived"
case "${1:-}" in
  build)
    shopt -s nullglob
    workspaces=(ios/*.xcworkspace); schemes=(ios/*.xcodeproj/xcshareddata/xcschemes/*.xcscheme)
    if (( ${#workspaces[@]} != 1 || ${#schemes[@]} != 1 )); then echo 'Expected exactly one app workspace and one generated app scheme.' >&2; exit 1; fi
    ws="${workspaces[0]}"; sc="$(basename "${schemes[0]}" .xcscheme)"
    xcodebuild -workspace "$ws" -list -json > "$RUNNER_TEMP/sm-ios-schemes.json"
    python3 - "$sc" "$RUNNER_TEMP/sm-ios-schemes.json" <<'PY'
import json, sys
with open(sys.argv[2]) as src:
    assert sys.argv[1] in json.load(src)["workspace"]["schemes"], "App scheme missing"
PY
    echo "App scheme: $sc"
    xcodebuild -workspace "$ws" -scheme "$sc" -configuration Debug -sdk iphonesimulator \
      -destination 'generic/platform=iOS Simulator' -derivedDataPath "$dd" -jobs 2 \
      CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= \
      build > "$RUNNER_TEMP/sm-ios-xcode.log" 2>&1 || { grep -n -E 'error:|fatal error:|failed' "$RUNNER_TEMP/sm-ios-xcode.log" | tail -n 25 || true; tail -n 40 "$RUNNER_TEMP/sm-ios-xcode.log"; exit 1; }
    grep -F '** BUILD SUCCEEDED **' "$RUNNER_TEMP/sm-ios-xcode.log"
    ;;
  verify)
    shopt -s nullglob
    apps=("$dd"/Build/Products/Debug-iphonesimulator/*.app)
    if (( ${#apps[@]} != 1 )); then echo 'Expected exactly one simulator .app.' >&2; exit 1; fi
    app="${apps[0]}"; info="$app/Info.plist"
    test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$info")" = 'dev.sindremobile.probe'
    test "$(/usr/libexec/PlistBuddy -c 'Print :DTPlatformName' "$info")" = 'iphonesimulator'
    test ! -f "$app/embedded.mobileprovision"
    name="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$info")"
    test -x "$app/$name"
    echo "dev.sindremobile.probe: simulator Info.plist, unsigned provisioning and executable present."
    xcrun lipo "$app/$name" -verify_arch arm64
    xcrun vtool -show-build "$app/$name" >"$RUNNER_TEMP/sm-ios-platform.txt"
    grep -Ei 'platform[[:space:]]+(IOSSIMULATOR|7)($|[[:space:]])' "$RUNNER_TEMP/sm-ios-platform.txt"
    du -sk "$app"; stat -f 'Executable bytes: %z' "$app/$name"
    echo "dev.sindremobile.probe: simulator .app and arm64 executable verified (not launched)."
    ;;
  *) echo 'Usage: bash ios-simulator-check.sh build|verify' >&2; exit 2 ;;
esac
