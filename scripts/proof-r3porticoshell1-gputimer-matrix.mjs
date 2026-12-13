import { chromium } from '@playwright/test';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

const [baselineUrl,candidateUrl,outDir,pose='close-portico-summer']=process.argv.slice(2);
if(!baselineUrl||!candidateUrl||!outDir)throw new Error('usage: proof-r3porticoshell1-gputimer-matrix.mjs <baseline-url> <candidate-url> <out-dir> <pose>');
const world=JSON.parse(await readFile('public/data/world.json','utf8'));
const landmarkIds=world.landmarks.map(l=>l.id);
const args=['--use-angle=vulkan','--enable-features=Vulkan','--ignore-gpu-blocklist','--enable-gpu'];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ownedLocks=[];
async function acquireLock(lockDir,token){
  for(;;){
    try{mkdirSync(lockDir);writeFileSync(`${lockDir}/owner`,token);ownedLocks.push(lockDir);return}
    catch(error){if(error?.code!=='EEXIST')throw error;await sleep(1000)}
  }
}
process.once('exit',()=>{for(const lockDir of ownedLocks.reverse())rmSync(lockDir,{recursive:true,force:true})});
const laneToken=`r3porticoshell1-gputimer-${process.pid}`;
if(process.env.UVA_GPU_LOCKS_EXTERNAL!=='1'){
  // Keep the same browser-then-heavy acquisition order as the other UVA
  // proof harnesses; reverse ordering can deadlock independent lanes.
  await acquireLock('/tmp/uva-browser-proof.lock',laneToken);
  await acquireLock('/tmp/uva-heavy-validation.lock',laneToken);
}
const q=(values,p)=>[...values].sort((a,b)=>a-b)[Math.min(values.length-1,Math.floor((values.length-1)*p))]??0;
const round=(value,digits=5)=>Number(value.toFixed(digits));
const yawToward=(x,z,tx,tz)=>Math.atan2(-(tx-x),-(tz-z));
const poseDefs={
  'close-portico-summer':{season:'summer',timeOfDay:'day',x:-18,z:36,targetX:-4.4,targetZ:12.8},
  'south-axis-summer':{season:'summer',timeOfDay:'day',x:3,z:60,targetX:0,targetZ:4},
  'dome-skyline-summer':{season:'summer',timeOfDay:'day',x:2,z:43,targetX:0,targetZ:4},
  'close-portico-winter':{season:'winter',timeOfDay:'sunset',x:-18,z:36,targetX:-4.4,targetZ:12.8},
  'south-axis-winter':{season:'winter',timeOfDay:'sunset',x:3,z:60,targetX:0,targetZ:4},
  'production-firstscreen':{productionDefault:true,x:-61.56,z:144.46,yaw:-0.35009},
};
const poseDef=poseDefs[pose];
if(!poseDef)throw new Error(`unknown pose ${pose}; expected one of ${Object.keys(poseDefs).join(',')}`);

