from ui import *
def W(a,t,ms=15000): a.pg.get_by_text(t,exact=False).first.wait_for(timeout=ms)
V={"right":{"sha":"a7e3ff5b","title":"x","time":"2026-12-19T03:00:00Z","checked":False,"id":"RRR"}}
with sync_playwright() as pw:
    a=App(pw,kb='false,false',versions=V); a.pg.wait_for_timeout(2500); print([l for l in a.text().split('\n') if '確かめ' in l or 'まだ前' in l], a.pg.evaluate('saved.versions')); a.shot('v_read')
    a.tap('最新にする'); a.tap('更新する'); W(a,'右手にケーブルをさしてください'); a.shot('v_cable'); print('auto bootloader ok',a.errs); a.b.close()
    V['right']['sha']='bbbbbbb'; a=App(pw,kb='false,false',versions=V); a.pg.wait_for_timeout(2500); print([l for l in a.text().split('\n') if '確かめ' in l or 'まだ前' in l]); a.b.close()
    a=App(pw,w=884,h=1000,dark=False,versions=V); a.shot('v_wide'); a.b.close()
