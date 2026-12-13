import { chromium } from '@playwright/test';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

const [baselineUrl='http://127.0.0.1:4861/', candidateUrl='http://127.0.0.1:4862/', outDir='/tmp/winter-gputimer-proof', pose='close'] = process.argv.slice(2);
const world=JSON.parse(await readFile('public/data/world.json','utf8'));
const landmarkIds=world.landmarks.map(l=>l.id);
const args=['--use-angle=vulkan','--enable-features=Vulkan','--ignore-gpu-blocklist','--enable-gpu'];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ownedLocks=[];
async function acquireLock(lockDir,token){
  for(;;){
    try{
      mkdirSync(lockDir);
      writeFileSync(`${lockDir}/owner`,token);
      ownedLocks.push(lockDir);
      return;
    }catch(error){
      if(error?.code!=='EEXIST')throw error;
      await sleep(1000);
    }
  }
}
process.once('exit',()=>{for(const lockDir of ownedLocks.reverse())rmSync(lockDir,{recursive:true,force:true});});
const laneToken=`r1winterfork1-gputimer-${process.pid}`;
if(process.env.UVA_GPU_LOCKS_EXTERNAL!=='1'){
  await acquireLock('/tmp/uva-heavy-validation.lock',laneToken);
  await acquireLock('/tmp/uva-browser-proof.lock',laneToken);
}
const q=(v,p)=>[...v].sort((a,b)=>a-b)[Math.min(v.length-1,Math.floor((v.length-1)*p))]??0;
const round=(v,d=5)=>Number(v.toFixed(d));

async function measureBuild(browser,url,label,repetition){
  const context=await browser.newContext({viewport:{width:1280,height:800},reducedMotion:'reduce'});
  const page=await context.newPage();
  const errors=[];
  page.on('console',m=>{if(m.type()==='error')errors.push(`${label}:${m.text()}`)});
  page.on('pageerror',e=>errors.push(`${label}:${e.message}`));
  await page.addInitScript(({ids,firstscreen})=>{
    window.localStorage.setItem('uva-simulator:interface',JSON.stringify({version:2,state:{
      settings:firstscreen?{}:{qualityPreference:'high',season:'winter',timeOfDay:'day',sound:false,reducedMotion:true,firstPerson:true},
      customization:firstscreen?undefined:{displayName:'Proof',skinTone:'#C68642',shirtColor:'#E57200',pantsColor:'#232D4B',hat:'cap'},
      discoveredLandmarks:ids,foundMarks:[]}}));
    window.localStorage.setItem('uva-simulator:save',JSON.stringify({version:5,savedAt:'2026-01-01T00:00:00.000Z',progress:{discoveredLandmarks:ids,betaBridgePaintIndex:0},gameplay:{bucketCompleted:[],paintsApplied:0,emotesUsed:[],eventsAttended:[],traditionsHonored:[]}}));
    const gpu={seq:0,pending:[],depth:0,errors:[]};
    window.__UVA_GPU_TIMER__=gpu;
    const nativeRaf=window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame=(cb)=>nativeRaf((ts)=>{
      let gl=null;
      try{gl=document.querySelector('canvas')?.getContext('webgl2')??null;}catch{}
      const ext=gl?.getExtension?.('EXT_disjoint_timer_query_webgl2');
      if(!gl||!ext||gpu.depth>0){cb(ts);return;}
      let query=null;
      try{
        query=gl.createQuery();
        gpu.depth+=1;
        gl.beginQuery(ext.TIME_ELAPSED_EXT,query);
        try{cb(ts);}
        finally{
          gl.endQuery(ext.TIME_ELAPSED_EXT);
          gpu.depth-=1;
          gpu.pending.push({query,seq:gpu.seq++,rafTimestampMs:ts});
        }
      }catch(error){
        gpu.errors.push(String(error?.message??error));
        try{cb(ts)}catch{}
      }
    });
    window.__UVA_GPU_TIMER_DRAIN__=()=>{
      const gpu=window.__UVA_GPU_TIMER__;
      const gl=document.querySelector('canvas')?.getContext('webgl2');
      if(!gl)return [];
      const rows=[];
      const pending=[];
      for(const row of gpu.pending){
        if(gl.getQueryParameter(row.query,gl.QUERY_RESULT_AVAILABLE)){
          rows.push({seq:row.seq,rafTimestampMs:row.rafTimestampMs,gpuMs:gl.getQueryParameter(row.query,gl.QUERY_RESULT)/1e6});
          gl.deleteQuery(row.query);
        }else pending.push(row);
      }
      gpu.pending=pending;
      return rows;
    };
  },{ids:landmarkIds,firstscreen:pose==='firstscreen'});
  const proofUrl=new URL(url);
  if(pose!=='firstscreen'){
    proofUrl.searchParams.set('uvaProofHideLocalAvatar','1');
    proofUrl.searchParams.set('uvaProofHideNpcs','1');
  }
  await page.goto(proofUrl.toString(),{waitUntil:'domcontentloaded'});
  const enter=page.getByRole('button',{name:/enter the grounds/i}).first();
  await enter.waitFor({state:'visible',timeout:90000});
  await enter.click({timeout:60000});
  await page.waitForFunction(()=>Boolean(window.__UVA_PERF__?.getPlayer?.()),null,{timeout:90000});
  await page.waitForTimeout(1500);
  if(pose==='close')await page.evaluate(()=>window.__UVA_PERF__.teleport(-66.71,88.93,-3.14159,0.405));
  if(pose==='east-walk')await page.evaluate(()=>window.__UVA_PERF__.teleport(-5.2,82,-0.08868,0.405));
  if(pose==='west-walk')await page.evaluate(()=>window.__UVA_PERF__.teleport(-73,104,-0.93657,0.405));
  await page.waitForTimeout(1000);
  // Throw away warmup frames, then sample a fixed frame census. GPU timer
  // queries complete asynchronously, so drain only after the full census.
  await page.evaluate(async()=>{for(let i=0;i<360;i++)await new Promise(r=>requestAnimationFrame(r));});
  await page.waitForTimeout(500);
  await page.evaluate(()=>window.__UVA_GPU_TIMER_DRAIN__());
  await page.waitForTimeout(100);
  await page.evaluate(()=>window.__UVA_GPU_TIMER_DRAIN__());
  const sampleStartSeq=await page.evaluate(()=>window.__UVA_GPU_TIMER__.seq);
  await page.evaluate(async()=>{for(let i=0;i<120;i++)await new Promise(r=>requestAnimationFrame(r));});
  await page.waitForTimeout(500);
  const allRows=await page.evaluate(()=>window.__UVA_GPU_TIMER_DRAIN__());
  await context.close();
  // Multiple rAF callbacks can share a timestamp. Use the sequence marker
  // captured exactly before the 120-frame census, order completed queries by
  // their original callback sequence, then sum each timestamp into one frame
  // sample. This prevents drain-time frames or warmup stragglers from altering
  // the fixed census. Sub-0.02ms instrumentation-only callbacks are excluded.
  const rawRows=allRows.filter((row)=>row.seq>=sampleStartSeq).sort((a,b)=>a.seq-b.seq);
  const frameGroups=[];
  for(const row of rawRows){
    let group=frameGroups[frameGroups.length-1];
    if(!group||group.rafTimestampMs!==row.rafTimestampMs){group={rafTimestampMs:row.rafTimestampMs,gpuMs:0};frameGroups.push(group)}
    if(row.gpuMs>=0.02)group.gpuMs+=row.gpuMs;
  }
  const samples=frameGroups.slice(0,120).map((group)=>group.gpuMs).filter((value)=>value>0);
  if(samples.length!==120)errors.push(`${label}:fixed-census-invalid:${samples.length}:120`);
  return {label,repetition,sampleCount:samples.length,rawQueryCount:rawRows.length,p50Ms:round(q(samples,.5)),p95Ms:round(q(samples,.95)),meanMs:round(samples.reduce((a,b)=>a+b,0)/Math.max(1,samples.length)),rawMs:samples.map(v=>round(v,4)),errors};
}

