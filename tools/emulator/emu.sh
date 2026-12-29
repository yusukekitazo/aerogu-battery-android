export PATH=$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH
P=jp.aerogu.battery
emulator -avd t -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect -no-snapshot > emu.log 2>&1 &
timeout 90 adb wait-for-device || { cat emu.log; exit 1; }; until [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ]; do sleep 3; done; sleep 20
adb root > /dev/null; sleep 3; adb wait-for-device
adb install app/build/outputs/apk/debug/app-debug.apk | tail -1
adb shell pm grant $P android.permission.BLUETOOTH_CONNECT
shot() { sleep $2; adb exec-out screencap -p > $1.png; convert $1.png -resize 30% -colors 64 -quality 50 $1.jpg; echo "IMG $1 $(base64 -w0 $1.jpg)"; }
which convert || sudo apt-get install -y -q imagemagick > /dev/null
adb shell am start -W -n $P/.StudioActivity | grep -E 'Status|Error'; shot main 3
adb shell am force-stop $P
python3 - > prefs.xml <<'P'
import json,time,math
from xml.sax.saxutils import escape
A='AA:BB:CC:DD:EE:FF'; v=json.load(open('.github/seed.json')); N=int(time.time()*1000); H=3600000; v['versions']={'left':{'sha':'a7e3ff5','title':'x','time':'2026-12-19T03:00:00Z','checked':False},'right':{'sha':'a7e3ff5','title':'x','time':'2026-12-28T03:00:00Z','checked':True}}
G=';'.join(l+'|'+','.join('%d:%d'%(N-h*H, p0+h*k) for h in range(167,0,-1) if not 60<h<80 and h%24<17) for l,p0,k in (('L',60,.2),('R',18,.45)))
print('<?xml version="1.0" encoding="utf-8" standalone="yes" ?><map><string name="device_address">%s</string><string name="device_name">Aerogu34</string><string name="slots">%s</string><string name="log_%s">%s</string>%s</map>'%(A,"L|60|%d|1|%d:60;R|18|%d|1|%d:18"%(N,N,N,N),A,G,''.join('<string name="%s_%s">%s</string>'%(k,A,escape(json.dumps(x))) for k,x in v.items())))
P
cat > tap.py <<'Q'
import re,subprocess,sys
sh=lambda *a: subprocess.run(['adb','shell',*a],capture_output=True).stdout.decode()
sh('uiautomator','dump','/sdcard/u.xml'); s=sh('cat','/sdcard/u.xml')
hits=[]
for n in re.findall(r'<node[^>]*>',s):
    t=(re.search(r' text="([^"]*)"',n) or [0,''])[1] or (re.search(r'content-desc="([^"]*)"',n) or [0,''])[1]; b=list(map(int,re.findall(r'\d+',re.search(r'bounds="([^"]*)"',n)[1])))
    if re.fullmatch(sys.argv[1],t,re.I): hits.append(((b[0]+b[2])//2,(b[1]+b[3])//2))
print('TAP',sys.argv[1],hits)
if hits: sh('input','tap',*map(str,hits[-1]))
Q
adb push prefs.xml /data/local/tmp/p.xml > /dev/null
U=$(adb shell stat -c %U:%G /data/data/$P | tr -d '\r')
adb shell "mkdir -p /data/data/$P/shared_prefs; cp /data/local/tmp/p.xml /data/data/$P/shared_prefs/aerogu_battery.xml; chown -R $U /data/data/$P/shared_prefs; restorecon -R /data/data/$P"
adb logcat -c
adb shell am start -W -n $P/.StudioActivity | grep -E 'Status|Error'; shot main2 3
python3 tap.py キー; shot keys 4
adb shell cmd uimode night yes; shot dark 3; python3 tap.py ホーム; shot darkhome 2
adb shell cmd uimode night no; sleep 2
adb shell input swipe 540 1800 540 200 300; sleep 1; adb shell input swipe 540 1800 540 200 300; sleep 1; python3 tap.py 'ウィジェットを追加.*'; shot sizes 2
for t in 4×3 4×2 4×1 2×3 2×2 2×1 1×1; do python3 tap.py "$t.*"; sleep 4; [ $t = 4×3 ] && shot pin 1; python3 tap.py '(add|追加)( to home screen)?'; sleep 4; done
adb shell input keyevent HOME; shot home 4; adb shell input swipe 100 1200 900 1200 200; shot pageA 3; adb shell input swipe 900 1200 100 1200 200; sleep 2
adb shell cmd uimode night yes; shot night 4
adb shell cmd uimode night no; adb shell input keyevent HOME
svc() { echo "SVC $1: $(adb shell dumpsys activity services $P | grep -E 'ServiceRecord|isForeground|foregroundServiceType|types=' | tr -s ' ' | tr '\n' ';' | cut -c1-300)"; }
svc off
adb shell am start -n $P/.StudioActivity > /dev/null; sleep 2; python3 tap.py ホーム; sleep 1; adb shell input swipe 540 1800 540 200 300; sleep 1; adb shell input swipe 540 1800 540 200 300; sleep 1
python3 tap.py 'ウィジェットの残量.*'; shot live 2; python3 tap.py 'リアルタイム ?(使用中)?'; shot ask 3; python3 tap.py 'Allow|許可'; shot liveon 2; svc on
adb shell cmd statusbar expand-notifications; shot notes 3; adb shell cmd statusbar collapse; adb shell input keyevent HOME; sleep 5; svc home
adb shell dumpsys notification --noredact | grep -A12 "pkg=$P" | grep -E 'channel|title|text|flags' | head
sleep 65; svc "after a minute without a keyboard"
adb shell am start -n $P/.StudioActivity > /dev/null; sleep 4; svc "app opened again"
python3 tap.py 'ウィジェットの残量.*'; sleep 1; python3 tap.py '15分ごと.*'; sleep 2; svc "turned off"
adb logcat -d | grep -E "AndroidRuntime|FATAL|ForegroundService|chromium.*(ERROR|CONSOLE)|$P.*(Exception|crash)|AppWidgetHostView|InflateException|RemoteViews" | head -40
adb emu kill
