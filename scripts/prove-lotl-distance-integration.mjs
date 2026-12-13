#!/usr/bin/env node
import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const LANE='r4lotlinteg1';
const BROWSER_LOCK='/tmp/uva-browser-proof.lock';
const HEAVY_LOCK='/tmp/uva-heavy-validation.lock';
const CHROMIUM_ARGS=['--use-angle=vulkan','--enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan','--ignore-gpu-blocklist','--enable-gpu'];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const q=(v,p)=>[...v].sort((a,b)=>a-b)[Math.min(v.length-1,Math.floor((v.length-1)*p))]??0;
const round=(v,d=5)=>Number(v.toFixed(d));
const world=JSON.parse(readFileSync('public/data/world.json','utf8'));
const landmarkIds=world.landmarks.map(l=>l.id);

function lockEvidence(lockPath,events){return {lockPath,events};}
async function acquireLock(lockPath,events){
  const token=`${LANE}:pid${process.pid}:${new Date().toISOString()}`;
  const started=Date.now();
  for(;;){
    try{
      mkdirSync(lockPath);
      writeFileSync(path.join(lockPath,'owner'),token+'\n');
      events.push({lockPath,event:'acquired',token,at:new Date().toISOString()});
      return token;
    }catch(error){
      if(error?.code!=='EEXIST')throw error;
      if(Date.now()-started>360000)throw new Error(`lock timeout ${lockPath}; owner ${existsSync(path.join(lockPath,'owner'))?readFileSync(path.join(lockPath,'owner'),'utf8'):'unknown'}`);
      await sleep(500);
    }
  }
}
function releaseLock(lockPath,token,events){
  const ownerPath=path.join(lockPath,'owner');
  if(!existsSync(ownerPath)||readFileSync(ownerPath,'utf8').trim()!==token)return;
  try{
    unlinkSync(ownerPath);
    rmdirSync(lockPath);
    events.push({lockPath,event:'released',token,at:new Date().toISOString()});
  }catch{}
}

function seedStorage(settings){
  return ({ids,settings})=>{
    window.localStorage.setItem('uva-simulator:interface',JSON.stringify({version:2,state:{
      settings:{qualityPreference:'high',season:settings.season,timeOfDay:settings.timeOfDay,sound:false,reducedMotion:false,firstPerson:settings.firstPerson===true},
      customization:{displayName:'Proof',skinTone:'#C68642',shirtColor:'#E57200',pantsColor:'#232D4B',hat:'cap'},
      discoveredLandmarks:ids,foundMarks:[]}}));
    window.localStorage.setItem('uva-simulator:save',JSON.stringify({version:5,savedAt:'2026-01-01T00:00:00.000Z',progress:{discoveredLandmarks:ids,betaBridgePaintIndex:0},gameplay:{bucketCompleted:[],paintsApplied:0,emotesUsed:[],eventsAttended:[],traditionsHonored:[]}}));
  };
}
async function enterProofPage(browser,url,settings){
  const context=await browser.newContext({viewport:{width:1280,height:800},reducedMotion:'reduce'});
  const page=await context.newPage();
  const consoleErrors=[],pageErrors=[];
  page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text())});
  page.on('pageerror',e=>pageErrors.push(e.message));
  await page.addInitScript(seedStorage(settings),{ids:landmarkIds,settings});
  const proofUrl=new URL(url);
  proofUrl.searchParams.set('uvaProofHideLocalAvatar','1');
  proofUrl.searchParams.set('uvaProofHideNpcs','1');
  await page.goto(proofUrl.toString(),{waitUntil:'domcontentloaded'});
  const enter=page.getByRole('button',{name:/enter the grounds/i}).first();
  await enter.waitFor({state:'visible',timeout:90000});
  await enter.click({timeout:60000});
  await page.waitForFunction(()=>Boolean(window.__UVA_PERF__?.getPlayer?.()),null,{timeout:90000});
  await page.evaluate(()=>{const c=document.querySelector('main canvas')??document.querySelector('canvas');if(c)c.dataset.proofGameCanvas='true';const st=document.createElement('style');st.id='audit-clean-canvas';st.textContent="body *{visibility:hidden!important} [data-proof-game-canvas='true']{visibility:visible!important}";document.head.appendChild(st)});
  return {context,page,proofUrl:proofUrl.toString(),consoleErrors,pageErrors};
}
async function settleAndTeleport(page,pose){
  await page.evaluate(({x,z,yaw})=>globalThis.__UVA_PERF__?.teleport?.(x,z,yaw),pose);
  await page.waitForTimeout(1800);
  await page.evaluate(async()=>{for(let i=0;i<8;i++)await new Promise(r=>requestAnimationFrame(r));});
  return page.evaluate(()=>({
    player:globalThis.__UVA_PERF__?.getPlayer?.()??null,
    renderer:globalThis.__UVA_PERF__?.getRendererInfo?.()??null,
    capture:globalThis.__UVA_PERF__?.getProofCaptureState?.()??null,
    quality:globalThis.__UVA_PERF__?.getQualityStatus?.()??null,
    camera:globalThis.__UVA_PERF__?.getNpcProofState?.()?.camera??null,
    canvas:(()=>{const c=document.querySelector('canvas');return c?{width:c.width,height:c.height,clientWidth:c.clientWidth,clientHeight:c.clientHeight}:null})(),
  }));
}

