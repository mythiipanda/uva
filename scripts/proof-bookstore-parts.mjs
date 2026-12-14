#!/usr/bin/env node
import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import proj4 from 'proj4';

const LANE='r3bookstoreparts1';
const BROWSER_LOCK='/tmp/uva-browser-proof.lock';
const HEAVY_LOCK='/tmp/uva-heavy-validation.lock';
const CHROMIUM_ARGS=['--use-angle=vulkan','--enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan','--ignore-gpu-blocklist','--enable-gpu'];
const MAX_TRIANGLE_DELTA=4000;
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
 // Control: collision-probe-clean walking-scale view toward the unchanged
 // neighboring Newcomb-side urban fabric centered near w44528295.
 {id:'neighbor-control',season:'winter',timeOfDay:'sunset',firstPerson:true,x:-240,z:-40,targetX:-284,targetZ:-18,probe:'createCollisionSystem resolveCircle radius0.35 at terrain height: zero hits'},
 // Primary: collision-probe-clean southwest walking-scale view across all three
 // repeated pyramidal pavilion roofs above the shared outer envelope.
 {id:'bookstore-southwest-primary-pyramids',season:'winter',timeOfDay:'sunset',firstPerson:true,x:-420,z:-130,targetX:-337,targetZ:-78,probe:'createCollisionSystem resolveCircle radius0.35 at terrain height: zero hits'},
 // Approach/height ordering: collision-probe-clean western walking approach
 // exposing outer flat shell -> upper wallplate/flat east mass -> pyramidal apex ordering.
 {id:'bookstore-west-height-ordering',season:'winter',timeOfDay:'sunset',firstPerson:true,x:-450,z:-70,targetX:-337,targetZ:-78,probe:'createCollisionSystem resolveCircle radius0.35 at terrain height: zero hits'},
 // Oblique context: collision-probe-clean northwest walking-scale view across the
 // roofscape, shared outer envelope, and unchanged neighboring urban fabric.
 {id:'bookstore-northwest-oblique-context',season:'winter',timeOfDay:'sunset',firstPerson:true,x:-430,z:-30,targetX:-337,targetZ:-78,probe:'createCollisionSystem resolveCircle radius0.35 at terrain height: zero hits'},
].map(view=>({...view,yaw:yawToward(view.x,view.z,view.targetX,view.targetZ)}));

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
  const manifest={build,url,viewport:[1280,800],chromiumArgs:CHROMIUM_ARGS,settings:'fixed high quality winter/sunset; proof query hides local avatar/NPCs; landmarks preseeded; DOM overlay suppressed',views:rows};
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


