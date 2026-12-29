import json,base64,os,sys,hashlib
from playwright.sync_api import sync_playwright
H=os.path.dirname(os.path.abspath(__file__)); R=os.path.join(H,'..','..','')
R=os.path.normpath(R)+'/'
FW=os.environ.get('AEROGU_FW') or sys.exit('AEROGU_FW: folder with the .uf2 files of a real build')
OUT=os.path.join(H,'out'); os.makedirs(OUT,exist_ok=True); B=R+'studio/test/boards/aerogu34/'
F={f:open(B+f).read() for f in os.listdir(B)}
DEV=[{'address':'A','name':'Aerogu34'},{'address':'B','name':'Aerogu38'},{'address':'C','name':'Galaxy Buds'}]
PATHS={f:('config/' if f.endswith(('.keymap','.yml')) else 'boards/shields/aerogu34/')+f for f in F}
def slot(l,p,**k): return dict({'label':l,'percent':p,'fresh':True,'low':False,'unstable':False,'timeMs':1798370000000},**k)
class App:
    def __init__(s,pw,token=True,build='success',ble=True,flash=True,kb=None,pre='',start=None,compare=None,w=412,h=900,**info):
        s.b=pw.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox','--allow-file-access-from-files'])
        s.pg=s.b.new_page(viewport={'width':w,'height':h},device_scale_factor=2); s.errs=[]; s.pg.on('pageerror',lambda e:s.errs.append(str(e))); s.pg.on('console',lambda m:m.type=='error' and s.errs.append(m.text))
        s.files=dict(start or F); s.commits=[]; s.blobs={}; s.trees={}; s.calls=[]; s.poll=0; s.build=build; s.flash=flash; s.head='h0'; s.swap=None; s.pick='aerogu34_left.uf2'; s.compare=compare
        s.info=dict({'dark':True,'look':{'color':'','clear':0},'icon':'smoke','theme':'auto','live':False,'minutes':15,'hosts':None,'versions':None,'permission':True,'bluetooth':True,'devices':DEV,'address':'A','name':'Aerogu34','hasToken':token,'slots':[slot('L',84),slot('R',83)],'target':None,'job':None,'project':None},**info)
        s.pg.expose_function('__py',s.call)
        s.pg.add_init_script("""const st=setTimeout; window.setTimeout=(f,ms,...a)=>st(f,ms>=8000?60:ms>50?ms/8:ms,...a);
        window.saved={}; window.AeroguApp={info:()=>JSON.stringify(%s),select(a,n){},save(a,k,j){saved[k]=j},setToken(t){window.tok=t},openUrl(u){window.url=u},addWidget(){},setWidgetLook(c,n){window.look=[c,n]},widgetPicture(c,n){window.pic=[c,n];return 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='},setIcon(i){window.ic=i},setTheme(t){window.th=t},openBluetooth(){window.bt=1},askPermission(){},keepAwake(){},stopDrive(){window.stopped=1},watch(o){(window.watches??=[]).push(o)},setWidgetTime(o){window.liveSet=o},copy(t){window.copied=t},call:async(i,k,a)=>window.__aeroguApp(i,k.startsWith('usb')?await window.usb.call(k,JSON.parse(a)):await __py(k,a).then(r=>{if(k==='flash'&&r.ok)window.usb.dev=null;return r}))};
        window.AeroguBle={connect(){window.__aeroguBle(%s,'x')},write(d){},close(){}};"""%(json.dumps(s.info),"'closed'"))
        s.pg.add_init_script('window.kbSource=%s;'%json.dumps(F['aerogu34.keymap'])+open(OUT+'/usb.js').read())
        if kb: s.pg.add_init_script(open(OUT+'/kb.js').read()+';makeKeyboard(%s,%s)'%(json.dumps(F['aerogu34.keymap']),kb))
        if pre: s.pg.add_init_script(pre)
        s.pg.goto('file://'+R+'app/src/main/assets/ui/index.html'); s.pg.wait_for_timeout(900)
    def sha(s,t): return hashlib.sha1(b'blob %d\0'%len(t.encode())+t.encode()).hexdigest()
    def call(s,kind,arg):
        a=json.loads(arg); s.calls.append((kind,a.get('method'),a.get('path') or a))
        if kind=='battery': return {'slots':s.info['slots'],'error':None}
        if kind=='image': return {'data':base64.b64encode(open(FW+'/'+(s.swap or {}).get(a['file'],a['file']),'rb').read()).decode()}
        if kind=='pickFile': return {'files':[{'name':n,'size':404480} for n in s.pick.split(',')]}
        if kind=='download': return {'files':['aerogu34_left.uf2','aerogu34_right.uf2','aerogu34_right_prospector.uf2','settings_reset.uf2']}
        if kind=='flash': return {'ok':s.flash,'message':'' if s.flash else 'ドライブが見つかりません'}
        P=a['path']; r=lambda o,c=200:{'status':c,'body':json.dumps(o)}; bd=json.loads(a['body']) if a['body'] else None
        if P.startswith('/user/repos'): return r([{'full_name':'y/zmk-keyboard-aerogu34','default_branch':'main','archived':False},{'full_name':'y/zmk-keyboard-aerogu38','default_branch':'main','archived':False}])
        if a['method']=='GET' and '/git/blobs/' in P:
            t={s.sha(v):v for v in list(s.files.values())+list(F.values())}[P.split('/')[-1]]; return r({'content':base64.b64encode(t.encode()).decode(),'encoding':'base64'})
        if a['method']=='POST' and '/git/blobs' in P: t=bd['content'] if bd.get('encoding')!='base64' else base64.b64decode(bd['content']).decode(); s.blobs[s.sha(t)]=t; return r({'sha':s.sha(t)},201)
        if a['method']=='POST' and '/git/trees' in P: s.trees['t%d'%len(s.trees)]=bd; return r({'sha':'t%d'%(len(s.trees)-1)},201)
        if a['method']=='POST' and '/git/commits' in P: s.commits.append(bd); return r({'sha':'c%d'%len(s.commits)},201)
        if a['method']=='PATCH':
            for e in s.trees[s.commits[-1]['tree']]['tree']:
                t=e.get('content') or s.blobs[e['sha']]; s.files[e['path'].split('/')[-1]]=t
            s.head=bd['sha']; return r({})
        if '/git/trees' in P: return r({'tree':[{'path':PATHS[f],'type':'blob','mode':'100644','sha':s.sha(t)} for f,t in s.files.items()]})
        if '/git/ref' in P: return r({'object':{'sha':s.head}})
        if '/git/commits/' in P: return r({'sha':s.head,'tree':{'sha':'tt'}})
        if '/contents/' in P:
            f=P.split('?')[0].split('/')[-1]; return r({'content':base64.b64encode(s.files[f].encode()).decode(),'sha':s.sha(s.files[f]),'encoding':'base64'})
        if '/artifacts' in P: return r({'artifacts':[{'id':5,'name':'firmware','expired':False,'digest':'sha256:x'}]})
        if '/compare/' in P: return r(s.compare) if s.compare else r({},404)
        if '/actions/runs' in P and getattr(s,'runs',None) is not None: s.poll+=1; return r({'workflow_runs':[dict({'id':i,'name':'Build ZMK firmware','path':'','status':'completed','conclusion':'success','created_at':'2026-12-19T03:00:00Z'},**x) for i,x in enumerate(s.runs)]}) if s.runs else r({},0)
        if '/actions/runs' in P:
            s.poll+=1; return r({'workflow_runs':[{'id':1,'name':'Build ZMK firmware','path':'','status':'completed' if s.poll>1 else 'in_progress','conclusion':s.build,'head_sha':'c1','display_title':'ジェスチャーを直す','created_at':'2026-12-19T03:00:00Z'}]})
        raise Exception(P)
    def shot(s,n): s.pg.wait_for_timeout(150); s.pg.screenshot(path=f'{OUT}/{n}.png')
    def tap(s,t,exact=True,n=0): s.pg.get_by_text(t,exact=exact).nth(n).click(); s.pg.wait_for_timeout(120)
    def text(s): return s.pg.inner_text('#app')