const VIEWS=[
 {id:'01-firstscreen-winter-sunset',season:'winter',timeOfDay:'sunset',firstPerson:false,x:-61.56,z:144.46,yaw:-0.35009},
 {id:'02-close-east-colonnade-winter-sunset',season:'winter',timeOfDay:'sunset',firstPerson:true,x:-20.12,z:111.45,yaw:-1.842},
 {id:'03-rotunda-close-winter-sunset',season:'winter',timeOfDay:'sunset',firstPerson:true,x:-15.7042,z:37.2497,yaw:-0.40241},
 {id:'04-rotunda-close-winter-night',season:'winter',timeOfDay:'night',firstPerson:true,x:-15.7042,z:37.2497,yaw:-0.40241},
 {id:'05-firstscreen-winter-day',season:'winter',timeOfDay:'day',firstPerson:false,x:-61.56,z:144.46,yaw:-0.35009},
 {id:'06-firstscreen-winter-night',season:'winter',timeOfDay:'night',firstPerson:false,x:-61.56,z:144.46,yaw:-0.35009},
 {id:'07-firstscreen-autumn-night',season:'autumn',timeOfDay:'night',firstPerson:false,x:-61.56,z:144.46,yaw:-0.35009},
 {id:'08-firstscreen-summer-night',season:'summer',timeOfDay:'night',firstPerson:false,x:-61.56,z:144.46,yaw:-0.35009},
];

async function captureBuild(browser,url,out,build){
  mkdirSync(out,{recursive:true});
  const rows=[];
  for(const view of VIEWS){
    const settings={season:view.season,timeOfDay:view.timeOfDay,firstPerson:view.firstPerson};
    const session=await enterProofPage(browser,url,settings);
    try{
      const state=await settleAndTeleport(session.page,view);
      const file=path.join(out,`${view.id}.png`);
      await session.page.screenshot({path:file,timeout:60000});
      rows.push({...view,file:path.basename(file),state,consoleErrors:session.consoleErrors,pageErrors:session.pageErrors});
    }finally{await session.context.close();}
  }
  const manifest={build,url,viewport:[1280,800],chromiumArgs:CHROMIUM_ARGS,settings:'fixed high quality; proof query hides local avatar/NPCs; landmarks preseeded; DOM overlay suppressed',views:rows};
  writeFileSync(path.join(out,'capture-state.json'),JSON.stringify(manifest,null,2));
  return manifest;
}