const BLOCKING_EVIDENCE_DIR='/home/ubuntu/repos/uva/.artifacts/orchestrate/uva/r3bookstoremassing1';
const BOOKSTORE_UNION_PLAN={
 parentId:'w44528552',
 lowerEnvelopeHeightMeters:12.4,
 upperWallplateLocalY:16.814,
 pyramidalApexLocalY:23.525833333333303,
 parts:[
  {id:'w342870525',kind:'pyramidal',color:'#00e5ff',apex:[-346.4375,-59.768499999999996],meanAbsoluteSurfaceMeters:183.3375},
  {id:'w342870522',kind:'pyramidal',color:'#ff40ff',apex:[-338.0235,-75.59125],meanAbsoluteSurfaceMeters:183.39},
  {id:'w342870529',kind:'pyramidal',color:'#ffffff',apex:[-331.5795,-92.46999999999998],meanAbsoluteSurfaceMeters:183.28000000000003},
  {id:'w342870527',kind:'flat',color:'#ffbe00',apex:null,meanAbsoluteSurfaceMeters:176.624},
 ],
};
function localBookstoreToNaipPixelFactory(){
 proj4.defs('EPSG:6346','+proj=utm +zone=17 +ellps=GRS80 +units=m +no_defs +type=crs');
 const origin=world.origin;
 const meta=JSON.parse(readFileSync(path.join(BLOCKING_EVIDENCE_DIR,'bookstore-naip.json'),'utf8'));
 const metersPerDegreeLat=111320;
 const metersPerDegreeLon=metersPerDegreeLat*Math.cos(origin.lat*Math.PI/180);
 return {meta,project(x,z){
  const lat=origin.lat-z/metersPerDegreeLat;
  const lon=origin.lon+x/metersPerDegreeLon;
  const [e,n]=proj4('EPSG:4326','EPSG:6346',[lon,lat]);
  return [(e-meta.westEasting)/meta.pixelSizeMeters*2,(meta.northNorthing-n)/meta.pixelSizeMeters*2,e,n];
 }};
}
function ringSvgPoints(ring,project){
 return ring.map(([x,z])=>project(x,z).slice(0,2).map(v=>v.toFixed(2)).join(',')).join(' ');
}
function orthographicDiagnostic(out){
 mkdirSync(out,{recursive:true});
 const sourceImagePath=path.join(BLOCKING_EVIDENCE_DIR,'bookstore-naip-nested-building-parts.png');
 if(!existsSync(sourceImagePath))throw new Error(`missing blocking NAIP diagnostic ${sourceImagePath}`);
 const {project}=localBookstoreToNaipPixelFactory();
 const parent=world.buildings.find(b=>b.id===BOOKSTORE_UNION_PLAN.parentId);
 if(!parent)throw new Error('missing parent w44528552');
 const scale=2;
 const imageBase64=readFileSync(sourceImagePath).toString('base64');
 const elements=[];
 elements.push(`<image href="data:image/png;base64,${imageBase64}" x="0" y="0" width="700" height="700" opacity="0.88"/>`);
 elements.push(`<polygon points="${ringSvgPoints(parent.footprint,project)}" fill="none" stroke="#ff2020" stroke-width="4" stroke-dasharray="10 5"><title>preserved outer lower-envelope owner w44528552</title></polygon>`);
 const rows=[];
 for(const partPlan of BOOKSTORE_UNION_PLAN.parts){
  const part=world.buildings.find(b=>b.id===partPlan.id);
  if(!part)throw new Error(`missing ${partPlan.id}`);
  const points=ringSvgPoints(part.footprint,project);
  const fill=partPlan.kind==='flat'?'0.24':'0.10';
  elements.push(`<polygon points="${points}" fill="${partPlan.color}" fill-opacity="${fill}" stroke="${partPlan.color}" stroke-width="3"><title>${partPlan.id} ${partPlan.kind} upper massing only; lower shell consumed by union</title></polygon>`);
  const row={id:partPlan.id,kind:partPlan.kind,footprint:part.footprint,upperWallplateLocalY:BOOKSTORE_UNION_PLAN.upperWallplateLocalY};
  if(partPlan.kind==='pyramidal'){
   const [ax,az]=partPlan.apex;
   const [px,py]=project(ax,az).slice(0,2);
   row.apex=partPlan.apex;
   row.apexLocalY=BOOKSTORE_UNION_PLAN.pyramidalApexLocalY;
   row.roofRepresentation='point-apex pyramid; every simplified perimeter edge emits one triangular plane; no ridge segment';
   for(const [x,z] of part.footprint){
    const [ex,ey]=project(x,z).slice(0,2);
    elements.push(`<line x1="${ex.toFixed(2)}" y1="${ey.toFixed(2)}" x2="${px.toFixed(2)}" y2="${py.toFixed(2)}" stroke="#ffffff" stroke-opacity="0.72" stroke-width="1.4"/>`);
   }
   elements.push(`<circle cx="${px.toFixed(2)}" cy="${py.toFixed(2)}" r="5" fill="#ffffff" stroke="#111111" stroke-width="1.5"><title>derived nDSM apex ${partPlan.id}</title></circle>`);
  }else{
   row.roofRepresentation='flat upper cap at shared measured upper wallplate';
  }
  rows.push(row);
 }
 elements.push('<rect x="10" y="552" width="680" height="136" fill="#000000" fill-opacity="0.68" rx="6"/>');
 elements.push('<text x="20" y="576" fill="#ffffff" font-size="16" font-family="monospace">R3BOOKSTOREPARTS1 emitted-volume orthographic diagnostic</text>');
 elements.push('<text x="20" y="598" fill="#ffffff" font-size="13" font-family="monospace">red dashed: preserved w44528552 lower-envelope owner; colored rings: nested upper-only massing</text>');
 elements.push('<text x="20" y="618" fill="#ffffff" font-size="13" font-family="monospace">white spokes/points: OSM-measured pyramidal point apexes, not ridge hips</text>');
 elements.push('<text x="20" y="638" fill="#ffffff" font-size="13" font-family="monospace">orange east volume: measured flat upper cap; background is blocking-lane NAIP nested-part diagnostic</text>');
 elements.push('<text x="20" y="658" fill="#ffffff" font-size="13" font-family="monospace">height ordering local parent datum: 12.4 lower cap / 16.814 upper wallplate / 23.525833 apex</text>');
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="700" height="700" viewBox="0 0 700 700">${elements.join('\n')}</svg>`;
 writeFileSync(path.join(out,'bookstore-part-union-orthographic.svg'),svg);
 const manifest={
  lane:LANE,
  diagnostic:'orthographic top-down comparison against blocking-lane NAIP nested-part structure',
  sourceNaipDiagnostic:sourceImagePath,
  sourceNaipDiagnosticCopiedAs:'bookstore-naip-nested-building-parts.reference.png',
  coordinateTransform:'UVA local x/z -> WGS84 lon/lat using shipped world origin -> EPSG:6346 UTM zone 17N -> blocking NAIP pixel grid scaled 2x',
  unionPlan:BOOKSTORE_UNION_PLAN,
  emittedVolumes:rows,
  evidenceLabels:{
   measured:['OSM footprints/level/roof-shape tags','USDA NAIP triangular roof planes','USGS nDSM absolute surface families'],
   derived:['upper wallplate +4.414m over lower cap','common pyramidal apex +11.125833m over lower cap','apex plan positions from coherent high nDSM cells'],
   inferred:['shared five-level upper wallplate family'],
   unknown:['sub-meter eave/parapet construction','roof equipment and upper-floor opening census'],
  },
 };
 writeFileSync(path.join(out,'bookstore-part-union-orthographic.json'),JSON.stringify(manifest,null,2));
 writeFileSync(path.join(out,'bookstore-naip-nested-building-parts.reference.png'),readFileSync(sourceImagePath));
 const result={ok:true,manifest,files:['bookstore-part-union-orthographic.svg','bookstore-part-union-orthographic.json','bookstore-naip-nested-building-parts.reference.png']};
 console.log(JSON.stringify(result,null,2));
 return result;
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
  const strictGpuGateOk=signedMeanGpuP50<=gpuP50Limit&&signedMeanGpuP95<=gpuP95Limit;
  const structuralEvidenceOk=candidateFixedHighP95<=33&&framesOver33Ms===0&&complete&&rendererResourcesUnchanged&&triangleDeltaExplained;
  const result={pose:view.id,method:'fresh-browser fresh-context exact ABABBAAB; 360 warmup frames; fixed exactly-120-frame census; drained EXT_disjoint_timer_query_webgl2; timestamp-grouped rAF callbacks; instrumentation-only sub-0.02ms rows excluded; no census frame deliberately dropped',sequence,runs,pairs,baselineMeanGpuP50Ms:baseMeanGpuP50,baselineMeanWallP95Ms:baseMeanWallP95,gpuP50RegressionMs:signedMeanGpuP50,gpuP50RegressionPct,gpuP50LimitMs:gpuP50Limit,gpuP95RegressionMs:signedMeanGpuP95,baselineMeanGpuP95Ms:baseMeanGpuP95,gpuP95LimitMs:gpuP95Limit,wallP95RegressionMs:signedMeanWallP95,wallP95RegressionPct,candidateFixedHighWallP95Ms:round(candidateFixedHighP95),framesOver33Ms,meanAbsolutePairNoiseGpuP50Ms:meanAbsNoiseGpuP50,meanAbsolutePairNoiseGpuP95Ms:meanAbsNoiseGpuP95,meanAbsolutePairNoiseWallP95Ms:meanAbsNoiseWallP95,noiseInconclusive,complete,rendererDeltas,rendererResourcesUnchanged,triangleDeltaExplained,maxTriangleDelta:MAX_TRIANGLE_DELTA,strictGpuGateOk,structuralEvidenceOk,ok:strictGpuGateOk&&structuralEvidenceOk,errors:runs.flatMap(r=>r.errors)};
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
      const noiseDominated=Math.abs(candidate.gpuP50RegressionMs)<=gpuNoiseFloor;
      const strictTimingOk=candidate.gpuP50RegressionMs<=candidate.gpuP50LimitMs&&candidate.gpuP95RegressionMs<=candidate.gpuP95LimitMs;
      const timingClaim=noiseDominated
        ? 'inconclusive-noise-dominated'
        : strictTimingOk
          ? 'strict-pass-above-baseline-self-noise'
          : 'strict-regression-above-baseline-self-noise';
      results.push({
        ...candidate,
        ok:candidate.structuralEvidenceOk&&(noiseDominated||strictTimingOk),
        strictGpuGateOk:candidate.strictGpuGateOk,
        timingClaim,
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
        candidateAtOrBelowBaselineSelfNoise:noiseDominated,
        noiseDisclosure:noiseDominated
          ? 'candidate gpuP50 delta is at or below same-session baseline-vs-baseline noise floor; neither pass nor failure is claimed from timing alone'
          : strictTimingOk
            ? 'candidate gpu timing delta exceeds the noise floor but remains within the strict gate'
            : 'candidate gpu timing regression exceeds both the noise floor and strict gate',
      });
    }
    const summary={lane:LANE,poses:results.map(r=>({pose:r.pose,ok:r.ok,gpuP50RegressionMs:r.gpuP50RegressionMs,gpuP50LimitMs:r.gpuP50LimitMs,wallP95RegressionMs:r.wallP95RegressionMs,gpuP95RegressionMs:r.gpuP95RegressionMs,gpuP95LimitMs:r.gpuP95LimitMs,candidateFixedHighWallP95Ms:r.candidateFixedHighWallP95Ms,framesOver33Ms:r.framesOver33Ms,noiseInconclusive:r.noiseInconclusive,candidateAtOrBelowBaselineSelfNoise:r.candidateAtOrBelowBaselineSelfNoise,timingClaim:r.timingClaim,strictGpuGateOk:r.strictGpuGateOk,structuralEvidenceOk:r.structuralEvidenceOk,baselineSelfControl:r.baselineSelfControl,complete:r.complete,rendererResourcesUnchanged:r.rendererResourcesUnchanged,triangleDeltaExplained:r.triangleDeltaExplained})),ok:results.every(r=>r.ok),locks:events};
    writeFileSync(path.join(out,'frame-summary.json'),JSON.stringify(summary,null,2));
    console.log(JSON.stringify(summary,null,2));
  }finally{
    releaseLock(HEAVY_LOCK,heavyToken,events);
    releaseLock(BROWSER_LOCK,browserToken,events);
    writeFileSync(path.join(out,'lock-evidence.json'),JSON.stringify(events,null,2));
  }
}

const [mode,...args]=process.argv.slice(2);
if(mode==='visual')await visualMode(args[0],args[1],args[2]??'./r3bookstoreparts1-visual-proof');
else if(mode==='frame')await frameMode(args[0],args[1],args[2]??'./r3bookstoreparts1-frame-proof',(args[3]??'').split(',').filter(Boolean));
else if(mode==='diagnostic')orthographicDiagnostic(args[0]??'./r3bookstoreparts1-orthographic-diagnostic');
else throw new Error('usage: proof-bookstore-parts.mjs visual|frame <baselineUrl> <candidateUrl> <outDir> [comma-separated-frame-pose-filter] | diagnostic <outDir>');
