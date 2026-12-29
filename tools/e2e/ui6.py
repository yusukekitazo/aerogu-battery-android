# Things that go wrong: slow networks, lost answers, the wrong half, other keyboards.
from ui import *
import re,time
def W(a,t,ms=45000): a.pg.get_by_text(t,exact=False).first.wait_for(timeout=ms)
def check(name,ok,more=''): print('ok  ' if ok else 'FAIL',name,more)
def lines(a,*w): return [l for l in a.text().split('\n') if any(x in l for x in w)]
RIGHT={"right":{"sha":"c1","title":"x","time":"2026-12-19T03:00:00Z","checked":False,"id":"RRR"}}
# Holds back the calls that match, for about two seconds.
HOLD="""const c0=AeroguApp.call; AeroguApp.call=async(i,k,a)=>{ if(%s) for(let n=0;n<2;n++) await new Promise(r=>setTimeout(r,7900)); c0(i,k,a) };"""
class Lost(App):
    """GitHub took the change, but the phone never got the answer."""
    armed=True
    def call(s,kind,arg):
        r=super().call(kind,arg)
        if s.armed and kind=='github':
            a=json.loads(arg)
            if a['method']=='PATCH': s.armed=False; return {'status':0,'body':''}
        return r
with sync_playwright() as pw:
    a=App(pw,pre=HOLD%"a.includes('/actions/runs?')",kb='false,false,""',versions=RIGHT); a.pg.wait_for_timeout(5000); v=json.loads(a.pg.evaluate('saved.versions||"null"')); check('firmware without a commit is recognised even when GitHub is slow',bool(v) and v['right']['sha']=='c1' and bool(lines(a,'新しい版で動いている')),v); a.b.close()
    # cut while writing the right half, then the other half is plugged in; nothing known about it
    a=App(pw); a.tap('最新にする'); a.pg.locator('.seg button',has_text='右手').click(); a.tap('更新する'); W(a,'右手をケーブルで'); a.pg.evaluate("usb.cut=50000;usb.plug('RRR')"); W(a,'書き込みが止まりました'); a.pg.evaluate("usb.plug('LLL')"); a.tap('もう一度書き込む'); a.pg.wait_for_timeout(6000); w=a.pg.evaluate('JSON.stringify(usb.written)'); check('right firmware is not written to the left half after a retry',w=='[]',w); a.shot('x_other'); a.b.close()
    # give up a job for both halves, then write only the right one
    a=App(pw); a.tap('最新にする'); a.tap('更新する'); W(a,'右手をケーブルで'); a.tap('やめる'); a.pg.wait_for_timeout(900); a.tap('やめる'); a.tap('最新にする'); a.pg.locator('.seg button',has_text='右手').click(); a.tap('更新する'); W(a,'右手をケーブルで'); a.pg.evaluate("usb.plug('RRR')"); W(a,'完了',30000); check('only the written half is shown as done',not lines(a,'LEFT'),lines(a,'LEFT','RIGHT')); a.shot('x_done'); a.b.close()
    a=Lost(pw); a.tap('ボール'); a.pg.locator('[role=switch]').first.click(); a.tap('ホーム'); a.tap('FWに反映する',False); a.tap('か所を反映する',False); a.pg.wait_for_timeout(1500)
    saved=json.loads(a.pg.evaluate('saved.project')); files=dict(a.files); a.tap('ホームに戻る'); a.tap('FWに反映する',False); a.tap('か所を反映する',False); a.pg.wait_for_timeout(3500); check('lost answer: goes on to the firmware, one commit',bool(lines(a,'右手をケーブルで')) and len(a.commits)==1,(len(a.commits),a.text()[:160].replace('\n',' '))); a.b.close()
    a=App(pw,project=saved,start=files,target={'repo':'y/zmk-keyboard-aerogu34','branch':'main','path':'config/aerogu34.keymap'}); a.pg.wait_for_timeout(600); check('lost answer, then the app was closed: says it is on GitHub',bool(lines(a,'変更はGitHubに入っています')) and not lines(a,'取り消しました','まだFWに入れていない'),lines(a,'GitHub','まだ')); a.b.close()
    a=App(pw,flash=False,pre=HOLD%"k==='flash'"); a.tap('最新にする'); a.tap('更新する'); W(a,'右手をケーブルで'); a.tap('さしても進まないとき'); W(a,'右手を書き込みモード'); a.tap('進まないとき：ドライブで書き込む'); a.pg.wait_for_timeout(300); check('waiting for the drive can be stopped',a.pg.get_by_text('やめる',exact=True).count()==1); a.tap('やめる'); a.pg.wait_for_timeout(2600); check('and goes back home',a.pg.evaluate('window.stopped')==1 and '続きから進める' in a.text(),a.text()[:100]); a.b.close()
    # keyboards whose halves Android cannot tell apart, and one that is not split
    a=App(pw,slots=[slot('1',61),slot('2',62)]); t=a.text(); check('two batteries without names are shown','61%' in t and '62%' in t); a.shot('x_12'); a.b.close()
    a=App(pw,slots=[slot('1',61)]); t=a.text(); check('a single battery is shown','61%' in t,t[:120].replace('\n',' ')); a.shot('x_1'); a.b.close()
    # the folded Z Fold is narrow: nothing may stick out of its pane
    a=App(pw,w=344,h=800,slots=[slot('L',84,unstable=True),slot('R',50,fresh=False)]); out=a.pg.evaluate("[...document.querySelectorAll('.half *')].filter(e=>e.getBoundingClientRect().right>e.closest('.half').getBoundingClientRect().right).map(e=>e.textContent)"); check('narrow screen: chips stay inside',out==[],out); a.shot('x_narrow'); a.b.close()
