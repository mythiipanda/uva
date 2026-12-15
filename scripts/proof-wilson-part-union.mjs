#!/usr/bin/env node
import { chromium } from '@playwright/test';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import proj4 from 'proj4';

const LANE='r3wilsonmassing1';
const BROWSER_LOCK='/tmp/uva-browser-proof.lock';
const HEAVY_LOCK='/tmp/uva-heavy-validation.lock';
const CHROMIUM_ARGS=['--use-angle=vulkan','--enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan','--ignore-gpu-blocklist','--enable-gpu'];
const MAX_TRIANGLE_DELTA=1000;
const world=JSON.parse(readFileSync('public/data/world.json','utf8'));
const landmarkIds=world.landmarks.map(l=>l.id);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const q=(v,p)=>[...v].sort((a,b)=>a-b)[Math.min(v.length-1,Math.floor((v.length-1)*p))]??0;
const round=(v,d=5)=>Number(v.toFixed(d));
const yawToward=(x,z,tx,tz)=>Math.atan2(-(tx-x),-(tz-z));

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
async function enterProofPage(browser,url,settings,extraInit){
  const context=await browser.newContext({viewport:{width:1280,height:800},reducedMotion:'reduce'});
  const page=await context.newPage();
  const consoleErrors=[],pageErrors=[];
  page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text())});
  page.on('pageerror',e=>pageErrors.push(e.message));
  await page.addInitScript(seedStorage(settings),{ids:landmarkIds,settings});
  if(extraInit)await page.addInitScript(extraInit);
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
async function settleAndTeleport(page,view){
  await page.evaluate(({x,z,yaw})=>globalThis.__UVA_PERF__?.teleport?.(x,z,yaw),view);
  await page.waitForTimeout(1800);
  await page.evaluate(async()=>{for(let i=0;i<8;i++)await new Promise(r=>requestAnimationFrame(r));});
  return page.evaluate(()=>({
    player:globalThis.__UVA_PERF__?.getPlayer?.()??null,
    renderer:globalThis.__UVA_PERF__?.getRendererInfo?.()??null,
    geometryOwners:globalThis.__UVA_PERF__?.getGeometryOwnerProofStatus?.()??null,
    capture:globalThis.__UVA_PERF__?.getProofCaptureState?.()??null,
    quality:globalThis.__UVA_PERF__?.getQualityStatus?.()??null,
    camera:globalThis.__UVA_PERF__?.getNpcProofState?.()?.camera??null,
  }));
}

const VISUAL_VIEWS=[
 // Contract-fixed exact walking-scale Wilson views. Each camera position was
 // collision-free at grade in this lane's createCollisionSystem probe (zero
 // capsule hits at 0.42m radius / 1.75m height) and remains identical
 // before/after. northwest-mid reads the measured upper roofscape from the
 // high north walk at walking eye height; south-far reads the complete long
 // south frontal composition across the road; southwest-walk reads the west
 // and south facade ownership at a full-building walking distance;
 // east-south-open reads the eastern lower wing, nested upper mass, and
 // neighboring New Cabell fabric negative controls from open ground.
 {id:'wilson-northwest-mid',season:'winter',timeOfDay:'sunset',firstPerson:true,x:-90,z:315,targetX:-57,targetZ:350},
 {id:'wilson-south-far',season:'winter',timeOfDay:'sunset',firstPerson:true,x:-55,z:410,targetX:-56,targetZ:350},
 {id:'wilson-southwest-walk',season:'winter',timeOfDay:'sunset',firstPerson:true,x:-95,z:382,targetX:-58,targetZ:351},
 {id:'wilson-east-south-open',season:'winter',timeOfDay:'sunset',firstPerson:true,x:0,z:370,targetX:-45,targetZ:350},
].map(view=>({...view,yaw:yawToward(view.x,view.z,view.targetX,view.targetZ)}));

