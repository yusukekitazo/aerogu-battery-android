import {keyboard} from "../../studio/test/keyboard"; import constants from "../../studio/src/constants.json";
const w=window as any; w.makeKeyboard=(source:string,stored=false,locked=false,version?:string)=>{ let k:any,wr:any; w.AeroguBle={
 connect(){ k=keyboard(source,locked,version); w.kb=k; if(stored) k.layers[0][1]=k.bind(k.id("kp"),[(constants as any).F13]); wr=k.t.writable.getWriter(); (async()=>{const r=k.t.readable.getReader(); for(;;){const x=await r.read(); if(x.done)return; w.__aeroguBle("data",btoa(String.fromCharCode(...x.value)))}})(); setTimeout(()=>w.__aeroguBle("open","kb"),30)},
 write(b:string){ wr.write(Uint8Array.from(atob(b),c=>c.charCodeAt(0))); setTimeout(()=>w.__aeroguBle("written",""),1)}, close(){w.nclosed=(w.nclosed||0)+1} } };
