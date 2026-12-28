#!/bin/bash
# Makes ../Whiteboard.apk. Needs Linux (or WSL) with: apt install default-jdk aapt apksigner zipalign dalvik-exchange libandroid-23-java
# The key in whiteboard.keystore signs the app. Keep it: an update signed with another key can't be installed over the old one.
set -e
cd "$(dirname "$0")"
SDK=/usr/lib/android-sdk/platforms/android-23/android.jar; W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
STUBS="$W/stubs"; mkdir -p "$STUBS/android/webkit" "$W/cls" "$W/root/assets"
# One class is newer than the free Android library here. The phone has the real one.
echo 'package android.webkit; public abstract class RenderProcessGoneDetail { public abstract boolean didCrash(); }' > "$STUBS/android/webkit/RenderProcessGoneDetail.java"
mkdir -p "$W/stubcls"; javac -nowarn -source 8 -target 8 -bootclasspath $SDK -d "$W/stubcls" "$STUBS/android/webkit/RenderProcessGoneDetail.java" 2>/dev/null
javac -nowarn -source 8 -target 8 -encoding UTF-8 -bootclasspath $SDK:"$W/stubcls" -d "$W/cls" src/com/the5seas/whiteboard/Main.java src/com/the5seas/whiteboard/Link.java 2>&1 | grep -vE 'warning|Picked up|^Note' || true
test -f "$W/cls/com/the5seas/whiteboard/Main.class"
dalvik-exchange --dex --min-sdk-version=26 --output="$W/root/classes.dex" "$W/cls" 2>&1 | grep -v 'Picked up' || true
cp -r ../ui "$W/root/assets/ui"; rm -f "$W/root/assets/ui/stream.html" "$W/root/assets/ui/get-app.html"
aapt package -f -M AndroidManifest.xml -S res -A "$W/root/assets" -I $SDK -0 arsc -0 woff2 -F "$W/a.apk" >/dev/null
(cd "$W/root" && aapt add "$W/a.apk" classes.dex >/dev/null)
zipalign -f -p 4 "$W/a.apk" "$W/b.apk"
[ -f whiteboard.keystore ] || keytool -genkeypair -keystore whiteboard.keystore -storepass whiteboard -keypass whiteboard -alias app -keyalg RSA -keysize 3072 -validity 12000 -dname "CN=The 5 Seas" 2>/dev/null
apksigner sign --ks whiteboard.keystore --ks-pass pass:whiteboard --min-sdk-version 29 --v2-signing-enabled true --v3-signing-enabled true --out ../Whiteboard.apk "$W/b.apk"; rm -f ../Whiteboard.apk.idsig
apksigner verify --min-sdk-version 29 --print-certs ../Whiteboard.apk 2>&1 | grep -v 'Picked up' | head -2; ls -la ../Whiteboard.apk
