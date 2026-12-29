from ui import *
with sync_playwright() as pw:
    a=App(pw); print(a.errs, a.text()[:300]); a.shot('home')
    a.tap('キー'); a.pg.wait_for_timeout(300); a.shot('keys'); print(a.text()[:200])
    a.pg.locator('.board button').nth(12).click(); a.tap('操作'); a.pg.locator('.grid button',has_text='Tab').click(); a.shot('keys2')
    a.tap('コンボ'); a.shot('combos'); a.tap('追加'); a.pg.locator('.board button').nth(0).click(); a.pg.locator('.board button').nth(1).click(); a.pg.locator('.grid button',has_text='Esc').click(); a.shot('combo'); a.tap('決める')
    a.tap('マクロ'); a.shot('macros'); a.pg.locator('.row').first.click(); a.shot('macro')
    a.tap('ボール'); a.shot('ball')
    a.pg.locator('input[type=range]').first.fill('2000'); a.tap('ホーム'); a.shot('home2')
    a.tap('設定'); a.tap('スリープ'); a.shot('sleep'); a.tap('30分'); a.pg.locator('nav button').first.click(); a.tap('FWに反映する',False); a.shot('review'); print(a.text())
    a.tap('か所を反映する',False); a.pg.wait_for_timeout(1500); a.shot('p1'); print(a.text())
    print(a.errs, a.commits, len(a.commits))
    import difflib
    for f in F:
        d=[l for l in difflib.unified_diff(F[f].split('\n'),a.files[f].split('\n'),lineterm='',n=0) if not l.startswith('@@')]
        if d: print('\n'.join(d))
    print(a.pg.evaluate('JSON.stringify([saved.job,saved.target])'))
