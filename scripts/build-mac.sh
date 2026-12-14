#!/bin/zsh
# Сборка универсального Ember Eye.app (Apple Silicon + Intel) без Xcode-проекта.
set -euo pipefail
cd "${0:A:h}/.."

APP=build/Ember\ Eye.app
MIN=13.0
rm -rf build && mkdir -p build "$APP/Contents/MacOS" "$APP/Contents/Resources"

for arch in arm64 x86_64; do
  swiftc -O -target "$arch-apple-macos$MIN" -o "build/EmberEye-$arch" mac/main.swift
done
lipo -create build/EmberEye-arm64 build/EmberEye-x86_64 -output "$APP/Contents/MacOS/EmberEye"
rm build/EmberEye-arm64 build/EmberEye-x86_64

cp -R web "$APP/Contents/Resources/web"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Ember Eye</string>
  <key>CFBundleDisplayName</key><string>Ember Eye</string>
  <key>CFBundleIdentifier</key><string>com.mikhailbelov.embereye</string>
  <key>CFBundleExecutable</key><string>EmberEye</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>$MIN</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST

codesign --force --deep --sign - "$APP"
echo "Готово: $APP ($(lipo -archs "$APP/Contents/MacOS/EmberEye"))"