async function bundleHashes(url){
 const response=await fetch(url);
 const html=await response.text();
 const refs=[...html.matchAll(/(?:src|href)=\"([^\"]+\.(?:js|css)[^\"]*)\"/g)].map(m=>m[1]);
 const rows=[];
 for(const ref of refs){
   const assetUrl=new URL(ref,url);
   const body=Buffer.from(await (await fetch(assetUrl)).arrayBuffer());
   rows.push({path:assetUrl.pathname,sha256:createHash('sha256').update(body).digest('hex'),bytes:body.length});
 }
 return {pageSha256:createHash('sha256').update(html).digest('hex'),assets:rows};
}

async function captureBuild(browser,url,out,build){
  mkdirSync(out,{recursive:true});
  const rows=[];
  for(const view of VISUAL_VIEWS){
    const session=await enterProofPage(browser,url,view);
    try{
      const state=await settleAndTeleport(session.page,view);
      const file=path.join(out,`${view.id}.png`);
      await session.page.screenshot({path:file,timeout:60000});
      rows.push({...view,file:path.basename(file),state,consoleErrors:session.consoleErrors,pageErrors:session.pageErrors});
    }finally{await session.context.close();}
  }
  const manifest={build,url,bundleHashes:await bundleHashes(url),viewport:[1280,800],chromiumArgs:CHROMIUM_ARGS,settings:'fixed high quality winter/sunset; proof query hides local avatar/NPCs; landmarks preseeded; DOM overlay suppressed',views:rows};
  writeFileSync(path.join(out,'capture-state.json'),JSON.stringify(manifest,null,2));
  return manifest;
}
function visualDelta(base,cand){
  const br=base.state.renderer??{},cr=cand.state.renderer??{};
  const bg=base.state.geometryOwners??{},cg=cand.state.geometryOwners??{};
  return {
    calls:(cr.calls??0)-(br.calls??0),triangles:(cr.triangles??0)-(br.triangles??0),geometries:(cr.geometries??0)-(br.geometries??0),textures:(cr.textures??0)-(br.textures??0),programs:(cr.programs??0)-(br.programs??0),
    meshCount:(cg.meshCount??0)-(bg.meshCount??0),visibleMeshCount:(cg.visibleMeshCount??0)-(bg.visibleMeshCount??0),sceneUniqueGeometryCount:(cg.sceneUniqueGeometryCount??0)-(bg.sceneUniqueGeometryCount??0),
  };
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
    const comparisons=baseline.views.map(base=>{
      const cand=candidate.views.find(row=>row.id===base.id);
      const delta=visualDelta(base,cand);
      const errors=[...base.consoleErrors,...base.pageErrors,...cand.consoleErrors,...cand.pageErrors];
      const stateOk=base.state.capture?.proofHideLocalAvatar===true&&base.state.capture?.proofHideNpcs===true&&cand.state.capture?.proofHideLocalAvatar===true&&cand.state.capture?.proofHideNpcs===true&&base.state.quality?.activeLevel==='high'&&cand.state.quality?.activeLevel==='high';
      const resourcesOk=delta.calls===0&&delta.geometries===0&&delta.textures===0&&delta.programs===0&&delta.meshCount===0&&delta.visibleMeshCount===0&&delta.sceneUniqueGeometryCount===0;
      const trianglesOk=delta.triangles<=MAX_TRIANGLE_DELTA;
      return {id:base.id,delta,maxTriangleDelta:MAX_TRIANGLE_DELTA,errors,stateOk,resourcesOk,trianglesOk,ok:errors.length===0&&stateOk&&resourcesOk&&trianglesOk};
    });
    const summary={lane:LANE,maxTriangleDelta:MAX_TRIANGLE_DELTA,comparisons,ok:comparisons.every(row=>row.ok),locks:events,baselineCapture:path.join(out,'baseline','capture-state.json'),candidateCapture:path.join(out,'candidate','capture-state.json')};
    writeFileSync(path.join(out,'visual-summary.json'),JSON.stringify(summary,null,2));
    console.log(JSON.stringify(summary,null,2));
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
        query=gl.createQuery();gpu.depth+=1;gl.beginQuery(ext.TIME_ELAPSED_EXT,query);
        try{cb(ts)}finally{gl.endQuery(ext.TIME_ELAPSED_EXT);gpu.depth-=1;gpu.pending.push({query,seq:gpu.seq++,rafTimestampMs:ts});}
      }catch(error){gpu.errors.push(String(error?.message??error));try{cb(ts)}catch{}}
    });
    window.__UVA_GPU_TIMER_DRAIN__=()=>{
      const gpu=window.__UVA_GPU_TIMER__;const gl=document.querySelector('canvas')?.getContext('webgl2');
      if(!gl)return [];
      const rows=[],pending=[];
      for(const row of gpu.pending){
        if(gl.getQueryParameter(row.query,gl.QUERY_RESULT_AVAILABLE)){rows.push({seq:row.seq,rafTimestampMs:row.rafTimestampMs,gpuMs:gl.getQueryParameter(row.query,gl.QUERY_RESULT)/1e6});gl.deleteQuery(row.query)}else pending.push(row);
      }
      gpu.pending=pending;return rows;
    };
  };
}
async function measureFrameBuild(browser,url,view,repetition){
  const session=await enterProofPage(browser,url,view,installGpuTimer());
  const {context,page}=session;
  await page.evaluate(({x,z,yaw})=>globalThis.__UVA_PERF__?.teleport?.(x,z,yaw),view);
  await page.waitForTimeout(1000);
  const timerAvailable=await page.evaluate(()=>{const gl=document.querySelector('canvas')?.getContext('webgl2');return Boolean(gl?.getExtension?.('EXT_disjoint_timer_query_webgl2'))});
  if(!timerAvailable)throw new Error('EXT_disjoint_timer_query_webgl2 unavailable');
  await page.evaluate(async()=>{for(let i=0;i<360;i++)await new Promise(r=>requestAnimationFrame(r));});
  await page.waitForTimeout(500);
  await page.evaluate(()=>window.__UVA_GPU_TIMER_DRAIN__());
  await page.waitForTimeout(100);
  await page.evaluate(()=>window.__UVA_GPU_TIMER_DRAIN__());
  const sampleStart=await page.evaluate(async()=>{
    const boundary={seq:window.__UVA_GPU_TIMER__.seq,lastRafTimestampMs:window.__UVA_GPU_TIMER__.lastRafTimestamp};
    for(let i=0;i<120;i++)await new Promise(r=>requestAnimationFrame((ts)=>{window.__UVA_GPU_TIMER__.proofTimestamps.push(ts);r(ts)}));
    return boundary;
  });
  const proofTimestamps=await page.evaluate(()=>[...(window.__UVA_GPU_TIMER__?.proofTimestamps??[])]);
  const censusTimestampSet=new Set(proofTimestamps.slice(0,120));
  const rawRows=[];const deadline=Date.now()+2500;
  for(;;){
    rawRows.push(...await page.evaluate(()=>window.__UVA_GPU_TIMER_DRAIN__()));
    const substantive=new Set(rawRows.filter(r=>r.seq>=sampleStart.seq&&r.gpuMs>=0.02&&censusTimestampSet.has(r.rafTimestampMs)).map(r=>r.rafTimestampMs));
    if(substantive.size>=Math.min(120,censusTimestampSet.size)||Date.now()>deadline)break;
    await page.waitForTimeout(80);
  }
  const renderer=await page.evaluate(()=>globalThis.__UVA_PERF__?.getRendererInfo?.()??null);
  const geometryOwners=await page.evaluate(()=>globalThis.__UVA_PERF__?.getGeometryOwnerProofStatus?.()??null);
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
  const census=proofTimestamps.slice(0,120).map(ts=>groupsByTimestamp.get(ts)??{rafTimestampMs:ts,gpuMs:0,queryRows:0,missingGpu:true});
  const gpuSamples=census.map(g=>g.gpuMs);
  const wallSamples=census.map((g,i)=>i===0?g.rafTimestampMs-sampleStart.lastRafTimestampMs:g.rafTimestampMs-census[i-1].rafTimestampMs);
  return {repetition,sampleStart,gpuSampleCount:gpuSamples.length,wallSampleCount:wallSamples.length,proofTimestampCount:proofTimestamps.length,uniqueProofTimestampCount:new Set(proofTimestamps).size,missingGpuFrameCount:census.filter(g=>g.missingGpu===true||g.gpuMs<=0).length,rawQueryCount:filtered.length,
    gpuP50Ms:round(q(gpuSamples,.5)),gpuP95Ms:round(q(gpuSamples,.95)),gpuMeanMs:round(gpuSamples.reduce((a,b)=>a+b,0)/Math.max(1,gpuSamples.length)),wallP50Ms:round(q(wallSamples,.5)),wallP95Ms:round(q(wallSamples,.95)),wallMeanMs:round(wallSamples.reduce((a,b)=>a+b,0)/Math.max(1,wallSamples.length)),framesOver33Ms:wallSamples.filter(v=>v>33).length,renderer,geometryOwners,gpuSamples:gpuSamples.map(v=>round(v,4)),wallSamples:wallSamples.map(v=>round(v,4)),errors:[...session.consoleErrors,...session.pageErrors,...gpuErrors]};
}

