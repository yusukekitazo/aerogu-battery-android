# Batteries in real time.
from ui import *
def check(name,ok,more=''): print('ok  ' if ok else 'FAIL',name,more)
with sync_playwright() as pw:
    a=App(pw,h=620); w=lambda: a.pg.evaluate('(window.watches||[]).at(-1)'); push=lambda l,r,**k: (a.pg.evaluate('x=>__aeroguBattery(x)',{'slots':[slot('L',l,**k),slot('R',r,**k)],'error':'未接続' if k else None}),a.pg.wait_for_timeout(100))
    check('home listens',w() is True)
    top=lambda: a.pg.evaluate("[scrollY,...[...document.querySelectorAll('*')].map(e=>e.scrollTop)].reduce((x,y)=>Math.max(x,y))"); a.pg.mouse.move(200,400); a.pg.mouse.wheel(0,300); a.pg.wait_for_timeout(300); y=top(); push(71,42); t=a.text(); check('a new value shows by itself','71%' in t and '42%' in t and '自動で更新中' in t); check('and nothing moves',top()==y>0,(y,top())); a.pg.mouse.wheel(0,-900); a.pg.wait_for_timeout(300); a.shot('l_home')
    push(71,42,fresh=False); t=a.text(); check('keyboard gone','未接続' in t and '前回の値' in t and '自動で更新中' not in t)
    a.tap('キー'); check('not on other screens',w() is False); push(10,11); check('no redraw there','10%' not in a.text()); a.tap('ホーム'); a.pg.wait_for_timeout(300); check('back home listens again',w() is True and a.pg.evaluate('typeof __aeroguBattery')=='function')
    a.pg.evaluate('__aeroguPause()'); check('leaving the app ends it',w() is False); a.pg.evaluate('__aeroguResume()'); a.pg.wait_for_timeout(300); check('coming back starts it',w() is True)
    a.tap('設定'); a.tap('ウィジェットの残量'); a.shot('l_set'); a.tap('5分ごと'); check('every 5 minutes',a.pg.evaluate('liveSet')==5); a.shot('l_five'); a.tap('リアルタイム'); check('turned on',a.pg.evaluate('liveSet')==0); a.pg.evaluate('__aeroguBack()'); a.pg.wait_for_timeout(200); check('home says so','リアルタイム' in a.text()); check('no errors',not a.errs,a.errs); a.b.close()
