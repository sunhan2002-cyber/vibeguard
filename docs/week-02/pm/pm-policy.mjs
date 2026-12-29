// 합성 입력과 메모리 DB만 사용한다. 외부 요청 없이 서버의 실제 오류 처리와 FE 문구를 대조한다.
import { makeServer } from '../../../backend/server.js';
import { launchBrowser } from '../../../preview/browser.js';
import { preview } from '../../../frontend/node_modules/vite/dist/node/index.js';
import { setTimeout as wait } from 'node:timers/promises';
import { inspectWithAi } from '../../../backend/ai-inspection.js';
import { inspect } from '../../../backend/inspection.js';
import { errorInfo } from '../../../frontend/src/scan-errors.js';
import { openStore } from '../../../db/store.js';
import { randomBytes } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const f1 = readFileSync(new URL('../qa/fixtures/F1-memo.html',import.meta.url),'utf8');
const fixed = readFileSync(new URL('../qa/fixtures/F1-memo-fixed.html',import.meta.url),'utf8');
const report={e1:{},artifacts:{},history:{}};
let mode, calls;
const mock=async (_url,{body})=>{
  calls++;
  if(mode==='network'||mode==='timeout') throw new Error(mode);
  const status={invalid:401,quota:429,rate:429,upstream:503}[mode];
  if(status) return Response.json({error:{code:mode==='quota'?'insufficient_quota':'rate_limit_exceeded'}},{status});
  if(mode==='malformed') return new Response('bad');
  if(mode==='part'&&calls===2) return Response.json({},{status:503});
  const draft=JSON.parse(body).text.format.name==='vibeguard_findings';
  const value=draft?{summary:'완료',findings:[]}:{summary:'확인했어요.',items:[]};
  return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(value)}]}]});
};
const server=makeServer(inspect,code=>inspectWithAi(code,{apiKey:mode==='missing'?'':'synthetic',fetcher:mock}));
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let web, browser;
try{
  web=await preview({root:'frontend',configFile:false,preview:{host:'127.0.0.1',port:0,proxy:{'/api':{target:'http://127.0.0.1:'+server.address().port}}}});
  browser=await launchBrowser({flags:[]});
  const {targetId}=await browser.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await browser.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params)=>browser.send(method,params,sessionId);
  const read=async expression=>(await send('Runtime.evaluate',{expression,returnByValue:true})).result.value;
  await send('Page.navigate',{url:'http://127.0.0.1:'+web.httpServer.address().port+'/'});
  for(let n=0;n<100&&!await read("document.querySelector('#api-url')?.value");n++) await wait(100);
  for(mode of ['missing','invalid','quota','rate','network','timeout','upstream','malformed','part']){
    calls=0;
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/ai/inspections',{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:mode==='part'?'<p>test</p>\n'.repeat(3000):f1})});
    const data=await res.json();
    const code=data.error?.code;
    report.e1[mode]={status:res.status,code,runStatus:data.status??null,hasId:!!data.inspectionId,serverRetry:data.error?.retryable??null,ui:errorInfo(code,res.status)};
    calls=0;
    const input=mode==='part'?'<p>test</p>\n'.repeat(3000):f1;
    await read("document.querySelector('input[value=ai]').click();document.querySelector('#code').value="+JSON.stringify(input)+";document.querySelector('#submit').click()");
    for(let n=0;n<100&&await read("document.querySelector('#submit').disabled");n++) await wait(100);
    const screen=await read("document.querySelector('#result').innerText");
    report.e1[mode].messageShown=screen.includes(report.e1[mode].ui.message);
    report.e1[mode].buttons=await read("Array.from(document.querySelectorAll('#result button'),b=>b.innerText)");
    report.e1[mode].activeDownloads=await read("document.querySelectorAll('#delivery-body a[href]').length");
  }
}finally{await browser?.close();await web?.close();server.close()}
let at=0;
const store=openStore({path:':memory:',key:randomBytes(32).toString('hex'),keyId:'pm',now:()=>new Date(Date.UTC(2026,11,1)+at)});
function save(code,previousScanRunId){
  const run=inspect(code);
  const id=run.inspectionId;
  store.startRun({scanRunId:id,code,previousScanRunId});
  store.markRunning(id);
  store.finishRun(id,{...run,status:'completed',parts:[{kind:'rules',status:'succeeded'}]});
  return id;
}
try {
  const before=save(f1);
  const proposalId=store.saveCorrection({scanRunId:before,findingIds:store.getRun(before).findings.map(f=>f.findingId),correctedCode:fixed});
  store.decideCorrection(proposalId,'applied');
  const after=save(fixed,before);
  store.linkRecheck(proposalId,after);
  const files=['zip','pdf'].map(type=>{
    const id=store.createArtifact({scanRunId:before,type,proposalId:type==='zip'?proposalId:null});
    store.startArtifact(id);
    store.finishArtifact(id,{byteSize:100,ttlMs:3600000});
    return {id,type};
  });
  for(at of [3599000,3600000]){
    report.artifacts[at]=files.map(({type,id})=>{
      try{return [type,store.openArtifact(id).status]}catch(e){return [type,e.code]}
    });
  }
  for(at of [30*86400000-1,30*86400000,31*86400000]){
    report.history[at]=[before,after].map(id=>{try{return store.getRun(id)?.status??'absent'}catch(e){return e.code}});
  }
  report.deleteMethods=Object.keys(store).filter(k=>/deleteRun|purgeRun|sweepRun|removeRun/i.test(k));
}finally{store.close()}
const folder=new URL('evidence/',import.meta.url);
mkdirSync(folder,{recursive:true});
writeFileSync(new URL('policy.json',folder),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report));
