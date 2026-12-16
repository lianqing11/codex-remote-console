import '../server/loadLocalEnv';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
async function main() {
 const base=process.env.CODING_AGENT_CONSOLE_TEST_URL || 'http://127.0.0.1:1826/codex_web_cursor/';
 const root=await mkdtemp(path.join(tmpdir(),'agy-websocket-'));
 const login=await fetch(new URL('api/auth/login',base),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:process.env.CODEX_WEB_PASSWORD||process.env.CODEX_WEB_TOKEN})});
 assert.equal(login.status,200);const cookie=login.headers.get('set-cookie')!.split(';')[0];
 const bootstrap=await (await fetch(new URL('api/bootstrap',base),{headers:{cookie}})).json() as any;
 for(const id of ['codex','cursor','claude','agy']) assert.equal(bootstrap.providers[id].provider,id);
 assert.equal(bootstrap.providers.agy.available,true,bootstrap.providers.agy.diagnostic);
 const ws=new WebSocket(new URL('ws',base).href.replace(/^http/,'ws'),{headers:{cookie,origin:new URL(base).origin}});
 const events:any[]=[];ws.on('message',r=>events.push(JSON.parse(r.toString())));
 await new Promise<void>((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject);});
 const call=(input:any)=>new Promise<any>((resolve,reject)=>{const requestId=randomUUID();const timer=setTimeout(()=>{ws.off('message',on);reject(Error('Request timeout'));},30000);const on=(r:WebSocket.RawData)=>{const m=JSON.parse(r.toString());if(m.requestId!==requestId)return;clearTimeout(timer);ws.off('message',on);m.ok?resolve(m.result):reject(Error(JSON.stringify(m.error)));};ws.on('message',on);ws.send(JSON.stringify({...input,requestId}));});
 const req=(method:string,params:any)=>call({type:'agent:request',provider:'agy',method,params});
 const wait=async(fn:()=>any)=>{const end=Date.now()+120000;while(Date.now()<end){const value=fn();if(value)return value;await new Promise(r=>setTimeout(r,100));}throw Error('Turn timeout');};
 try {
  const {thread}=await req('thread/start',{cwd:root});const key=`agy:${thread.id}`;
  const enqueue=async(text:string)=>{const id=`queued-${randomUUID()}`;await call({type:'queue:enqueue',item:{id,provider:'agy',threadId:thread.id,threadKey:key,text,cwd:root,threadParams:{},turnParams:{mode:'default'},createdAt:Date.now()/1000}});const state=await wait(()=>events.filter(e=>e.type==='queue:snapshot').flatMap(e=>e.snapshot.items).find((i:any)=>i.id===id&&['completed','failed','cancelled'].includes(i.status)));assert.equal(state.status,'completed',JSON.stringify(state));};
  await enqueue('Remember DAHLIA_563. Reply only AGY_GATEWAY_OK. Do not use tools.');
  await enqueue('Reply only with the code I asked you to remember. Do not use tools.');
  const read=await req('thread/read',{threadId:thread.id});assert.equal(read.thread.turns.length,2);assert.match(JSON.stringify(read.thread.turns[1]),/DAHLIA_563/);
  await req('thread/name/set',{threadId:thread.id,name:'AGY gateway smoke'});
  console.log(JSON.stringify({success:true,base,root,session:thread.id,checks:['auth','four-providers','websocket','queue','live-response','continuation','rename']}));
 } finally {ws.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
