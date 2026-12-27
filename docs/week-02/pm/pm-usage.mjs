// QA가 제출한 합성 F1의 첫 분석 요청만 비교한다. 사용량 외 응답 본문은 기록하지 않는다.
import { inspectWithAi } from '../../../backend/ai-inspection.js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
if (!process.argv.includes('--live-ai') || !process.env.OPENAI_API_KEY) throw Error('Requires --live-ai and OPENAI_API_KEY');
const qa = path => readFileSync(new URL('../qa/'+path,import.meta.url));
const code=qa('fixtures/F1-memo.html').toString();
const sample=JSON.parse(qa('evidence/qa4-ocr.json')).글자읽기[0];
let base;
await inspectWithAi(code,{apiKey:'sample',fetcher:async (_,request)=>{
  base=JSON.parse(request.body);
  return {ok:false,status:500};
}}).catch(()=>{});
const variant=extra=>({...base,input:[{role:'user',content:[{type:'input_text',text:base.input},extra]}]});
const variants={
  code:base,
  ocr:variant({type:'input_text',text:sample.글자}),
  image:variant({type:'input_image',image_url:'data:image/png;base64,'+qa('evidence/qa1-f1-screen.png').toString('base64')})
};
const result={date:new Date().toISOString(),model:base.model,viewport:'1280x800',accuracy:sample.요약.글자정확도};
for (const [name,request] of Object.entries(variants)){
  const body=JSON.stringify(request);
  const response=await fetch('https://api.openai.com/v1/responses',{method:'POST',body,
    headers:{authorization:'Bearer '+process.env.OPENAI_API_KEY,'content-type':'application/json'},signal:AbortSignal.timeout(40000)});
  const data=await response.json();
  result[name]={bytes:Buffer.byteLength(body),http:response.status,status:data.status,model:data.model,
    inputTokens:data.usage?.input_tokens,outputTokens:data.usage?.output_tokens,errorCode:data.error?.code};
  console.log(name,result[name]);
  if([401,403,429].includes(response.status)) break;
}
mkdirSync(new URL('evidence/',import.meta.url),{recursive:true});
writeFileSync(new URL('evidence/usage.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
