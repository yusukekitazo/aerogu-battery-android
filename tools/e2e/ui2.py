from ui import *
with sync_playwright() as pw:
    a=App(pw,kb='true,false'); a.tap('キー'); a.pg.wait_for_timeout(1500); print(a.text()[-900:][:0], [l for l in a.text().split('\n') if '試し' in l or 'つない' in l], a.errs); a.shot('live')
    a.pg.locator('.board button').nth(2).click(); a.pg.locator('.grid button',has_text='Z').click(); a.pg.wait_for_timeout(300); print('set',a.pg.evaluate('JSON.stringify(kb.set)'))
    a.tap('マウス'); a.tap('右クリック'); a.pg.wait_for_timeout(200); print('set',a.pg.evaluate('JSON.stringify(kb.set)'), [l for l in a.text().split('\n') if '試し' in l or 'FWに' in l])
    a.pg.locator('nav button').first.click(); a.pg.wait_for_timeout(200); print('closed',a.pg.evaluate('window.nclosed')); a.shot('home3'); a.tap('本体に残った設定'); a.shot('stored'); a.tap('本体に保存した割り当てを消す'); a.pg.wait_for_timeout(1500); print(a.pg.evaluate('JSON.stringify(kb.log.slice(0,3))'),a.text()[:400]); a.b.close()
    a=App(pw,kb='false,true'); a.tap('キー'); a.pg.wait_for_timeout(1200); a.pg.locator('.grid button',has_text='Z').click(); a.pg.wait_for_timeout(300); a.shot('locked'); print([l for l in a.text().split('\n') if 'ロック' in l]); a.b.close()
    a=App(pw,token=False); a.shot('notoken'); a.pg.locator('button',has_text='GitHubとつなぐ').click(); a.shot('token'); a.pg.fill('input','github_pat_'+'a'*30); a.tap('保存'); a.pg.wait_for_timeout(600); print('token',a.pg.evaluate('window.tok.length'),a.errs,'スリープ' in a.text()); a.b.close()
    a=App(pw,build='failure'); a.tap('ボール'); a.pg.locator('[role=switch]').first.click(); a.tap('ホーム'); a.tap('FWに反映する',False); a.tap('か所を反映する',False); a.pg.wait_for_timeout(1200); a.shot('fail'); print(a.text(), len(a.commits), a.files==F); a.tap('ホームに戻る'); print('まだFWに入れていない' in a.text()); a.b.close()
    a=App(pw,flash=False,kb='false,false'); a.tap('ボール'); a.pg.locator('[role=switch]').first.click(); a.tap('ホーム'); a.tap('FWに反映する',False); a.tap('か所を反映する',False); a.pg.wait_for_timeout(2500); print(a.text()); a.shot('flashfail'); print(a.pg.evaluate('saved.job'), a.errs); a.b.close()
    a=App(pw,address=None,name='',slots=[]); a.shot('first'); a.b.close()
    a=App(pw,slots=[slot('L',12,low=True),slot('R',50,unstable=True)]); a.shot('low'); a.tap('設定'); a.tap('前のFWに戻す'); a.pg.wait_for_timeout(300); a.shot('hist'); a.b.close()
    a=App(pw,w=884,h=1000,dark=False); a.tap('キー'); a.shot('wide_keys'); a.tap('ホーム'); a.shot('wide_home'); a.b.close()
