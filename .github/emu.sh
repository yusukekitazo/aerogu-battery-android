export PATH=$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH
P=jp.aerogu.battery
emulator -avd t -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect -no-snapshot > emu.log 2>&1 &
timeout 90 adb wait-for-device || { cat emu.log; exit 1; }; until [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ]; do sleep 3; done; sleep 20
adb root > /dev/null; sleep 3; adb wait-for-device
adb install app/build/outputs/apk/debug/app-debug.apk | tail -1
adb shell pm grant $P android.permission.BLUETOOTH_CONNECT
shot() { sleep $2; adb exec-out screencap -p > $1.png; convert $1.png -resize 30% -colors 64 -quality 50 $1.jpg; echo "IMG $1 $(base64 -w0 $1.jpg)"; }
which convert || sudo apt-get install -y -q imagemagick > /dev/null
adb shell am start -W -n $P/.MainActivity | grep -E 'Status|Error'; shot main 3
adb shell am force-stop $P
python3 - > prefs.xml <<'P'
import json
from xml.sax.saxutils import escape
dev={"device":"Aerogu34","layers":[],"behaviors":[]}
A='AA:BB:CC:DD:EE:FF'
print('<?xml version="1.0" encoding="utf-8" standalone="yes" ?><map><string name="device_address">%s</string><string name="device_name">Aerogu34</string><string name="slots">%s</string><string name="keymap_%s">%s</string></map>'%(A,"L|89|1798371555000|1|1798371555000:89;R|18|1798371555000|1|1798371555000:18",A,escape(json.dumps(dev))))
P
adb push prefs.xml /data/local/tmp/p.xml > /dev/null
U=$(adb shell stat -c %U:%G /data/data/$P | tr -d '\r')
adb shell "mkdir -p /data/data/$P/shared_prefs; cp /data/local/tmp/p.xml /data/data/$P/shared_prefs/aerogu_battery.xml; chown -R $U /data/data/$P/shared_prefs; restorecon -R /data/data/$P"
adb logcat -c
adb shell am start -W -n $P/.MainActivity | grep -E 'Status|Error'; shot main2 3
adb shell am start -W -n $P/.StudioActivity | grep -E 'Status|Error'; shot studio 12
adb shell am start -W -n $P/.ApplyActivity | grep -E 'Status|Error'; shot apply 6
adb shell input keyevent BACK
adb shell am start -W -n $P/.MainActivity > /dev/null
adb shell uiautomator dump /sdcard/u.xml > /dev/null; B=$(adb shell cat /sdcard/u.xml | grep -oP 'text="ホーム画面にウィジェットを追加"[^>]*bounds="\K[^"]+' | head -1); echo "bounds $B"
set -- $(echo $B | tr -c '0-9' ' '); adb shell input tap $((($1+$3)/2)) $((($2+$4)/2)); shot pin 4
adb shell uiautomator dump /sdcard/u.xml > /dev/null; B=$(adb shell cat /sdcard/u.xml | grep -oiP 'text="Add to home screen"[^>]*bounds="\K[^"]+' | head -1); echo "bounds $B"
[ -n "$B" ] && { set -- $(echo $B | tr -c '0-9' ' '); adb shell input tap $((($1+$3)/2)) $((($2+$4)/2)); sleep 3; }
adb shell input keyevent HOME; shot home 5
adb shell dumpsys jobscheduler | grep -A3 "$P/.BatteryJob" | head -8
adb shell dumpsys appwidget | grep -m5 -A6 "$P"
adb shell cmd jobscheduler run -f $P 1; shot home2 5
adb logcat -d | grep -E "AndroidRuntime|FATAL|chromium.*(ERROR|CONSOLE)|$P.*(Exception|crash)|AppWidgetHostView" | head -40
adb emu kill
