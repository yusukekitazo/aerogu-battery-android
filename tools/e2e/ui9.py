# Writing: two files at once, the wrong board, the touch, a restart that is missing.
from ui import *
def W(a,t,ms=45000): a.pg.get_by_text(t,exact=False).first.wait_for(timeout=ms)
def check(name,ok,more=''): print('ok  ' if ok else 'FAIL',name,more)
def pick(a,files):
    a.tap('設定'); a.tap('手元のFWファイルを書き込む'); a.pick=files; a.tap('ファイルを選ぶ'); a.pg.wait_for_timeout(500)
wr=lambda a: json.loads(a.pg.evaluate('JSON.stringify(usb.written)'))
with sync_playwright() as pw:
    a=App(pw); pick(a,'aerogu34_left.uf2,aerogu34_right.uf2'); t=a.text(); check('two files, right first',t.index('1. aerogu34_right')<t.index('2. aerogu34_left')); a.shot('w_two'); a.tap('2つを順番に書き込む'); W(a,'右手をケーブルで'); a.pg.evaluate("usb.comeback=1;usb.plug('RRR')"); W(a,'左手を書き込みモード',20000); a.pg.evaluate("usb.plug('LLL')"); W(a,'完了',30000); check('written one after the other',[x[0] for x in wr(a)]==['RRR','LLL'],wr(a)); check('restart seen','動き出したのを確認' in a.text()); a.shot('w_done'); a.b.close()
    a=App(pw); pick(a,'aerogu34_left.uf2,aerogu34_left.uf2'); check('twice the same half refused','2つとも左手' in a.text() and a.pg.get_by_text('書き込む',exact=True).count()==0); a.b.close()
    a=App(pw); pick(a,'aerogu34_left.uf2'); a.tap('書き込む'); W(a,'左手を書き込みモード'); a.pg.evaluate("usb.pid=0x2f;usb.plug('X')"); W(a,'ではないかもしれません'); a.pg.wait_for_timeout(300); check('unknown board asks first',wr(a)==[]); a.shot('w_board'); a.tap('やめる'); a.pg.wait_for_timeout(600); check('and nothing was written',wr(a)==[]); a.b.close()
    a=App(pw,start=dict(F,**{'aerogu34_left.conf':F['aerogu34_left.conf']+'\n# zmk-feature-cdc-acm-bootloader-trigger\n'})); pick(a,'aerogu34_left.uf2'); a.tap('書き込む'); W(a,'左手を書き込みモード'); a.pg.wait_for_timeout(300); check('no touch without a cable',a.pg.get_by_text('リセットを押さずに試す',exact=False).count()==0); a.pg.evaluate("usb.run('LLL')"); W(a,'リセットを押さずに試す'); a.shot('w_touch'); a.tap('リセットを押さずに試す（対応FWだけ）'); W(a,'このFWは対応していない'); check('firmware without it: says so, offers it no more',a.pg.get_by_text('リセットを押さずに試す',exact=False).count()==0)
    a.pg.evaluate("usb.touchable=1;usb.run('LLL')"); W(a,'リセットを押さずに試す'); a.tap('リセットを押さずに試す（対応FWだけ）'); W(a,'今つないでいるのは左手'); a.tap('はい、左手です'); W(a,'完了',30000); check('touch, then written',[x[0] for x in wr(a)]==['LLL']); check('not seen as a keyboard is no failure','抜けたのを確認' in a.text()); a.b.close()
    a=App(pw); pick(a,'aerogu34_left.uf2'); a.tap('書き込む'); W(a,'左手を書き込みモード'); a.pg.evaluate("usb.stuck=1;usb.plug('LLL')"); W(a,'再起動しません',30000); check('no restart is told, and can be repeated','もう一度書き込む' in a.text()); check('no errors',not a.errs,a.errs); a.b.close()
    a=App(pw,kb='false,false,"a7e3ff5"'); a.tap('最新にする'); a.pg.locator('.seg button',has_text='右手').click(); a.tap('更新する'); W(a,'右手をケーブルで'); a.pg.evaluate("usb.run('RRR')"); W(a,'自動では切り替わりませんでした',20000); check('asked but nothing came: tells how by hand','リセットボタンを素早く2回' in a.text()); a.shot('w_late'); a.b.close()
