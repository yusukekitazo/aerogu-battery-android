from ui import *
import sys
def W(a,t,ms=45000): a.pg.get_by_text(t,exact=False).first.wait_for(timeout=ms)
with sync_playwright() as pw:
    # both halves, latest
    a=App(pw); a.shot('v_home'); a.tap('最新にする'); a.shot('v_update'); a.tap('更新する'); W(a,'右手を書き込みモード'); a.shot('v_boot')
    a.pg.evaluate("usb.plug('RRR')"); W(a,'右手に書き込んでいます'); a.pg.wait_for_timeout(300); a.shot('v_write'); W(a,'左手を書き込みモード'); a.shot('v_left')
    a.pg.evaluate("usb.plug('LLL')"); W(a,'完了',30000); a.shot('v_done'); print('written',a.pg.evaluate('JSON.stringify(usb.written)'),a.pg.evaluate('saved.versions'),a.pg.evaluate('saved.job'),a.errs)
    a.tap('ホームに戻る'); a.shot('v_home2'); v=json.loads(a.pg.evaluate('saved.versions')); a.b.close()
    # wrong half plugged
    a=App(pw,versions=v); a.tap('入れ直す'); a.pg.locator('.seg button',has_text='左手').click(); a.tap('更新する'); W(a,'左手を書き込みモード'); a.pg.evaluate("usb.plug('RRR')"); W(a,'つながっているのは右手です'); print('wrong half refused',a.pg.evaluate('usb.written.length')); a.shot('v_wrong'); a.b.close()
    # cut, then again
    a=App(pw,versions=v); a.tap('入れ直す'); a.pg.locator('.seg button',has_text='右手').click(); a.tap('更新する'); W(a,'右手を書き込みモード'); a.pg.evaluate("usb.cut=50000;usb.plug('RRR')"); W(a,'書き込みが止まりました'); print(a.text()[:200]); a.tap('もう一度書き込む'); W(a,'完了',30000); print('after retry',a.pg.evaluate('JSON.stringify(usb.written)'),a.errs); a.b.close()
    # swapped files
    a=App(pw); a.swap={'aerogu34_right.uf2':'aerogu34_left.uf2'}; a.tap('最新にする'); a.tap('更新する'); W(a,'反対の手のFW'); print('swap refused'); a.b.close()
    # local file
    a=App(pw); a.tap('設定'); a.tap('手元のFWファイルを書き込む'); a.tap('ファイルを選ぶ'); a.pg.wait_for_timeout(500); a.shot('v_file'); print(a.text()[-120:].replace('\n',' ')); a.tap('書き込む'); W(a,'左手を書き込みモード'); a.pg.evaluate("usb.plug('LLL')"); W(a,'完了',30000); a.shot('v_filedone'); print(a.pg.evaluate('JSON.stringify(usb.written)'))
    a.tap('ホームに戻る'); a.tap('設定'); a.tap('手元のFWファイルを書き込む'); a.pick='settings_reset.uf2'; a.tap('ほかのファイルを選ぶ'); a.pg.wait_for_timeout(400); print('reset:', [l for l in a.text().split('\n') if 'settings_reset' in l], a.pg.get_by_text('書き込む',exact=True).count()); a.b.close()
    # publish uses usb; drive fallback; deny
    a=App(pw); a.tap('ボール'); a.pg.locator('[role=switch]').first.click(); a.tap('ホーム'); a.tap('FWに反映する'); a.tap('か所を反映する',False); W(a,'右手を書き込みモード'); a.pg.evaluate("usb.deny=1;usb.plug('RRR')"); W(a,'許可されません'); a.tap('もう一度書き込む'); W(a,'今つないでいるのは'); a.shot('v_which'); a.pg.evaluate("usb.deny=0"); a.tap('はい、右手です'); W(a,'完了',30000); print('publish ok',a.pg.evaluate('saved.versions')); a.b.close()
    a=App(pw); a.tap('最新にする'); a.pg.locator('.seg button',has_text='右手').click(); a.tap('更新する'); W(a,'右手を書き込みモード'); a.pg.evaluate("usb.plug('RRR',false)"); W(a,'完了',30000); print('drive', [c[0] for c in a.calls if c[0]=='flash']); a.b.close()
    a=App(pw); a.tap('最新にする'); a.tap('更新する'); W(a,'右手を書き込みモード'); a.tap('やめる'); a.pg.wait_for_timeout(800); print('cancel', '続きから進める' in a.text()); a.tap('やめる'); print('最新にする' in a.text()); a.b.close()
