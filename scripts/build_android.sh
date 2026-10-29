#!/bin/sh
set -eu
cd "$(dirname "$0")/../frontend"
if ! command -v java >/dev/null 2>&1 || ! java -version >/dev/null 2>&1; then
    printf 'Android 构建需要 JDK 21 和 Android SDK 36。\n' >&2
    exit 1
fi
npm run build
npx cap sync android
cd android
./gradlew assembleDebug
