// 저장소 루트에서 frontend 빌드 후 실행. --live-ai를 지정한 경우에만 합성 F1을 AI로 보낸다.
import { launchBrowser } from '../../../preview/browser.js';
import { makeServer } from '../../../backend/server.js';
import { preview } from '../../../frontend/node_modules/vite/dist/node/index.js';
import { fileURLToPath } from 'node:url';
import { writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

const fixture = new URL('../qa/fixtures/F1-memo.html', import.meta.url);
const folder = new URL('./evidence/', import.meta.url);
mkdirSync(folder, {recursive:true});
const api = makeServer();
await new Promise(resolve => api.listen(0,'127.0.0.1',resolve));
let web, browser;
try {
  web = await preview({root:'frontend',configFile:false,preview:{host:'127.0.0.1',port:0,
    proxy:{'/api':{target:'http://127.0.0.1:'+api.address().port}}}});
  browser = await launchBrowser({flags:[]});
  const {targetId}=await browser.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await browser.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(name,p={})=>browser.send(name,p,sessionId);
  const evaluate=async expression=>{
    const answer=await send('Runtime.evaluate',{expression,returnByValue:true});
    if(answer.exceptionDetails) throw Error(answer.exceptionDetails.text);
    return answer.result.value;
  };
  async function wait(expr,ms=10000){
    for (const end=Date.now()+ms;Date.now()<end;await delay(100)) {
      if(await evaluate(expr).catch(()=>false)) return;
    }
    throw Error('Timeout '+expr);
  }
  async function screenshot(name){
    const {data}=await send('Page.captureScreenshot',{format:'png'});
    writeFileSync(new URL(name+'.png',folder),Buffer.from(data,'base64'));
  }
  await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  await send('Page.navigate',{url:fixture.href+'#/memos'});
  await wait("document.querySelector('#memo-count')?.innerText==='메모 2개' && document.readyState==='complete'");
  const memo=()=>evaluate("Array.from(document.querySelectorAll('#memo-list li'),li=>li.innerText)");
  const report={date:new Date().toISOString(),browser:browser.version,before:await memo()};
  await evaluate("document.querySelector('#memo-input').focus()");
  await send('Input.insertText',{text:'발표 준비'});
  const point=await evaluate("(()=>{const r=document.querySelector('#add-memo').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
  for(const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
  report.after=await memo();
  assert.deepEqual(report.after,[...report.before,'발표 준비']);
  assert.equal(await evaluate("document.querySelector('#memo-count').innerText"),'메모 3개');
  await screenshot('memo');
  await send('Page.navigate',{url:'http://127.0.0.1:'+web.httpServer.address().port+'/'});
  await wait("document.querySelector('#api-url')?.value");
  const {root}=await send('DOM.getDocument');
  const {nodeId}=await send('DOM.querySelector',{nodeId:root.nodeId,selector:'#code-file'});
  await send('DOM.setFileInputFiles',{nodeId,files:[fileURLToPath(fixture)]});
  await wait("document.querySelector('#file-state').innerText.includes('입력 완료')");
  report.upload=await evaluate("document.querySelector('#file-state').innerText");
  const click=selector=>evaluate('document.querySelector('+JSON.stringify(selector)+').click()');
  await click('input[value="api"]');
  await click('#submit');
  await wait("!document.querySelector('#submit').disabled && document.querySelector('#result').innerText.includes('A01')");
  report.rule=await evaluate("document.querySelector('#result').innerText");
  await click('[data-stage="preview"]');
  await delay(350);
  report.preview=await evaluate("document.querySelector('#preview-body').innerText");
  report.markers=await evaluate("document.querySelectorAll('.evidence-marker').length");
  await screenshot('product-preview');
  if(process.argv.includes('--live-ai')){
    await click('[data-stage="scan"]');
    await click('input[value="ai"]');
    await click('#submit');
    await delay(200);
    await wait("!document.querySelector('#submit').disabled",95000);
    const result=await evaluate("document.querySelector('#result').innerText");
    // 설명 본문은 증거 파일에 보관하지 않는다.
    report.live={hasA01:result.includes('A01'),hasAI01:result.includes('AI01'),error:result.match(/OPENAI_[A-Z_]+|AI_PLAIN_LANGUAGE_FAILED/)?.[0]??null,configured:Boolean(process.env.OPENAI_API_KEY)};
    console.log('AI UI flags',report.live);
  }
  console.log(JSON.stringify(report));
  writeFileSync(new URL('browser.json',folder),JSON.stringify(report,null,2)+'\n');
} finally {
  await browser?.close();
  await web?.close();
  api.close();
}
