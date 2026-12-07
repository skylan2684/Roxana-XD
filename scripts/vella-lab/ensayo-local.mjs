import { createVellaClient } from "../../web/vella-client.js";
const B="http://127.0.0.1:8788", V="tok-vella-lab";
const call=async(m,p,b)=>{const r=await fetch(B+p,{method:m,headers:{Authorization:"Bearer "+V,"Content-Type":"application/json"},body:b?JSON.stringify(b):undefined});return {s:r.status,d:await r.json()}};
// VELLA DE MENTIRA (ensayo local): lee la cola y responde "cinco". NO es la Vella real.
(async()=>{for(let i=0;i<200;i++){const {d}=await call("GET","/api/vella/pending");if(d.ids?.length){const q=await call("GET","/api/vella/question?id="+d.ids[0]);await call("POST","/api/vella/answer",{id:d.ids[0],text:"Cinco."});return}await new Promise(r=>setTimeout(r,300))}})();
const c=createVellaClient({baseUrl:B,token:"tok-dev-lab",pollMs:500,timeoutMs:20000});
console.log(await c.ask("¿Cuánto es dos más tres?").then(r=>({ok:r.ok,answer:r.answer,error:r.error})));
