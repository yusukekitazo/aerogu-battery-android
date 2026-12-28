import {bootloader} from "../../studio/test/bootloader";
const w=window as any; const b64=(b:Uint8Array)=>{let s="";for(const x of b)s+=String.fromCharCode(x);return btoa(s)};
w.usb={dev:null as any,serial:"",sim:null as any,log:[] as any[],written:[] as any[], plug(serial:string,cdc=true){this.dev={name:"/dev/"+Math.random(),vid:0x2886,pid:this.pid||0x45,serial:cdc};this.serial=serial;this.sim=null},
 run(serial:string){this.dev={name:"/dev/"+Math.random(),vid:0x1d50,pid:0x615e,serial:true};this.serial=serial},
 async call(k:string,a:any){ const u=w.usb; if(k==="usbList")return{devices:u.dev?[u.dev]:[]}; u.log.push(k==="usbOpen"||k==="usbTouch"?k:""); if(k==="usbTouch"){if(u.touchable)u.plug(u.serial);return{}} if(k==="usbOpen"){if(u.deny)return{error:"USBの使用が許可されませんでした"};u.sim=bootloader();return{id:u.serial}} if(k==="usbClose")return{};
 if(u.cut&&u.sim.result().data.length>u.cut){u.cut=0;return{error:"USBの接続が切れました"}}
 if(k==="usbWrite"){await u.sim.line.write(Uint8Array.from(atob(a.data),c=>c.charCodeAt(0)));return{}} 
 if(k==="usbRead"){const r=await u.sim.line.read(20); if(u.sim.result().stopped){u.written.push([u.serial,u.sim.result().data.length]);if(!u.stuck)u.dev=null; if(u.comeback)u.run(u.serial)} return r?{data:b64(r)}:{}} }};
