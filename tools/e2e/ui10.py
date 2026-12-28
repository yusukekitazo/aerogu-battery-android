# Double tap, hold and combo timing; diagnosis; switching the connection.
from ui import *
def check(name,ok,more=''): print('ok  ' if ok else 'FAIL',name,more)
def has(a,t): return t in a.text()
def slide(a,name,v): a.pg.locator('label.slide',has_text=name).locator('input').evaluate("(e,v)=>{e.value=v;e.dispatchEvent(new Event('input'));e.dispatchEvent(new Event('change'))}",v)
km=lambda a: json.loads(a.pg.evaluate("saved.project"))['edited'].get('config/aerogu34.keymap') or [v for k,v in json.loads(a.pg.evaluate("saved.project"))['edited'].items() if k.endswith('.keymap')][0]
with sync_playwright() as pw:
    a=App(pw,kb='false,false,"a7e3ff5"'); a.tap('キー'); a.pg.wait_for_timeout(500)
    a.pg.locator('.board .k').nth(1).click(); a.pg.wait_for_timeout(150); a.shot('t_key'); a.tap('2回押したときを足す'); check('starts from the key','W' in a.pg.locator('.row').first.inner_text() and has(a,'のキーに付けます')); check('second press is asked for',a.pg.get_by_role('button',name='決める').is_disabled())
    a.tap('操作'); a.tap('Esc'); slide(a,'次に押すまで',180); a.shot('t_tap'); a.tap('決める'); t=a.text(); check('on the key','W、2回でEsc' in t); a.shot('t_done')
    k=km(a); check('written','app_tap_1: app_tap_1' in k and 'bindings = <&kp W>, <&kp ESCAPE>;' in k and 'tapping-term-ms = <180>;' in k and '&td_q_esc    &app_tap_1' in k)
    a.tap('ダブルタップを変える'); a.tap('3回押したときも足す'); a.tap('文字'); a.tap('Z'); a.tap('決める'); a.tap('コンボ'); a.pg.wait_for_timeout(100); a.pg.locator('.seg button',has_text='ダブルタップ').click(); a.pg.wait_for_timeout(100); a.shot('t_list'); check('all three listed','W、2回でEsc、3回でZ' in a.text() and 'Q、2回でEsc' in a.text())
    a.tap('W、2回でEsc、3回でZ'); a.tap('このダブルタップを消す'); check('in use: stays',has(a,'使っているので消せません')); a.pg.evaluate('__aeroguBack()'); a.pg.wait_for_timeout(100)
    a.pg.locator('.seg button',has_text='長押し').click(); a.pg.wait_for_timeout(100); a.shot('t_holds'); a.tap('層の長押し'); a.tap('バランス'); slide(a,'長押しになるまで',170); a.shot('t_hold'); a.tap('決める'); k=km(a); check('hold timing written','&lt {' in k and 'flavor = "balanced";' in k and 'tapping-term-ms = <170>;' in k and has(a,'0.17秒、バランス'))
    a.pg.locator('.seg button',has_text='コンボ').click(); a.pg.wait_for_timeout(100); a.pg.locator('.list .row').nth(1).click(); a.pg.wait_for_timeout(100); slide(a,'そろうまで',80); a.pg.locator('.seg button',has_text='Default').last.click(); a.shot('t_combo'); a.tap('決める'); check('combo timing written','layers = <0>;' in km(a) and 'timeout-ms = <80>;' in km(a))
    a.tap('キー'); a.pg.wait_for_timeout(300); a.pg.locator('button',has_text='反映する').click(); a.pg.wait_for_timeout(200); t=a.text(); a.shot('t_review'); check('review tells all',all(x in t for x in ['ダブルタップを追加','長押しの判定','コンボ（','W、2回でEsc、3回でZ']),t[:600]); check('no errors',not a.errs,a.errs); a.b.close()

    a=App(pw,kb='false,false,"a7e3ff5"'); a.pg.wait_for_timeout(500); a.tap('診断'); a.pg.wait_for_timeout(1500); t=a.text(); a.shot('d_health'); check('crash log','エラーで止まって再起動した' in t and '電圧の低下' in t and '異常の記録はありません' in t,t[:300]); check('device','a7e3ff5' in t and '1時間2分' in t and 'trackball@0' in t)
    a.tap('報告用の文章をコピー'); c=a.pg.evaluate('copied'); check('report without addresses','pc=0x27abc' in c and 'AA:BB' not in c and 'Fold' not in c); print(c)
    a.tap('キーの反応を確かめる'); a.pg.wait_for_timeout(900); check('counts from here','0 / 34' in a.text()); a.pg.evaluate("kb.state.counts.set(5,[1,0,0,0,0])"); a.pg.wait_for_timeout(700); t=a.text(); check('a press shows','1 / 34' in t and '40回中 3回' in t); a.shot('d_switches')
    n=a.pg.evaluate('nclosed||0'); a.pg.evaluate('__aeroguBack()'); a.pg.wait_for_timeout(600); check('leaving ends the connection',a.pg.evaluate('nclosed')>n); check('no errors',not a.errs,a.errs); a.b.close()

    a=App(pw,kb='false,false,"a7e3ff5"'); a.pg.wait_for_timeout(300); a.tap('ペアリングの状況と配列'); a.pg.wait_for_timeout(900); a.shot('c_hosts'); a.tap('この相手に切り替える'); a.pg.wait_for_timeout(900); check('switched',a.pg.evaluate('kb.state.active')==0)
    a.tap('Bluetoothに入力'); a.pg.wait_for_timeout(900); check('Bluetooth first',a.pg.evaluate('kb.state.usbFirst') is False and '切り替えられません' not in a.text()); check('no pairing was touched',a.pg.evaluate('kb.unpaired.length')==0); check('no errors',not a.errs,a.errs); a.b.close()

    a=App(pw); a.pg.wait_for_timeout(400); a.tap('ボール'); a.pg.wait_for_timeout(200); a.tap('スクロールの上下を反転'); slide(a,'ボールの向きの補正',-12); a.pg.wait_for_timeout(100); a.pg.locator('.rule button',has_text='縦').click(); a.pg.wait_for_timeout(100); a.pg.locator('.rule').scroll_into_view_if_needed(); a.shot('b_ball'); e=json.loads(a.pg.evaluate('saved.project'))['edited']; o=[v for k,v in e.items() if k.endswith('right.overlay')][0]; check('ball written','rotation-degrees = <348>;' in o and 'axis-snap-mode = <2>;' in o and '-12度' in a.text()); a.tap('ホーム'); a.tap('スリープ'); a.tap('2分'); a.shot('b_sleep'); a.pg.evaluate('__aeroguBack()'); a.pg.wait_for_timeout(100); a.tap('FWに反映する'); t=a.text(); check('told, for both halves',all(x in t for x in ['休止までの時間','スクロールの上下を反転','-12度'])); a.shot('b_review'); check('no errors',not a.errs,a.errs); a.b.close()

    a=App(pw,kb='false,false,"a7e3ff5"'); a.tap('キー'); a.pg.wait_for_timeout(900); a.tap('層を足す・消す・名前を変える'); a.shot('y_list'); a.pg.fill('input','ゲーム'); a.tap('足す'); a.pg.wait_for_timeout(200); a.shot('y_new'); check('on the new layer','ゲーム' in a.text() and '試し打ちはFWに反映したあと' in a.text())
    a.pg.locator('.board .k').nth(3).click(); a.pg.wait_for_timeout(100); n=a.pg.evaluate('kb.set.length'); a.tap('Z'); a.pg.wait_for_timeout(200); check('no trial on a layer the keyboard lacks',a.pg.evaluate('kb.set.length')==n)
    a.tap('層を足す・消す・名前を変える'); a.tap('Num1',False); check('a layer in use stays','この層へ移るキーがあります' in a.text() and a.pg.locator('button',has_text='を消す').count()==0,a.text()); a.shot('y_used'); a.pg.evaluate('__aeroguBack()'); a.pg.wait_for_timeout(100); check('back to the list','層を足す' in a.text())
    a.tap('ゲーム',False); a.tap('「ゲーム」を消す'); check('gone','ゲーム' not in a.text()); a.pg.evaluate('__aeroguBack()'); a.pg.wait_for_timeout(200); check('nothing left to flash','反映する（' not in a.text()); check('no errors',not a.errs,a.errs); a.b.close()