await mkdir(outDir,{recursive:true});
const browser=await chromium.launch({headless:true,args});
const sequence=['A','B','A','B','B','A','A','B'];
const runs=[];
for(const [i,letter] of sequence.entries()){
  const build=letter==='A'?'baseline':'candidate';
  runs.push({position:i+1,letter,build,...await measureBuild(browser,build==='baseline'?baselineUrl:candidateUrl,build,i+1)});
  await sleep(500);
}
await browser.close();
const pairs=[0,2,4,6].map(start=>{
  const two=runs.slice(start,start+2),base=two.find(r=>r.build==='baseline'),cand=two.find(r=>r.build==='candidate');
  return {order:two.map(r=>r.letter).join(''),baselineP95Ms:base.p95Ms,candidateP95Ms:cand.p95Ms,deltaMs:round(cand.p95Ms-base.p95Ms),baselineP50Ms:base.p50Ms,candidateP50Ms:cand.p50Ms,deltaP50Ms:round(cand.p50Ms-base.p50Ms)};
});
const meanAbsNoise=round(pairs.reduce((s,p)=>s+Math.abs(p.deltaMs),0)/pairs.length);
const signedMean=round(pairs.reduce((s,p)=>s+p.deltaMs,0)/pairs.length);
const signedMeanP50=round(pairs.reduce((s,p)=>s+p.deltaP50Ms,0)/pairs.length);
const baselineMean=round(pairs.reduce((s,p)=>s+p.baselineP95Ms,0)/pairs.length);
const threshold=Math.max(.1,baselineMean*.03);
const result={pose,method:'sequential fresh-context ABABBAAB EXT_disjoint_timer_query_webgl2 GPU elapsed, instrumented only around requestAnimationFrame callbacks',sequence,runs,pairs,baselineMeanP95Ms:baselineMean,thresholdMs:round(threshold),signedMeanP95DeltaMs:signedMean,signedMeanP50DeltaMs:signedMeanP50,meanAbsolutePairNoiseMs:meanAbsNoise,noiseInconclusive:meanAbsNoise>threshold,ok:signedMean<threshold&&meanAbsNoise<=threshold,errors:runs.flatMap(r=>r.errors)};
await writeFile(`${outDir}/gpu-timer-${pose}-matrix.json`,JSON.stringify(result,null,2));
console.log(JSON.stringify({pose,ok:result.ok,signedMeanP95DeltaMs:signedMean,signedMeanP50DeltaMs:signedMeanP50,thresholdMs:result.thresholdMs,meanAbsolutePairNoiseMs:meanAbsNoise,pairs,errors:result.errors.slice(0,4)},null,2));