const FRAME_POSES=VISUAL_VIEWS.map(view=>({...view}));
async function framePose(baselineUrl,candidateUrl,out,view,comparisonLabel='candidate'){
  const sequence=['A','B','A','B','B','A','A','B'];
  const runs=[];
  for(const [i,letter] of sequence.entries()){
    const build=letter==='A'?'baseline':'candidate';
    // Keep the contracted ABABBAAB ordering but isolate every repetition in a
    // fresh browser as well as a fresh context. On this shared SwiftShader VM,
    // retaining one GPU process across the sequence produced monotonic
    // thermal/resource drift larger than the 0.050 ms gate even in a
    // baseline-versus-baseline control.
    let runBrowser;
    try{
      runBrowser=await chromium.launch({headless:true,args:CHROMIUM_ARGS});
      runs.push({position:i+1,letter,build,...await measureFrameBuild(runBrowser,build==='baseline'?baselineUrl:candidateUrl,view,i+1)});
    }finally{
      if(runBrowser)await runBrowser.close();
    }
    await sleep(400);
  }
  const pairs=[0,2,4,6].map(start=>{
    const two=runs.slice(start,start+2),base=two.find(r=>r.build==='baseline'),cand=two.find(r=>r.build==='candidate');
    return {order:two.map(r=>r.letter).join(''),baselineGpuP50Ms:base.gpuP50Ms,candidateGpuP50Ms:cand.gpuP50Ms,deltaGpuP50Ms:round(cand.gpuP50Ms-base.gpuP50Ms),baselineGpuP95Ms:base.gpuP95Ms,candidateGpuP95Ms:cand.gpuP95Ms,deltaGpuP95Ms:round(cand.gpuP95Ms-base.gpuP95Ms),baselineWallP95Ms:base.wallP95Ms,candidateWallP95Ms:cand.wallP95Ms,deltaWallP95Ms:round(cand.wallP95Ms-base.wallP95Ms)};
  });
  const signedMeanGpuP50=round(pairs.reduce((s,p)=>s+p.deltaGpuP50Ms,0)/pairs.length);
  const baseMeanGpuP50=round(pairs.reduce((s,p)=>s+p.baselineGpuP50Ms,0)/pairs.length);
  const signedMeanGpuP95=round(pairs.reduce((s,p)=>s+p.deltaGpuP95Ms,0)/pairs.length);
  const baseMeanGpuP95=round(pairs.reduce((s,p)=>s+p.baselineGpuP95Ms,0)/pairs.length);
  const signedMeanWallP95=round(pairs.reduce((s,p)=>s+p.deltaWallP95Ms,0)/pairs.length);
  const baseMeanWallP95=round(pairs.reduce((s,p)=>s+p.baselineWallP95Ms,0)/pairs.length);
  const gpuP50RegressionPct=round(100*signedMeanGpuP50/Math.max(.001,baseMeanGpuP50),3);
  const wallP95RegressionPct=round(100*signedMeanWallP95/Math.max(.001,baseMeanWallP95),3);
  const gpuP50Limit=.050;
  const gpuP95Limit=.100;
  const wallP95Limit=Infinity;
  const meanAbsNoiseGpuP50=round(pairs.reduce((s,p)=>s+Math.abs(p.deltaGpuP50Ms),0)/pairs.length);
  const meanAbsNoiseGpuP95=round(pairs.reduce((s,p)=>s+Math.abs(p.deltaGpuP95Ms),0)/pairs.length);
  const meanAbsNoiseWallP95=round(pairs.reduce((s,p)=>s+Math.abs(p.deltaWallP95Ms),0)/pairs.length);
  const complete=runs.every(r=>r.gpuSampleCount===120&&r.wallSampleCount===120&&r.proofTimestampCount===120&&r.uniqueProofTimestampCount===120&&r.missingGpuFrameCount===0&&r.errors.length===0);
  const candidateFixedHighP95=Math.max(...runs.filter(r=>r.build==='candidate').map(r=>r.wallP95Ms));
  const framesOver33Ms=runs.filter(r=>r.build==='candidate').reduce((s,r)=>s+r.framesOver33Ms,0);
  const noiseInconclusive=!(meanAbsNoiseGpuP50<=Math.max(.05,gpuP50Limit*.75)&&meanAbsNoiseWallP95<=Math.max(.1,wallP95Limit*.75));
  const rendererDeltas=runs.filter(r=>r.build==='candidate').map((r,i)=>{
    const nearest=runs.filter(x=>x.build==='baseline')[Math.min(i,3)];
    return {candidateRun:r.repetition,baselineRun:nearest?.repetition,calls:(r.renderer?.calls??0)-(nearest?.renderer?.calls??0),triangles:(r.renderer?.triangles??0)-(nearest?.renderer?.triangles??0),geometries:(r.renderer?.geometries??0)-(nearest?.renderer?.geometries??0),textures:(r.renderer?.textures??0)-(nearest?.renderer?.textures??0),programs:(r.renderer?.programs??0)-(nearest?.renderer?.programs??0),meshCount:(r.geometryOwners?.meshCount??0)-(nearest?.geometryOwners?.meshCount??0),sceneUniqueGeometryCount:(r.geometryOwners?.sceneUniqueGeometryCount??0)-(nearest?.geometryOwners?.sceneUniqueGeometryCount??0)};
  });
  const rendererResourcesUnchanged=rendererDeltas.every(d=>d.calls===0&&d.geometries===0&&d.textures===0&&d.programs===0&&d.meshCount===0&&d.sceneUniqueGeometryCount===0);
  const triangleDeltaExplained=rendererDeltas.every(d=>d.triangles<=MAX_TRIANGLE_DELTA);
  const result={pose:view.id,method:'fresh-browser fresh-context exact ABABBAAB; 360 warmup frames; fixed exactly-120-frame census; drained EXT_disjoint_timer_query_webgl2; timestamp-grouped rAF callbacks; instrumentation-only sub-0.02ms rows excluded; no census frame deliberately dropped',sequence,runs,pairs,baselineMeanGpuP50Ms:baseMeanGpuP50,baselineMeanWallP95Ms:baseMeanWallP95,gpuP50RegressionMs:signedMeanGpuP50,gpuP50RegressionPct,gpuP50LimitMs:gpuP50Limit,gpuP95RegressionMs:signedMeanGpuP95,baselineMeanGpuP95Ms:baseMeanGpuP95,gpuP95LimitMs:gpuP95Limit,wallP95RegressionMs:signedMeanWallP95,wallP95RegressionPct,candidateFixedHighWallP95Ms:round(candidateFixedHighP95),framesOver33Ms,meanAbsolutePairNoiseGpuP50Ms:meanAbsNoiseGpuP50,meanAbsolutePairNoiseGpuP95Ms:meanAbsNoiseGpuP95,meanAbsolutePairNoiseWallP95Ms:meanAbsNoiseWallP95,noiseInconclusive,complete,rendererDeltas,rendererResourcesUnchanged,triangleDeltaExplained,maxTriangleDelta:MAX_TRIANGLE_DELTA,ok:signedMeanGpuP50<=gpuP50Limit&&signedMeanGpuP95<=gpuP95Limit&&candidateFixedHighP95<=17&&framesOver33Ms===0&&complete&&rendererResourcesUnchanged&&triangleDeltaExplained,errors:runs.flatMap(r=>r.errors)};
  writeFileSync(path.join(out,`gpu-timer-${view.id}-${comparisonLabel}-matrix.json`),JSON.stringify(result,null,2));
  return result;
}
async function frameMode(baselineUrl,candidateUrl,out,poseFilter=[]){
  mkdirSync(out,{recursive:true});
  const selectedPoses=poseFilter.length?FRAME_POSES.filter(view=>poseFilter.includes(view.id)):FRAME_POSES;
  if(selectedPoses.length===0)throw new Error(`no frame poses matched ${poseFilter.join(',')}`);
  const events=[];
  const browserToken=await acquireLock(BROWSER_LOCK,events);
  const heavyToken=await acquireLock(HEAVY_LOCK,events);
  try{
    const results=[];
    for(const view of selectedPoses){
      const candidate=await framePose(baselineUrl,candidateUrl,out,view,'candidate');
      // Required shared-VM calibration: immediately measure the exact same
      // ABABBAAB census with the baseline URL on both sides. A candidate delta
      // at or below this baseline-self noise floor must be disclosed rather
      // than claimed as either a pass or a failure.
      const baselineSelf=await framePose(baselineUrl,baselineUrl,out,view,'baseline-self-control');
      const gpuNoiseFloor=Math.max(...baselineSelf.pairs.map(p=>Math.abs(p.deltaGpuP50Ms)));
      const gpuP95NoiseFloor=Math.max(...baselineSelf.pairs.map(p=>Math.abs(p.deltaGpuP95Ms)));
      const wallNoiseFloor=Math.max(...baselineSelf.pairs.map(p=>Math.abs(p.deltaWallP95Ms)));
      results.push({
        ...candidate,
        baselineSelfControl:{
          gpuP50NoiseFloorMs:round(gpuNoiseFloor),
          gpuP95NoiseFloorMs:round(gpuP95NoiseFloor),
          wallP95NoiseFloorMs:round(wallNoiseFloor),
          meanAbsoluteGpuP50DeltaMs:baselineSelf.meanAbsolutePairNoiseGpuP50Ms,
          meanAbsoluteGpuP95DeltaMs:baselineSelf.meanAbsolutePairNoiseGpuP95Ms,
          meanAbsoluteWallP95DeltaMs:baselineSelf.meanAbsolutePairNoiseWallP95Ms,
          complete:baselineSelf.complete,
          errors:baselineSelf.errors,
        },
        candidateAtOrBelowBaselineSelfNoise:Math.abs(candidate.gpuP50RegressionMs)<=gpuNoiseFloor,
        noiseDisclosure:Math.abs(candidate.gpuP50RegressionMs)<=gpuNoiseFloor
          ? 'candidate gpuP50 delta is at or below same-session baseline-vs-baseline noise floor; neither pass nor failure is claimed from timing alone'
          : 'candidate gpuP50 delta exceeds same-session baseline-vs-baseline noise floor',
      });
    }
    const summary={lane:LANE,poses:results.map(r=>({pose:r.pose,ok:r.ok,gpuP50RegressionMs:r.gpuP50RegressionMs,gpuP50LimitMs:r.gpuP50LimitMs,wallP95RegressionMs:r.wallP95RegressionMs,gpuP95RegressionMs:r.gpuP95RegressionMs,gpuP95LimitMs:r.gpuP95LimitMs,candidateFixedHighWallP95Ms:r.candidateFixedHighWallP95Ms,framesOver33Ms:r.framesOver33Ms,noiseInconclusive:r.noiseInconclusive,candidateAtOrBelowBaselineSelfNoise:r.candidateAtOrBelowBaselineSelfNoise,baselineSelfControl:r.baselineSelfControl,complete:r.complete,rendererResourcesUnchanged:r.rendererResourcesUnchanged,triangleDeltaExplained:r.triangleDeltaExplained})),ok:results.every(r=>r.ok),locks:events};
    writeFileSync(path.join(out,'frame-summary.json'),JSON.stringify(summary,null,2));
    console.log(JSON.stringify(summary,null,2));
  }finally{
    releaseLock(HEAVY_LOCK,heavyToken,events);
    releaseLock(BROWSER_LOCK,browserToken,events);
    writeFileSync(path.join(out,'lock-evidence.json'),JSON.stringify(events,null,2));
  }
}


