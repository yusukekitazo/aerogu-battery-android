# Pairings: who is there, the layout for each, a new device, and the commit.
from ui import *
def check(name,ok,more=''): print('ok  ' if ok else 'FAIL',name,more)
JS="()=>[...document.querySelectorAll('#app main *')].filter(e=>e.getBoundingClientRect().right>innerWidth+1&&!e.closest('.seg')).length+[...document.querySelectorAll('.seg')].filter(e=>!e.textContent.includes('Mark1')&&e.scrollWidth>e.clientWidth+1).length"
with sync_playwright() as pw:
    for w in (344,412,884):
        a=App(pw,w=w,kb='false,false,"a7e3ff5"'); a.pg.wait_for_timeout(700); a.tap('ペアリングの状況と配列'); a.pg.wait_for_timeout(2000)
        card=lambda t: a.pg.locator('.card',has=a.pg.locator('h2',has_text=t)).first
        t=a.text(); check(f'{w}: who is there','このスマホ' in t and 'Fold' in t and 'PC' in t and 'Windows' in t and '空き: 4、5番' in t,t[:300].replace('\n',' ')); check(f'{w}: nothing sticks out',a.pg.evaluate(JS)==0,a.pg.evaluate(JS)); a.pg.screenshot(path=OUT+f'/p_{w}.png',full_page=True)
        if w!=412: a.b.close(); continue
        check('keys to switch','SpaceとBackspaceを押したまま「Y」' in t or 'を押したまま「Y」' in t,[l for l in t.split('\n') if '切り替え' in l]); check('warns of the keys that clear','押さないで' in t,[l for l in t.split('\n') if '押さないで' in l])
        a.tap('全部の相手をOSに合わせる'); a.pg.wait_for_timeout(200); a.pg.locator('.rule',has_text='Mac').get_by_text('JIS',exact=True).click(); a.pg.wait_for_timeout(200); card('PC').get_by_text('JIS',exact=True).click(); a.pg.wait_for_timeout(200)
        t=a.text(); check('says what happens now','今の相手（Mac）では、JIS、CtrlとCommandを入れ替え' in t and '今の相手（Android）では、US' in t); a.pg.screenshot(path=OUT+'/p_set.png',full_page=True)
        card('PC').get_by_text('名前',exact=True).click(); a.pg.wait_for_timeout(200); a.pg.locator('input').fill('会社のPC'); a.tap('保存'); a.pg.wait_for_timeout(1800); check('own name','会社のPC' in a.text() and '会社のPC' in a.pg.evaluate('saved.hosts'))
        a.pg.evaluate('__aeroguBack()'); a.pg.wait_for_timeout(300); t=a.text(); check('home lists them','会社のPC' in t and '3番・JIS' in t and '2番・JIS' in t and '1番・US' in t); a.pg.screenshot(path=OUT+'/p_home.png',full_page=True)
        a.tap('FWに反映する',False); a.tap('か所を反映する',False); a.pg.wait_for_timeout(3500)
        f=lambda n: next((v for k,v in a.files.items() if k.endswith(n)),''); k,y=f('aerogu34.keymap'),f('west.yml'); check('one commit, keymap and west.yml',len(a.commits)==1 and 'jis = <2 2 2 1 2 2>' in k and 'os-jis = <0 1 0>' in k and 'zmk-aerogu-host' in y); open(OUT+'/host.keymap','w').write(k); open(OUT+'/west.yml','w').write(y)
        check('only the right half','右手' in a.text() and '左手' not in a.text()); check('no errors',not a.errs,a.errs); a.b.close()
    a=App(pw,hosts={'list':[{'os':'','paired':False,'connected':False,'active':False,'address':'','name':''}]+[{'os':'Android' if i==0 else '','paired':i<1,'connected':True,'active':i==0,'address':'X' if i==0 else '','name':''} for i in range(5)],'names':{'X':'Fold 7'}}); a.pg.wait_for_timeout(500); check('last known without a connection','Fold 7' in a.text()); a.tap('ペアリングと配列を設定'); a.pg.wait_for_timeout(1500); t=a.text(); check('and says that it is old','今は読めません' in t and '前回の状況' in t and 'Fold 7' in t and '入力中' not in t,t[:200].replace('\n',' ')); a.b.close()
