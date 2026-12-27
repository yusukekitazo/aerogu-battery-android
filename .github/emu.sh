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
adb shell input tap 540 880; shot pin 5
adb shell uiautomator dump /sdcard/u.xml > /dev/null; adb shell cat /sdcard/u.xml > u.xml; python3 - > xy <<'Q'
import re
s=open('u.xml',encoding='utf-8').read()
for n in re.findall(r'<node[^>]*>',s):
    t=re.search(r'text="([^"]*)"',n)[1]; b=list(map(int,re.findall(r'\d+',re.search(r'bounds="([^"]*)"',n)[1])))
    if re.match(r'(add|追加)',t,re.I) and 'Button' in n: print((b[0]+b[2])//2,(b[1]+b[3])//2)
Q
echo "XY $(cat xy)"; adb shell input tap $(head -1 xy); sleep 4; adb shell input keyevent HOME; shot home 4
adb shell dumpsys jobscheduler | grep -A2 "$P/.BatteryJob" | head -6
adb shell cmd jobscheduler run -f $P 1; shot home2 6
adb logcat -d | grep -E "AndroidRuntime|FATAL|chromium.*(ERROR|CONSOLE)|$P.*(Exception|crash)|AppWidgetHostView" | head -40
adb emu kill
