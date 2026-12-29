# Looking for a newer firmware: by hand, and by itself while the app is open.
from ui import *
def check(name,ok,more=''): print('ok  ' if ok else 'FAIL',name,more if not ok else '')
def run(sha,**k): return dict({'head_sha':sha,'display_title':'版 '+sha},**k)
with sync_playwright() as pw:
    a=App(pw,w=360,h=1100,start=None); pg=a.pg
    a.runs=[run('aaaaaaa1')]; pg.clock.install(); pg.reload(); pg.clock.run_for(3000); pg.wait_for_timeout(600)
    def pass_time(ms): pg.clock.run_for(ms); pg.wait_for_timeout(500); pg.clock.run_for(2000); pg.wait_for_timeout(500)
    t=a.text(); check('the version and the button','aaaaaaa' in t and '最新のFWを確認' in t and '5分ごとに自動' in t,t[:900]); a.shot('f_home')
    n=a.poll; pass_time(3*60000); check('not before 5 minutes',a.poll==n,(n,a.poll))
    a.runs=[run('bbbbbbb2',status='in_progress',conclusion=None),run('aaaaaaa1')]; pass_time(3*60000); t=a.text(); check('one on its way is seen by itself','作っています: 版 bbbbbbb2' in t and '1分ごと' in t,t[:900]); a.shot('f_building')
    a.runs=[run('bbbbbbb2'),run('aaaaaaa1')]; pass_time(70000); t=a.text(); check('ready: told and shown','新しいFWができています' in t and 'bbbbbbb' in t and '作っています' not in t,t[:900]); a.shot('f_new')
    pg.evaluate('__aeroguPause()'); n=a.poll; pass_time(20*60000); check('quiet in the background',a.poll==n,(n,a.poll)); pg.evaluate('__aeroguResume()'); pass_time(1000); check('asks on return',a.poll>n)
    a.runs=[]; pg.get_by_role('button',name='最新のFWを確認').click(); pass_time(2000); t=a.text(); check('no answer is not "nothing new"','聞けませんでした' in t and '確かめました' not in t,t[:500])
    a.runs=[run('bbbbbbb2')]; pg.get_by_role('button',name='最新のFWを確認').click(); pass_time(2000); t=a.text(); check('asked by hand: told','確かめました' in t and 'bbbbbbb' in t and '聞けません' not in t,t[:500]); a.shot('f_asked')
    a.runs=[run('ccccccc3',conclusion='failure'),run('bbbbbbb2')]; pass_time(6*60000); t=a.text(); check('a failed build is told','作れませんでした: 版 ccccccc3' in t,t[:900])
    # Edits that are not in the firmware yet survive a newer firmware.
    a.tap('キー'); pass_time(500); pg.locator('.board .k').nth(1).click(); pass_time(100); pg.locator('.grid button',has_text='Z').first.click(); pass_time(300); check('an edit is there','反映する（1）' in a.text(),a.text()[:200]); before=pg.evaluate('saved.project'); shown=a.text(); a.runs=[run('ddddddd4'),run('bbbbbbb2')]; pass_time(6*60000); check('the screen being used stays',a.text()==shown)
    a.tap('ホーム'); pass_time(1000); t=a.text(); check('edits stay','まだFWに入れていない変更' in t and pg.evaluate('saved.project')==before,t[:700]); check('no errors',not [e for e in a.errs if 'Failed to load' not in e],a.errs); a.b.close()
