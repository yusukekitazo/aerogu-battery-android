# Settings per connection, from the switch to the commit.
from ui import *
def check(name,ok,more=''): print('ok  ' if ok else 'FAIL',name,more)
JS="()=>[...document.querySelectorAll('#app main *')].filter(e=>e.getBoundingClientRect().right>innerWidth+1&&!e.closest('.seg')).length+[...document.querySelectorAll('.seg')].filter(e=>e.scrollWidth>e.clientWidth+1).length"
with sync_playwright() as pw:
    for w in (344,412,884):
        a=App(pw,w=w,kb='false,false,"a7e3ff5"'); a.pg.wait_for_timeout(700); a.tap('接続先ごとの設定'); a.pg.wait_for_timeout(1500)
        t=a.text(); check(f'{w}: systems shown','Android' in t and 'Mac' in t and 'ペアリングなし' in t); check(f'{w}: nothing sticks out',a.pg.evaluate(JS)==0,a.pg.evaluate(JS)); a.shot(f'h_{w}')
        if w!=412: a.b.close(); continue
        cards=a.pg.locator('.card'); bt1=cards.nth(2)
        a.tap('全部を「Macなら自動で入れ替え」にする'); bt1=a.pg.locator('.card').nth(2); bt1.get_by_text('JIS',exact=True).click(); a.pg.wait_for_timeout(200)
        check('chosen',a.pg.locator('.card').nth(2).locator('[aria-pressed=true]').all_inner_texts()==['自動','JIS'])
        a.pg.evaluate('__aeroguBack()'); a.pg.wait_for_timeout(200); check('home counts','Mac・JIS' in a.text()); a.tap('FWに反映する',False); a.shot('h_review'); a.tap('か所を反映する',False); a.pg.wait_for_timeout(3500)
        f=a.commits[0] if a.commits else {}; check('one commit with two files',len(a.commits)==1,str(f)[:200])
        k=a.files['aerogu34.keymap'] if 'aerogu34.keymap' in a.files else a.files.get('config/aerogu34.keymap',''); y=a.files.get('west.yml') or a.files.get('config/west.yml',''); check('keymap and west.yml',('command = <2 2 2 2 2 2>' in k and 'jis = <0 1 0 0 0 0>' in k and 'zmk-aerogu-host' in y)); open(OUT+'/host.keymap','w').write(k); open(OUT+'/west.yml','w').write(y)
        check('only the right half',('右手' in a.text()) and '左手' not in a.text()); check('no errors',not a.errs,a.errs); a.b.close()