async function measureBuild(browser,url,label,repetition){
  const context=await browser.newContext({viewport:{width:1280,height:800},reducedMotion:'reduce'});
  const page=await context.newPage();
  const errors=[];
  page.on('console',message=>{if(message.type()==='error')errors.push(`${label}:${message.text()}`)});
  page.on('pageerror',error=>errors.push(`${label}:${error.message}`));
  await page.addInitScript(({ids,poseDef})=>{
    window.localStorage.setItem('uva-simulator:interface',JSON.stringify({version:2,state:{
      settings:poseDef.productionDefault?{}:{qualityPreference:'high',season:poseDef.season,timeOfDay:poseDef.timeOfDay,sound:false,reducedMotion:true,firstPerson:false},
      customization:poseDef.productionDefault?undefined:{displayName:'Proof',skinTone:'#C68642',shirtColor:'#E57200',pantsColor:'#232D4B',hat:'cap'},
      discoveredLandmarks:ids,foundMarks:[]}}));
    window.localStorage.setItem('uva-simulator:save',JSON.stringify({version:5,savedAt:'2026-01-01T00:00:00.000Z',progress:{discoveredLandmarks:ids,betaBridgePaintIndex:0},gameplay:{bucketCompleted:[],paintsApplied:0,emotesUsed:[],eventsAttended:[],traditionsHonored:[]}}));
    const gpu={seq:0,pending:[],depth:0,errors:[]};
    window.__UVA_GPU_TIMER__=gpu;
    const nativeRaf=window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame=(cb)=>nativeRaf((ts)=>{
      let gl=null;
      try{gl=document.querySelector('canvas')?.getContext('webgl2')??null}catch{}
      const ext=gl?.getExtension?.('EXT_disjoint_timer_query_webgl2');
      if(!gl||!ext||gpu.depth>0){cb(ts);return}
      let query=null;
      try{
        query=gl.createQuery();
        gpu.depth+=1;
        gl.beginQuery(ext.TIME_ELAPSED_EXT,query);
        try{cb(ts)}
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
  },{ids:landmarkIds,poseDef});
  const proofUrl=new URL(url);
  proofUrl.searchParams.set('uvaProofHideLocalAvatar','1');
  proofUrl.searchParams.set('uvaProofHideNpcs','1');
  await page.goto(proofUrl.toString(),{waitUntil:'domcontentloaded'});
  const enter=page.getByRole('button',{name:/enter the grounds/i}).first();
  await enter.waitFor({state:'visible',timeout:90000});
  await enter.click({timeout:60000});
  await page.waitForFunction(()=>Boolean(window.__UVA_PERF__?.getPlayer?.()),null,{timeout:90000});
  await page.waitForTimeout(1400);
  const yaw=poseDef.yaw??yawToward(poseDef.x,poseDef.z,poseDef.targetX,poseDef.targetZ);
  await page.evaluate(({x,z,yaw})=>window.__UVA_PERF__?.teleport?.(x,z,yaw),{x:poseDef.x,z:poseDef.z,yaw});
  await page.waitForTimeout(1000);
  await page.evaluate(async()=>{for(let i=0;i<360;i++)await new Promise(r=>requestAnimationFrame(r))});
  await page.waitForTimeout(500);
  await page.evaluate(()=>window.__UVA_GPU_TIMER_DRAIN__());
  await page.waitForTimeout(100);
  await page.evaluate(()=>window.__UVA_GPU_TIMER_DRAIN__());
  const sampleStartSeq=await page.evaluate(()=>window.__UVA_GPU_TIMER__.seq);
  await page.evaluate(async()=>{for(let i=0;i<120;i++)await new Promise(r=>requestAnimationFrame(r))});
  await page.waitForTimeout(500);
  const allRows=await page.evaluate(()=>window.__UVA_GPU_TIMER_DRAIN__());
  await context.close();
  const rawRows=allRows.filter(row=>row.seq>=sampleStartSeq).sort((a,b)=>a.seq-b.seq);
  const frameGroups=[];
  for(const row of rawRows){
    let group=frameGroups[frameGroups.length-1];
    if(!group||group.rafTimestampMs!==row.rafTimestampMs){group={rafTimestampMs:row.rafTimestampMs,gpuMs:0};frameGroups.push(group)}
    if(row.gpuMs>=0.02)group.gpuMs+=row.gpuMs;
  }
  const samples=frameGroups.slice(0,120).map(group=>group.gpuMs).filter(value=>value>0);
  if(samples.length!==120)errors.push(`${label}:fixed-census-invalid:${samples.length}:120`);
  return {label,repetition,sampleCount:samples.length,rawQueryCount:rawRows.length,p50Ms:round(q(samples,.5)),p95Ms:round(q(samples,.95)),meanMs:round(samples.reduce((sum,value)=>sum+value,0)/Math.max(1,samples.length)),rawMs:samples.map(value=>round(value,4)),errors};
}

await mkdir(outDir,{recursive:true});
const browser=await chromium.launch({headless:true,args});
const sequence=['A','B','A','B','B','A','A','B'];
const runs=[];
for(const [index,letter] of sequence.entries()){
  const build=letter==='A'?'baseline':'candidate';
  runs.push({position:index+1,letter,build,...await measureBuild(browser,build==='baseline'?baselineUrl:candidateUrl,build,index+1)});
  await sleep(500);
}
await browser.close();
const pairs=[0,2,4,6].map(start=>{
  const two=runs.slice(start,start+2),baseline=two.find(run=>run.build==='baseline'),candidate=two.find(run=>run.build==='candidate');
  return {order:two.map(run=>run.letter).join(''),baselineP50Ms:baseline.p50Ms,candidateP50Ms:candidate.p50Ms,deltaP50Ms:round(candidate.p50Ms-baseline.p50Ms),baselineP95Ms:baseline.p95Ms,candidateP95Ms:candidate.p95Ms,deltaP95Ms:round(candidate.p95Ms-baseline.p95Ms)};
});
const mean=(values)=>values.reduce((sum,value)=>sum+value,0)/values.length;
const signedMeanP50=round(mean(pairs.map(pair=>pair.deltaP50Ms)));
const signedMeanP95=round(mean(pairs.map(pair=>pair.deltaP95Ms)));
const baselineMeanP50=round(mean(pairs.map(pair=>pair.baselineP50Ms)));
const baselineMeanP95=round(mean(pairs.map(pair=>pair.baselineP95Ms)));
const p50Limit=Math.min(.25,baselineMeanP50*.05);
const p95Limit=Math.min(.5,baselineMeanP95*.10);
const pairDeltaSpreadP95=round(Math.max(...pairs.map(pair=>pair.deltaP95Ms))-Math.min(...pairs.map(pair=>pair.deltaP95Ms)));
const noiseInconclusive=pairDeltaSpreadP95>Math.max(.25,p95Limit);
const ok=signedMeanP50<=p50Limit&&signedMeanP95<=p95Limit&&!noiseInconclusive&&runs.every(run=>run.errors.length===0);
const result={pose,method:'serialized sequential fresh-context exact ABABBAAB EXT_disjoint_timer_query_webgl2 GPU elapsed around rAF callbacks; 360 warmup frames drained; exact first 120 post-warmup timestamp groups per run',sequence,runs,pairs,baselineMeanP50Ms:baselineMeanP50,baselineMeanP95Ms:baselineMeanP95,p50LimitMs:round(p50Limit),p95LimitMs:round(p95Limit),signedMeanP50DeltaMs:signedMeanP50,signedMeanP95DeltaMs:signedMeanP95,pairDeltaSpreadP95Ms:pairDeltaSpreadP95,noiseInconclusive,ok,errors:runs.flatMap(run=>run.errors)};
await writeFile(`${outDir}/gpu-timer-${pose}-matrix.json`,JSON.stringify(result,null,2));
console.log(JSON.stringify({pose,ok,signedMeanP50DeltaMs:signedMeanP50,p50LimitMs:round(p50Limit),signedMeanP95DeltaMs:signedMeanP95,p95LimitMs:round(p95Limit),noiseInconclusive,pairs,errors:result.errors.slice(0,4)},null,2));
process.exitCode=ok?0:1;
