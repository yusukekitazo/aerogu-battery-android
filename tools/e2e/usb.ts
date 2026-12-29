import {bootloader} from "../../studio/test/bootloader"; import {keyboard} from "../../studio/test/keyboard"; import {deframer,fields} from "../../studio/src/wire";
const w=window as any; const b64=(b:Uint8Array)=>{let s="";for(const x of b)s+=String.fromCharCode(x);return btoa(s)};
// run(serial): the running keyboard on the cable. With `answers` it also talks there, and restarts into its bootloader when asked (`switches`: how often it obeys).
w.usb={dev:null as any,serial:"",sim:null as any,log:[] as any[],written:[] as any[],asked:0,answers:false,switches:99, plug(serial:string,cdc=true){this.dev={name:"/dev/"+Math.random(),vid:0x2886,pid:this.pid||0x45,serial:cdc};this.serial=serial;this.sim=null},
 run(serial:string){this.dev={name:"/dev/"+Math.random(),vid:0x1d50,pid:0x615e,serial:true};this.serial=serial},
 async call(k:string,a:any){ const u=w.usb; if(k==="usbList")return{devices:u.dev?[u.dev]:[]}; u.log.push(k==="usbOpen"||k==="usbTouch"?k:""); if(k==="usbTouch"){if(u.touchable)u.plug(u.serial);return u.touchError?{error:u.touchError}:{}} if(k==="usbOpen"){if(u.deny)return{error:"USBの使用が許可されませんでした"};
  if(u.answers&&u.dev.vid===0x1d50){ const kb=keyboard(w.kbSource),wr=kb.t.writable.getWriter(),out:Uint8Array[]=[]; (async()=>{const r=kb.t.readable.getReader(); for(;;){const x=await r.read(); if(x.done)return; out.push(x.value)}})();
   const see=deframer(m=>{ const call=fields(m)[1]; if(call?.no!==100)return; const r=fields(call.bytes!)[0]; if(r.no!==2)return; const f=fields(r.bytes!); if(f[0].value===3&&fields(f[1].bytes!)[0].no===2){ u.asked++; if(u.switches-->0){const s=u.serial;u.dev=null;setTimeout(()=>u.plug(s),20)} } });
   u.kb={write:(b:Uint8Array)=>{see(b);void wr.write(b)},read:()=>{let s="";while(out.length)s+=String.fromCharCode(...out.shift()!);return s?btoa(s):""}}; return{id:u.serial}}
  u.kb=null;u.sim=bootloader();return{id:u.serial}} if(k==="usbClose")return{};
 if(u.kb){ if(!u.dev||u.dev.vid!==0x1d50){u.kb=null;return{error:"USBの接続が切れました"}} if(k==="usbWrite"){u.kb.write(Uint8Array.from(atob(a.data),c=>c.charCodeAt(0)));return{}} await new Promise(r=>setTimeout(r,5)); const d=u.kb.read(); return d?{data:d}:{} }
 if(!u.sim)return{error:"USBの接続が切れました"};
 if(u.cut&&u.sim.result().data.length>u.cut){u.cut=0;return{error:"USBの接続が切れました"}}
 if(k==="usbWrite"){await u.sim.line.write(Uint8Array.from(atob(a.data),c=>c.charCodeAt(0)));return{}} 
 if(k==="usbRead"){const r=await u.sim.line.read(20); if(u.sim.result().stopped){u.written.push([u.serial,u.sim.result().data.length]);if(!u.stuck)u.dev=null; if(u.comeback)u.run(u.serial)} return r?{data:b64(r)}:{}} }};