async function visualMode(baselineUrl,candidateUrl,out){
  mkdirSync(out,{recursive:true});
  const events=[];
  const token=await acquireLock(BROWSER_LOCK,events);
  let browser;
  try{
    browser=await chromium.launch({headless:true,args:CHROMIUM_ARGS});
    const baseline=await captureBuild(browser,baselineUrl,path.join(out,'baseline'),'baseline');
    const candidate=await captureBuild(browser,candidateUrl,path.join(out,'candidate'),'candidate');
    writeFileSync(path.join(out,'visual-manifest.json'),JSON.stringify({lane:LANE,baseline,candidate,locks:events},null,2));
    console.log(JSON.stringify({ok:true,out,views:VIEWS.length*2,locks:events},null,2));
  }finally{
    if(browser)await browser.close();
    releaseLock(BROWSER_LOCK,token,events);
    writeFileSync(path.join(out,'lock-evidence.json'),JSON.stringify(events,null,2));
  }
}

function installGpuTimer(){
  return ()=>{
    const gpu={seq:0,pending:[],depth:0,errors:[],lastRafTimestamp:0,proofTimestamps:[]};
    window.__UVA_GPU_TIMER__=gpu;
    const nativeRaf=window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame=(cb)=>nativeRaf((ts)=>{
      gpu.lastRafTimestamp=ts;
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
  };
}

async function measureFrameBuild(browser,url,view,repetition){
  const settings={season:view.season,timeOfDay:view.timeOfDay,firstPerson:view.firstPerson};
  const context=await browser.newContext({viewport:{width:1280,height:800},reducedMotion:'reduce'});
  const page=await context.newPage();
  const errors=[];
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(({ids,settings})=>{
    window.localStorage.setItem('uva-simulator:interface',JSON.stringify({version:2,state:{
      settings:{qualityPreference:'high',season:settings.season,timeOfDay:settings.timeOfDay,sound:false,reducedMotion:false,firstPerson:settings.firstPerson===true},
      customization:{displayName:'Proof',skinTone:'#C68642',shirtColor:'#E57200',pantsColor:'#232D4B',hat:'cap'},
      discoveredLandmarks:ids,foundMarks:[]}}));
    window.localStorage.setItem('uva-simulator:save',JSON.stringify({version:5,savedAt:'2026-01-01T00:00:00.000Z',progress:{discoveredLandmarks:ids,betaBridgePaintIndex:0},gameplay:{bucketCompleted:[],paintsApplied:0,emotesUsed:[],eventsAttended:[],traditionsHonored:[]}}));
  },{ids:landmarkIds,settings});
  await page.addInitScript(installGpuTimer());
  const proofUrl=new URL(url);
  proofUrl.searchParams.set('uvaProofHideLocalAvatar','1');
  proofUrl.searchParams.set('uvaProofHideNpcs','1');
  await page.goto(proofUrl.toString(),{waitUntil:'domcontentloaded'});
  const enter=page.getByRole('button',{name:/enter the grounds/i}).first();
  await enter.waitFor({state:'visible',timeout:90000});
  await enter.click({timeout:60000});
  await page.waitForFunction(()=>Boolean(window.__UVA_PERF__?.getPlayer?.()),null,{timeout:90000});
  await page.evaluate(({x,z,yaw})=>globalThis.__UVA_PERF__?.teleport?.(x,z,yaw),view);
  await page.waitForTimeout(1000);
  const timerAvailable=await page.evaluate(()=>{const gl=document.querySelector('canvas')?.getContext('webgl2');return Boolean(gl?.getExtension?.('EXT_disjoint_timer_query_webgl2'))});
  if(!timerAvailable)throw new Error('EXT_disjoint_timer_query_webgl2 unavailable');
  await page.evaluate(async()=>{for(let i=0;i<360;i++)await new Promise(r=>requestAnimationFrame(r));});
  await page.waitForTimeout(500);
  await page.evaluate(()=>window.__UVA_GPU_TIMER_DRAIN__());
  await page.waitForTimeout(100);
  await page.evaluate(()=>window.__UVA_GPU_TIMER_DRAIN__());
  // Capture the sequence/timestamp boundary and schedule the first census rAF
  // in the same evaluated task. That makes the first wall interval a genuine
  // frame boundary instead of an uncontrolled inter-evaluate gap, so no census
  // frame has to be dropped or corrected after the fact.
  const sampleStart=await page.evaluate(async()=>{
    const boundary={seq:window.__UVA_GPU_TIMER__.seq,lastRafTimestampMs:window.__UVA_GPU_TIMER__.lastRafTimestamp};
    for(let i=0;i<120;i++){
      await new Promise(r=>requestAnimationFrame((ts)=>{
        window.__UVA_GPU_TIMER__.proofTimestamps.push(ts);
        r(ts);
      }));
    }
    return boundary;
  });
  const proofTimestamps=await page.evaluate(()=>[...(window.__UVA_GPU_TIMER__?.proofTimestamps??[])]);
  const censusTimestampSet=new Set(proofTimestamps.slice(0,120));
  const rawRows=[];
  const deadline=Date.now()+2500;
  for(;;){
    const drained=await page.evaluate(()=>window.__UVA_GPU_TIMER_DRAIN__());
    rawRows.push(...drained);
    const substantiveCensusTimestamps=new Set(rawRows.filter(r=>r.seq>=sampleStart.seq&&r.gpuMs>=0.02&&censusTimestampSet.has(r.rafTimestampMs)).map(r=>r.rafTimestampMs));
    if(substantiveCensusTimestamps.size>=Math.min(120,censusTimestampSet.size)||Date.now()>deadline)break;
    await page.waitForTimeout(80);
  }
  const renderer=await page.evaluate(()=>globalThis.__UVA_PERF__?.getRendererInfo?.()??null);
  const gpuErrors=await page.evaluate(()=>window.__UVA_GPU_TIMER__?.errors??[]);
  await context.close();
  const filtered=rawRows.filter(row=>row.seq>=sampleStart.seq).sort((a,b)=>a.seq-b.seq);
  const frameGroups=[];
  for(const row of filtered){
    let group=frameGroups[frameGroups.length-1];
    if(!group||group.rafTimestampMs!==row.rafTimestampMs){group={rafTimestampMs:row.rafTimestampMs,gpuMs:0,queryRows:0};frameGroups.push(group)}
    if(row.gpuMs>=0.02)group.gpuMs+=row.gpuMs;
    group.queryRows+=1;
  }
  const groupsByTimestamp=new Map(frameGroups.map(group=>[group.rafTimestampMs,group]));
  const censusTimestamps=proofTimestamps.slice(0,120);
  const census=censusTimestamps.map(ts=>groupsByTimestamp.get(ts)??{rafTimestampMs:ts,gpuMs:0,queryRows:0,missingGpu:true});
  const missingGpuFrameCount=census.filter(group=>group.missingGpu===true||group.gpuMs<=0).length;
  const gpuSamples=census.map(g=>g.gpuMs);
  const wallSamples=census.map((g,i)=>i===0?g.rafTimestampMs-sampleStart.lastRafTimestampMs:g.rafTimestampMs-census[i-1].rafTimestampMs);
  return {repetition,sampleStart,gpuSampleCount:gpuSamples.length,wallSampleCount:wallSamples.length,proofTimestampCount:proofTimestamps.length,uniqueProofTimestampCount:new Set(proofTimestamps).size,missingGpuFrameCount,rawQueryCount:filtered.length,
    gpuP50Ms:round(q(gpuSamples,.5)),gpuP95Ms:round(q(gpuSamples,.95)),gpuMeanMs:round(gpuSamples.reduce((a,b)=>a+b,0)/Math.max(1,gpuSamples.length)),
    wallP50Ms:round(q(wallSamples,.5)),wallP95Ms:round(q(wallSamples,.95)),wallMeanMs:round(wallSamples.reduce((a,b)=>a+b,0)/Math.max(1,wallSamples.length)),
    framesOver33Ms:wallSamples.filter(v=>v>33).length,renderer,gpuSamples:gpuSamples.map(v=>round(v,4)),wallSamples:wallSamples.map(v=>round(v,4)),errors:[...errors,...gpuErrors]};
}

const FRAME_POSES=[
 {id:'firstscreen-winter-sunset',season:'winter',timeOfDay:'sunset',firstPerson:false,x:-61.56,z:144.46,yaw:-0.35009},
 {id:'close-colonnade-winter-sunset',season:'winter',timeOfDay:'sunset',firstPerson:true,x:-20.12,z:111.45,yaw:-1.842},
 {id:'rotunda-close-winter-sunset',season:'winter',timeOfDay:'sunset',firstPerson:true,x:-15.7042,z:37.2497,yaw:-0.40241},
 {id:'firstscreen-winter-night',season:'winter',timeOfDay:'night',firstPerson:false,x:-61.56,z:144.46,yaw:-0.35009},
];

async function framePose(browser,baselineUrl,candidateUrl,out,view){
  const sequence=['A','B','A','B','B','A','A','B'];
  const runs=[];
  for(const [i,letter] of sequence.entries()){
    const build=letter==='A'?'baseline':'candidate';
    runs.push({position:i+1,letter,build,...await measureFrameBuild(browser,build==='baseline'?baselineUrl:candidateUrl,view,i+1)});
    await sleep(400);
  }
  const pairs=[0,2,4,6].map(start=>{
    const two=runs.slice(start,start+2),base=two.find(r=>r.build==='baseline'),cand=two.find(r=>r.build==='candidate');
    return {order:two.map(r=>r.letter).join(''),baselineGpuP50Ms:base.gpuP50Ms,candidateGpuP50Ms:cand.gpuP50Ms,deltaGpuP50Ms:round(cand.gpuP50Ms-base.gpuP50Ms),baselineWallP95Ms:base.wallP95Ms,candidateWallP95Ms:cand.wallP95Ms,deltaWallP95Ms:round(cand.wallP95Ms-base.wallP95Ms),baselineGpuP95Ms:base.gpuP95Ms,candidateGpuP95Ms:cand.gpuP95Ms,deltaGpuP95Ms:round(cand.gpuP95Ms-base.gpuP95Ms)};
  });
  const signedMeanGpuP50=round(pairs.reduce((s,p)=>s+p.deltaGpuP50Ms,0)/pairs.length);
  const baseMeanGpuP50=round(pairs.reduce((s,p)=>s+p.baselineGpuP50Ms,0)/pairs.length);
  const signedMeanWallP95=round(pairs.reduce((s,p)=>s+p.deltaWallP95Ms,0)/pairs.length);
  const baseMeanWallP95=round(pairs.reduce((s,p)=>s+p.baselineWallP95Ms,0)/pairs.length);
  const gpuP50RegressionPct=round(100*signedMeanGpuP50/Math.max(.001,baseMeanGpuP50),3);
  const wallP95RegressionPct=round(100*signedMeanWallP95/Math.max(.001,baseMeanWallP95),3);
  const gpuP50Limit=Math.min(.15,baseMeanGpuP50*.03);
  const wallP95Limit=Math.min(.30,baseMeanWallP95*.03);
  const meanAbsNoiseGpuP50=round(pairs.reduce((s,p)=>s+Math.abs(p.deltaGpuP50Ms),0)/pairs.length);
  const meanAbsNoiseWallP95=round(pairs.reduce((s,p)=>s+Math.abs(p.deltaWallP95Ms),0)/pairs.length);
  const complete=runs.every(r=>r.gpuSampleCount===120&&r.wallSampleCount===120&&r.proofTimestampCount===120&&r.uniqueProofTimestampCount===120&&r.missingGpuFrameCount===0&&r.errors.length===0);
  const candidateFixedHighP95=Math.max(...runs.filter(r=>r.build==='candidate').map(r=>r.wallP95Ms));
  const framesOver33Ms=runs.filter(r=>r.build==='candidate').reduce((s,r)=>s+r.framesOver33Ms,0);
  const noiseInconclusive=!(meanAbsNoiseGpuP50<=Math.max(.05,gpuP50Limit*.75)&&meanAbsNoiseWallP95<=Math.max(.1,wallP95Limit*.75));
  const rendererDeltas=runs.filter(r=>r.build==='candidate').map((r,i)=>{
    const nearest=runs.filter(x=>x.build==='baseline')[Math.min(i,3)];
    return {candidateRun:r.repetition,baselineRun:nearest?.repetition,calls:(r.renderer?.calls??0)-(nearest?.renderer?.calls??0),triangles:(r.renderer?.triangles??0)-(nearest?.renderer?.triangles??0),textures:(r.renderer?.textures??0)-(nearest?.renderer?.textures??0),programs:(r.renderer?.programs??0)-(nearest?.renderer?.programs??0)};
  });
  const rendererUnchanged=rendererDeltas.every(d=>d.calls===0&&d.triangles===0&&d.textures===0&&d.programs===0);
  const result={pose:view.id,method:'fresh-context exact ABABBAAB; 360 warmup frames; fixed exactly-120-frame census; drained EXT_disjoint_timer_query_webgl2; timestamp-grouped rAF callbacks; instrumentation-only sub-0.02ms rows excluded; no census frame deliberately dropped',sequence,runs,pairs,baselineMeanGpuP50Ms:baseMeanGpuP50,baselineMeanWallP95Ms:baseMeanWallP95,gpuP50RegressionMs:signedMeanGpuP50,gpuP50RegressionPct,gpuP50LimitMs:round(gpuP50Limit),wallP95RegressionMs:signedMeanWallP95,wallP95RegressionPct,wallP95LimitMs:round(wallP95Limit),candidateFixedHighWallP95Ms:round(candidateFixedHighP95),framesOver33Ms,meanAbsolutePairNoiseGpuP50Ms:meanAbsNoiseGpuP50,meanAbsolutePairNoiseWallP95Ms:meanAbsNoiseWallP95,noiseInconclusive,complete,rendererDeltas,rendererUnchanged,ok:signedMeanGpuP50<=gpuP50Limit&&signedMeanWallP95<=wallP95Limit&&candidateFixedHighP95<=17&&framesOver33Ms===0&&!noiseInconclusive&&complete&&rendererUnchanged,errors:runs.flatMap(r=>r.errors)};
  writeFileSync(path.join(out,`gpu-timer-${view.id}-matrix.json`),JSON.stringify(result,null,2));
  return result;
}
async function frameMode(baselineUrl,candidateUrl,out){
  mkdirSync(out,{recursive:true});
  const events=[];
  const browserToken=await acquireLock(BROWSER_LOCK,events);
  const heavyToken=await acquireLock(HEAVY_LOCK,events);
  let browser;
  try{
    browser=await chromium.launch({headless:true,args:CHROMIUM_ARGS});
    const results=[];
    for(const view of FRAME_POSES)results.push(await framePose(browser,baselineUrl,candidateUrl,out,view));
    const summary={lane:LANE,poses:results.map(r=>({pose:r.pose,ok:r.ok,gpuP50RegressionMs:r.gpuP50RegressionMs,gpuP50LimitMs:r.gpuP50LimitMs,wallP95RegressionMs:r.wallP95RegressionMs,wallP95LimitMs:r.wallP95LimitMs,candidateFixedHighWallP95Ms:r.candidateFixedHighWallP95Ms,framesOver33Ms:r.framesOver33Ms,noiseInconclusive:r.noiseInconclusive,complete:r.complete,rendererUnchanged:r.rendererUnchanged})),ok:results.every(r=>r.ok),locks:events};
    writeFileSync(path.join(out,'frame-summary.json'),JSON.stringify(summary,null,2));
    console.log(JSON.stringify(summary,null,2));
  }finally{
    if(browser)await browser.close();
    releaseLock(HEAVY_LOCK,heavyToken,events);
    releaseLock(BROWSER_LOCK,browserToken,events);
    writeFileSync(path.join(out,'lock-evidence.json'),JSON.stringify(events,null,2));
  }
}

const SCAN_PY=String.raw`
import sys,json
from PIL import Image
import numpy as np
base=np.array(Image.open(sys.argv[1]).convert('RGB'),dtype=np.int16)
cand=np.array(Image.open(sys.argv[2]).convert('RGB'),dtype=np.int16)
if base.shape!=cand.shape: raise SystemExit('shape mismatch')
diff=(cand-base).sum(axis=2)
rects={'east-mid':(940,1030,348,370),'west-mid':(260,340,342,366),'east-far':(830,910,366,388),'west-far':(430,510,360,388)}
def median(v):
 v=sorted(v); return float(v[len(v)//2]) if len(v)%2 else (float(v[len(v)//2-1])+float(v[len(v)//2]))/2 if v else 0.0
out={'shape':list(base.shape),'rectangles':{},'positiveThreshold':6,'rectangleCoordinatesInclusive':True}
maskUnion=np.zeros(diff.shape,dtype=bool)
for name,(x0,x1,y0,y1) in rects.items():
 sub=diff[y0:y1+1,x0:x1+1]
 pos=sub>6
 cols=pos.any(axis=0)
 coverage=float(cols.sum())/float(cols.size)
 runs=[]
 for row in pos:
  n=0
  for v in row:
   if v:n+=1
   elif n:runs.append(n);n=0
  if n:runs.append(n)
 h,w=pos.shape
 seen=np.zeros_like(pos,dtype=bool); widths=[]; areas=[]
 for yy in range(h):
  for xx in range(w):
   if not pos[yy,xx] or seen[yy,xx]:continue
   stack=[(yy,xx)];seen[yy,xx]=1;pts=[]
   while stack:
    cy,cx=stack.pop();pts.append((cy,cx))
    for dy in (-1,0,1):
     for dx in (-1,0,1):
      if not dx and not dy:continue
      ny,nx=cy+dy,cx+dx
      if 0<=ny<h and 0<=nx<w and pos[ny,nx] and not seen[ny,nx]:seen[ny,nx]=1;stack.append((ny,nx))
   xs=[p[1] for p in pts];widths.append(max(xs)-min(xs)+1);areas.append(len(pts))
 isolated=sum(1 for width in widths if width<=2)
 out['rectangles'][name]={'rect':[x0,x1,y0,y1],'positiveColumnCoverage':round(coverage,5),'positiveColumns':int(cols.sum()),'columns':int(cols.size),'medianHorizontalPositiveRunPx':median(runs),'runCount':len(runs),'positiveComponentCount':len(widths),'isolatedWidthLe2Count':isolated,'isolatedWidthLe2Ratio':round(isolated/max(1,len(widths)),5),'positivePixels':int(pos.sum()),'maxDelta':int(sub.max()),'minDelta':int(sub.min()),'pass':coverage>=.35 and median(runs)>=4 and isolated/max(1,len(widths))<=.25}
 maskUnion[max(0,y0-2):min(diff.shape[0],y1+3),max(0,x0-2):min(diff.shape[1],x1+3)]=True
outside=np.abs(diff)>6
outside &= ~maskUnion
out['outsideUnion2pxDilation']={'absDeltaGt6Pixels':int(outside.sum()),'maxAbsDelta':int(np.abs(diff[~maskUnion]).max()),'meanAbsDelta':round(float(np.abs(diff[~maskUnion]).mean()),5),'note':'exact-zero is expected outside legitimate bounded expanded billboards; inspect nonzero spatial distribution rather than treating this scalar alone as proof'}
out['ok']=all(r['pass'] for r in out['rectangles'].values())
print(json.dumps(out))
`;
async function scanMode(before,after,outFile){
  const events=[];
  const token=await acquireLock(HEAVY_LOCK,events);
  try{
    const result=spawnSync('python3',['-c',SCAN_PY,before,after],{encoding:'utf8',maxBuffer:10*1024*1024});
    if(result.status!==0)throw new Error(result.stderr||result.stdout);
    mkdirSync(path.dirname(outFile),{recursive:true});
    writeFileSync(outFile,result.stdout);
    console.log(result.stdout);
  }finally{
    releaseLock(HEAVY_LOCK,token,events);
    writeFileSync(outFile.replace(/\.json$/,'.locks.json'),JSON.stringify(events,null,2));
  }
}

const [mode,...args]=process.argv.slice(2);
if(mode==='visual')await visualMode(args[0],args[1],args[2]??'./lotl-visual-proof');
else if(mode==='frame')await frameMode(args[0],args[1],args[2]??'./lotl-frame-proof');
else if(mode==='scan')await scanMode(args[0],args[1],args[2]??'./lotl-scan.json');
else throw new Error('usage: prove-lotl-distance-integration.mjs visual|frame <baselineUrl> <candidateUrl> <outDir> | scan <before.png> <after.png> <out.json>');
