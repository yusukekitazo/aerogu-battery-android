# Writing without the reset button: the cable first, then the switch. And the half a change does not concern.
from ui import *
def W(a,t,ms=45000): a.pg.get_by_text(t,exact=False).first.wait_for(timeout=ms)
def check(name,ok,more=''): print('ok  ' if ok else 'FAIL',name,more)
wr=lambda a: json.loads(a.pg.evaluate('JSON.stringify(usb.written)'))
J=lambda a,x: a.pg.evaluate(x)
def right(a): a.tap('最新にする'); a.pg.locator('.seg button',has_text='右手').click(); a.tap('更新する')
OLD={s:{"sha":"a7e3ff5b","title":"x","time":"2026-12-19T03:00:00Z","checked":False,"id":i} for s,i in (("left","LLL"),("right","RRR"))}
f=lambda name,patch='@@ -1 +1 @@\n-a\n+b',**k: dict({'filename':name,'status':'modified','patch':patch},**k)
with sync_playwright() as pw:
    # nothing is asked of the keyboard before the cable is in
    a=App(pw,kb='false,false'); right(a); W(a,'右手をケーブルで'); n=J(a,'window.kb?.log.length??0'); a.pg.wait_for_timeout(900); a.shot('y_plug')
    check('not switched without a cable',J(a,'window.kb?.log.length??0')==n and J(a,'usb.asked')==0)
    J(a,"usb.answers=true;usb.comeback=1;usb.run('RRR')"); W(a,'完了',30000); check('cable, switch and write by itself',[x[0] for x in wr(a)]==['RRR'] and J(a,'usb.asked')==1,(wr(a),J(a,'usb.asked'))); a.shot('y_done'); check('no errors',not a.errs,a.errs); a.b.close()
    # the cable was in from the start
    a=App(pw); J(a,"usb.answers=true;usb.comeback=1;usb.run('RRR')"); right(a); W(a,'完了',30000); check('cable in beforehand: no question at all',[x[0] for x in wr(a)]==['RRR']); a.b.close()
    # the first switch does not take, the second does
    a=App(pw); J(a,"usb.answers=true;usb.switches=0;usb.comeback=1;usb.run('RRR')"); right(a); a.pg.wait_for_function('usb.asked==1'); J(a,'usb.switches=1'); W(a,'完了',30000); check('asked again by itself',J(a,'usb.asked')==2,J(a,'usb.asked')); a.b.close()
    # it never takes
    a=App(pw); J(a,"usb.answers=true;usb.switches=0;usb.run('RRR')"); right(a); W(a,'自動では切り替わりませんでした',30000); check('then the reset button is explained','USB端子の横の小さなボタン' in a.text() and J(a,'usb.asked')==2); check('no useless touch',a.pg.get_by_text('リセットを押さずに試す').count()==0); a.shot('y_hand')
    J(a,'usb.switches=1'); a.tap('もう一度、自動で切り替える'); W(a,'完了',30000); check('once more by itself',[x[0] for x in wr(a)]==['RRR']); a.b.close()
    # both halves; the right one stays on the cable after it was written
    a=App(pw); J(a,"usb.answers=true;usb.comeback=1;usb.run('RRR')"); a.tap('最新にする'); a.pg.locator('.seg button',has_text='両手').click(); a.tap('更新する'); W(a,'左手を書き込みモード',30000); a.pg.wait_for_timeout(500); check('the written half is not offered a touch',a.pg.get_by_text('リセットを押さずに試す').count()==0); check('told to unplug it','書き終わった手のケーブルを抜きます' in a.text()); a.shot('y_left')
    # the left half: its port cannot be opened, the drive can
    J(a,"usb.deny=1;usb.plug('LLL')"); W(a,'止まりました'); check('says what to do','素早く2回押してから' in a.text()); a.shot('y_stop'); J(a,'usb.deny=0'); a.tap('別の方法で書き込む（ドライブ）'); W(a,'今つないでいるのは左手'); a.tap('はい、左手です'); W(a,'完了',30000); check('written over the drive',[c[2]['file'] for c in a.calls if c[0]=='flash']==['aerogu34_left.uf2'],[c for c in a.calls if c[0]=='flash']); check('no errors',not a.errs,a.errs); a.b.close()
    # a change of the keymap and a module that is only added: the right half alone
    a=App(pw,versions=OLD,compare={'status':'ahead','files':[f('config/aerogu34.keymap'),f('config/west.yml','@@ -1 +1,2 @@\n a\n+b')]}); a.pg.wait_for_timeout(500); t=a.text(); check('left half: nothing new for it','変更なし' in t and '左手は書き込まなくて大丈夫' in t,t[:300]); a.shot('y_same'); a.tap('最新にする'); check('the right half is chosen',a.pg.locator('.seg button[aria-pressed=true]').first.inner_text()=='右手'); a.b.close()
    a=App(pw,versions=OLD,compare={'status':'ahead','files':[f('config/aerogu34_left.conf')]}); a.pg.wait_for_timeout(500); check('its own settings changed: both','変更なし' not in a.text()); a.tap('最新にする'); check('both are chosen',a.pg.locator('.seg button[aria-pressed=true]').first.inner_text()=='両手'); a.b.close()
    # connected, but it types to another device
    SIL="window.AeroguBle={connect(){setTimeout(()=>window.__aeroguBle('open','x'),30)},write(d){setTimeout(()=>window.__aeroguBle('written',''),1)},close(){}};"
    a=App(pw,pre=SIL); a.tap('設定'); a.tap('診断'); a.pg.wait_for_timeout(1500); t=a.text(); check('silent is not missing','返事がありません' in t and '入っていません' not in t,t[:300]); check('tells the keys back','を押したまま「' in t); a.shot('y_silent'); a.tap('ペアリング'); a.pg.wait_for_timeout(1500); check('the same for the pairings','返事がありません' in a.text()); check('no errors',not a.errs,a.errs); a.b.close()