const SHARED_ARTIFACT_ROOT='/home/ubuntu/repos/uva/.artifacts/orchestrate/uva';
const WGS84='+proj=longlat +datum=WGS84 +no_defs';
const UTM17N='+proj=utm +zone=17 +datum=WGS84 +units=m +no_defs';
function localToUtm([x,z]){
  // Production world X is eastward and world Z is positive southward from the
  // Rotunda origin. This is the exact approximation used by the lane's formal
  // nDSM derivation script and is sufficient for the 1m-cell overlay at this
  // sub-100m scale.
  const metersPerDegreeLat=111320;
  const metersPerDegreeLon=111320*Math.cos(world.origin.lat*Math.PI/180);
  const lon=world.origin.lon+x/metersPerDegreeLon;
  const lat=world.origin.lat-z/metersPerDegreeLat;
  return proj4(WGS84,UTM17N,[lon,lat]);
}
function svgPolyline(ring,meta){
  const factor=2/meta.pixelSizeMeters;
  return ring.map(point=>{
    const [e,n]=localToUtm(point);
    const px=(e-(meta.e-meta.half))*factor;
    const py=(meta.n+meta.half-n)*factor;
    return `${px.toFixed(2)},${py.toFixed(2)}`;
  }).join(' ');
}
function diagnosticMode(out){
  mkdirSync(out,{recursive:true});
  const derived=JSON.parse(readFileSync(path.join(SHARED_ARTIFACT_ROOT,'r3wilsonmassing1','derive-output.json'),'utf8'));
  const meta=JSON.parse(readFileSync(path.join(SHARED_ARTIFACT_ROOT,'r3nexttier0','naip','wilson.json'),'utf8'));
  const overlaySource=path.join(SHARED_ARTIFACT_ROOT,'r3nexttier0','naip','wilson-overlay.png');
  copyFileSync(overlaySource,path.join(out,'naip-wilson-overlay.png'));
  copyFileSync(path.join(SHARED_ARTIFACT_ROOT,'r3wilsonmassing1','wilson-ndsm-ownership-components.png'),path.join(out,'wilson-ndsm-ownership-components.png'));
  const parent=world.buildings.find(b=>b.id==='w339366931');
  const part=world.buildings.find(b=>b.id==='w341345585');
  const cells=derived.directHeightHighComponents16m[0]?.cells??[];
  const factor=2/meta.pixelSizeMeters;
  const cellMarkup=cells.map(cell=>{
    const [e,n]=localToUtm([cell.lx,cell.lz]);
    const px=(e-(meta.e-meta.half))*factor;
    const py=(meta.n+meta.half-n)*factor;
    return `<circle cx="${px.toFixed(2)}" cy="${py.toFixed(2)}" r="1.45" fill="#ff00ff" opacity="0.42"/>`;
  }).join('\n');
  const sharedMarkup=(derived.parentPartBoundaryCoincidence.segments??[]).map(segment=>{
    const coords=segment.endpoints.map(point=>{
      const [e,n]=localToUtm(point);
      return `${((e-(meta.e-meta.half))*factor).toFixed(2)},${((meta.n+meta.half-n)*factor).toFixed(2)}`;
    }).join(' ');
    return `<polyline points="${coords}" fill="none" stroke="#00e5ff" stroke-width="3" opacity="0.85"/>`;
  }).join('\n');
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500" viewBox="0 0 500 500">
<image href="naip-wilson-overlay.png" x="0" y="0" width="500" height="500"/>
<polygon points="${svgPolyline(parent.footprint,meta)}" fill="none" stroke="#ff2438" stroke-width="2" opacity="0.95"/>
<polygon points="${svgPolyline(part.footprint,meta)}" fill="none" stroke="#ffe64a" stroke-width="2.5" opacity="0.95"/>
${sharedMarkup}
${cellMarkup}
<rect x="8" y="8" width="275" height="93" fill="rgba(0,0,0,0.72)"/>
<text x="15" y="27" fill="#ffffff" font-family="monospace" font-size="13">Wilson ownership/top-down evidence</text>
<text x="15" y="45" fill="#ff2438" font-family="monospace" font-size="12">red: parent sole lower envelope w339366931</text>
<text x="15" y="62" fill="#ffe64a" font-family="monospace" font-size="12">yellow: nested measured upper massing w341345585</text>
<text x="15" y="79" fill="#00e5ff" font-family="monospace" font-size="12">cyan: exact shared boundary segments</text>
<text x="15" y="96" fill="#ff00ff" font-family="monospace" font-size="12">magenta: direct >=16m 275-cell component centers</text>
</svg>`;
  writeFileSync(path.join(out,'wilson-naip-ownership-overlay.svg'),svg);
  const rows={lane:LANE,naip:meta,derivedConstants:derived.derivedConstants,containment:derived.containment,sharedBoundarySegments:derived.parentPartBoundaryCoincidence.sharedExactOuterBoundarySegmentCount,directHighComponent:{cellCount:derived.directHeightHighComponents16m[0]?.cellCount,centroidLocal:derived.directHeightHighComponents16m[0]?.centroidLocal,bboxUtm:derived.directHeightHighComponents16m[0]?.bboxUtm},ownership:{parent:'sole lower exterior envelope through measured 11.7m wall-to-roof cap; no continuous independent hip shell',nestedPart:'upper enclosure/massing only above that cap; no duplicated lower shell/foundation/opening/glazing',sharedBoundary:'exact boundary-coincident segments are interior non-rendering ownership planes'},evidenceLabels:derived.evidenceLabels,files:['naip-wilson-overlay.png','wilson-ndsm-ownership-components.png','wilson-naip-ownership-overlay.svg']};
  writeFileSync(path.join(out,'wilson-topdown-diagnostic.json'),JSON.stringify(rows,null,2));
  console.log(JSON.stringify(rows,null,2));
}

const [mode,...args]=process.argv.slice(2);
if(mode==='visual')await visualMode(args[0],args[1],args[2]??'./r3wilsonmassing1-visual-proof');
else if(mode==='frame')await frameMode(args[0],args[1],args[2]??'./r3wilsonmassing1-frame-proof',(args[3]??'').split(',').filter(Boolean));
else if(mode==='diagnostic')diagnosticMode(args[0]??'./r3wilsonmassing1-topdown-diagnostic');
else throw new Error('usage: proof-wilson-part-union.mjs visual|frame <baselineUrl> <candidateUrl> <outDir> [comma-separated-frame-pose-filter] | diagnostic <outDir>');
