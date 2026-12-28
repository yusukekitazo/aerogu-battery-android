from ui import *
def W(a,t,ms=15000): a.pg.get_by_text(t,exact=False).first.wait_for(timeout=ms)
with sync_playwright() as pw:
    a=App(pw,kb='false,false'); a.pg.wait_for_timeout(1500); a.tap('ペアリングの状況と配列'); a.pg.wait_for_timeout(1200); a.tap('ペアリングをすべて消す'); W(a,'このスマホ'); a.shot('w_list'); a.tap('すべて消す'); a.shot('w_ask'); print('nothing yet',a.pg.evaluate('kb.unpaired.length')); a.tap('やめる'); a.tap('すべて消す'); a.tap('すべて消す'); W(a,'ペアリングを消しました'); a.shot('w_done'); print(a.pg.evaluate('JSON.stringify(kb.unpaired)'),a.errs); a.tap('Bluetooth設定を開く'); print(a.pg.evaluate('window.bt')); a.b.close()
    a=App(pw); a.tap('ペアリングの状況と配列'); a.pg.wait_for_timeout(1200); a.tap('ペアリングをすべて消す'); a.pg.wait_for_timeout(500); print(a.text()[:300]); a.b.close()
