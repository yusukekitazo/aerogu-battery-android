export PATH=$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH
P=jp.aerogu.battery
emulator -avd t -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect -no-snapshot > emu.log 2>&1 &
timeout 90 adb wait-for-device || { cat emu.log; exit 1; }; until [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ]; do sleep 3; done; sleep 20
adb root > /dev/null; sleep 3; adb wait-for-device
adb install app/build/outputs/apk/debug/app-debug.apk | tail -1
adb shell pm grant $P android.permission.BLUETOOTH_CONNECT
shot() { sleep $2; adb exec-out screencap -p > $1.png; convert $1.png -resize 45% -quality 60 $1.jpg; echo "IMG $1 $(base64 -w0 $1.jpg)"; }
which convert || sudo apt-get install -y -q imagemagick > /dev/null
adb shell am start -W -n $P/.MainActivity | grep -E 'Status|Error'; shot main 12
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
import time
for turn in range(5):
  sh('uiautomator','dump','/sdcard/u.xml'); s=sh('cat','/sdcard/u.xml')
  hits=[]
  for n in re.findall(r'<node[^>]*>',s):
      t=(re.search(r' text="([^"]*)"',n) or [0,''])[1] or (re.search(r'content-desc="([^"]*)"',n) or [0,''])[1]; b=list(map(int,re.findall(r'\d+',re.search(r'bounds="([^"]*)"',n)[1])))
      if re.fullmatch(sys.argv[1],t,re.I): hits.append(((b[0]+b[2])//2,(b[1]+b[3])//2))
  if hits: break
  time.sleep(2)
print('TAP',sys.argv[1],hits)
if not hits: print('TEXTS',re.findall(r'(?:text|content-desc)="([^"]+)"',s)[:25])
if hits: sh('input','tap',*map(str,hits[-1]))
Q
adb push prefs.xml /data/local/tmp/p.xml > /dev/null
U=$(adb shell stat -c %U:%G /data/data/$P | tr -d '\r')
adb shell "mkdir -p /data/data/$P/shared_prefs; cp /data/local/tmp/p.xml /data/data/$P/shared_prefs/aerogu_battery.xml; chown -R $U /data/data/$P/shared_prefs; restorecon -R /data/data/$P"
adb logcat -c
adb shell am start -W -n $P/.MainActivity | grep -E 'Status|Error'; shot main2 12
python3 tap.py 設定 | tee t.txt; grep -q '\[\]' t.txt && adb shell input tap 979 2253; sleep 2; adb shell input swipe 540 1800 540 200 300; sleep 1; python3 tap.py 'ウィジェットを追加.*'; shot sizes 3
top() { adb shell dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity' | tr -s ' '; }
for t in 4×2 2×2; do python3 tap.py "$t.*"; sleep 4; python3 tap.py '(add|追加)( to home screen)?'; sleep 4; done
adb shell input keyevent HOME; shot home 4; echo "TOP home: $(top)"
adb logcat -c
cat > face.py <<'Q'
import re,subprocess,sys
sh=lambda *a: subprocess.run(['adb','shell',*a],capture_output=True).stdout.decode()
sh('uiautomator','dump','/sdcard/u.xml'); s=sh('cat','/sdcard/u.xml'); f=[]
for n in re.findall(r'<node[^>]*>',s):
    d=re.search(r'content-desc="([^"]*)"',n)[1]
    if '%' in d and 'aerogu' in n: f.append((d,list(map(int,re.findall(r'\d+',re.search(r'bounds="([^"]*)"',n)[1])))))
print('FACES',f); i=int(sys.argv[1])
if i<len(f): b=f[i][1]; sh('input','tap',str((b[0]+b[2])//2),str(b[1]+(b[3]-b[1])//3))
Q

settings() { adb shell am start -n $P/.StudioActivity -a jp.aerogu.battery.OPEN_home > /dev/null; sleep 3; python3 tap.py 設定; sleep 1; adb shell input swipe 540 1800 540 200 300; sleep 1; }
page2() { adb shell input keyevent HOME; sleep 2; adb shell input swipe 950 1200 100 1200 200; sleep 2; }
entry() { adb shell cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER | grep aerogu | tr '\n' ' '; }
echo "TOP entry: $(entry)"
settings; python3 tap.py 'ウィジェットの背景.*'; shot look 3
python3 tap.py スモーク; sleep 2; adb shell input swipe 540 1500 540 700 300; sleep 1
python3 - <<'Q'
import subprocess,re
sh=lambda *a: subprocess.run(['adb','shell',*a],capture_output=True).stdout.decode()
sh('uiautomator','dump','/sdcard/u.xml'); s=sh('cat','/sdcard/u.xml')
for n in re.findall(r'<node[^>]*>',s):
    if 'SeekBar' in n:
        b=list(map(int,re.findall(r'\d+',re.search(r'bounds="([^"]*)"',n)[1]))); print('TAP slider',b); sh('input','tap',str(int(b[0]+(b[2]-b[0])*.6)),str((b[1]+b[3])//2))
Q
sleep 2; shot smoke60 1; echo "TOP prefs: $(adb shell cat /data/data/$P/shared_prefs/aerogu_battery.xml | grep -oE 'widget_c[a-z]*"[^/]*' | tr '\n' ' ')"
page2; shot home60 2
adb shell am force-stop $P; page2; shot after_stop 2
put() { adb shell am force-stop $P; adb shell "sed -i -E 's|<string name=\"widget_color\">[^<]*</string>|<string name=\"widget_color\">$1</string>|; s|name=\"widget_clear\" value=\"[0-9]*\"|name=\"widget_clear\" value=\"$2\"|' /data/data/$P/shared_prefs/aerogu_battery.xml"; adb shell am start -W -n $P/.StudioActivity > /dev/null; sleep 6; adb shell cmd uimode night yes; sleep 1; adb shell cmd uimode night no; python3 tap.py ホーム; sleep 3; page2; }
put '#f7f8fa' 100; shot white100 2
put '' 50; shot armor50 2
put '#cdbb9a' 0; shot sand0 2
settings; python3 tap.py 'アイコン.*'; shot icons 2; python3 tap.py 青; shot icons2 3; echo "TOP after the icon: $(top)"; echo "TOP entry: $(entry)"
page2; python3 face.py 0; sleep 4; echo "TOP face with another icon: $(top)"
adb shell input keyevent HOME; sleep 2; adb shell input swipe 540 1900 540 500 250; shot drawer 4; python3 tap.py 'aerogu Studio'; sleep 4; echo "TOP opened by the new icon: $(top)"; echo "TOP tasks: $(adb shell dumpsys activity activities | grep -c 'Hist .*StudioActivity')"
settings; python3 tap.py 'アイコン.*'; sleep 1; python3 tap.py スモーク; sleep 3; echo "TOP entry: $(entry)"
adb logcat -d | grep -E "AndroidRuntime|FATAL|chromium.*(ERROR|CONSOLE)|$P.*(Exception|crash)|InflateException" | head -20 | cut -c1-300
adb emu kill
