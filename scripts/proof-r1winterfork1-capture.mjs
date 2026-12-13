import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';

const LANE='r1winterfork1';
const LOCK='/tmp/uva-browser-proof.lock';
const url=process.argv[2];
const out=process.argv[3];
const mode=process.argv[4]??'full';
if(!url||!out)throw new Error('usage: capture.mjs <url> <out> [full|summer-firstscreen|autumn-close]');
const controlSeason=mode==='summer-firstscreen'?'summer':mode==='autumn-close'?'autumn':'winter';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function acquire(){const started=Date.now();for(;;){try{mkdirSync(LOCK);writeFileSync(path.join(LOCK,'owner'),LANE+'\n');return}catch(e){if(e?.code!=='EEXIST')throw e;if(Date.now()-started>180000)throw new Error('browser lock timeout owner '+(existsSync(path.join(LOCK,'owner'))?readFileSync(path.join(LOCK,'owner'),'utf8'):'unknown'));await sleep(500)}}}
function release(){const p=path.join(LOCK,'owner');if(!existsSync(p)||readFileSync(p,'utf8').trim()!==LANE)return;try{unlinkSync(p);rmdirSync(LOCK)}catch{}}
const yawToward=(x,z,tx,tz)=>Math.atan2(-(tx-x),-(tz-z));
mkdirSync(out,{recursive:true});
await acquire();
let browser;
const consoleErrors=[],pageErrors=[];
try{
 browser=await chromium.launch({headless:true,args:['--use-angle=vulkan','--enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan','--ignore-gpu-blocklist','--enable-gpu']});
 const page=await browser.newPage({viewport:{width:1280,height:800}});
 page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text())});
 page.on('pageerror',e=>pageErrors.push(e.message));
 const t0=Date.now();
 await page.addInitScript(({landmarkIds,season})=>{window.localStorage.setItem('uva-simulator:interface',JSON.stringify({version:2,state:{settings:{qualityPreference:'auto',season,timeOfDay:'sunset',sound:true,reducedMotion:false,firstPerson:false},customization:{displayName:'Proof',skinTone:'#C68642',shirtColor:'#E57200',pantsColor:'#232D4B',hat:'cap'},discoveredLandmarks:landmarkIds,foundMarks:[]}}));window.localStorage.setItem('uva-simulator:save',JSON.stringify({version:4,savedAt:new Date(0).toISOString(),progress:{discoveredLandmarks:landmarkIds,foundSevenMarks:[],unlockedGlide:false,unlockedFoamSaber:false,bestTimesMs:{},betaBridgePaintIndex:0},gameplay:{sevenAwakened:false,bucketCompleted:[],paintsApplied:0,saberTags:0,saberComboBest:0,emotesUsed:[],runsCompleted:[],eventsAttended:[],echoesFound:[],traditionsHonored:[],hecklersRepelled:0}}));},{landmarkIds:JSON.parse(readFileSync('public/data/world.json','utf8')).landmarks.map(l=>l.id),season:controlSeason});
 const proofUrl=new URL(url);proofUrl.searchParams.set('uvaProofHideLocalAvatar','1');proofUrl.searchParams.set('uvaProofHideNpcs','1');
 await page.goto(proofUrl.toString(),{waitUntil:'domcontentloaded'});
 await page.getByRole('button',{name:/enter the grounds/i}).first().waitFor({state:'visible',timeout:90000});
 const readyMs=Date.now()-t0;
 await page.getByRole('button',{name:/enter the grounds/i}).first().click({timeout:60000});
 await page.evaluate(()=>{const c=document.querySelector('main canvas');if(c)c.dataset.proofGameCanvas='true';const st=document.createElement('style');st.id='audit-clean-canvas';st.textContent="body *{visibility:hidden!important} [data-proof-game-canvas='true']{visibility:visible!important}";document.head.appendChild(st)});
 await sleep(1000);
 await page.screenshot({path:path.join(out,mode==='summer-firstscreen'?'06-summer-firstscreen-control-1s.png':'01-production-default-firstscreen-1s.png'),timeout:60000});
 await sleep(4000);
 await page.screenshot({path:path.join(out,mode==='summer-firstscreen'?'06-summer-firstscreen-control-5s.png':'01-production-default-firstscreen-5s.png'),timeout:60000});
 const initialState=await page.evaluate(()=>({player:globalThis.__UVA_PERF__?.getPlayer?.()??null,renderer:globalThis.__UVA_PERF__?.getRendererInfo?.()??null,gameEngineAssets:performance.getEntriesByType('resource').map(e=>e.name).filter(n=>n.includes('GameEngine-'))}));
 const allViews=[
   ['02-east-range-walking-w339377834',-5.2,82,2.6,85.0],
   ['03-west-range-walking-w339379992',-73,104,-79.9,96.2],
   ['04-lawn-axis-oblique-two-pavilions',-45,140,-0.03876699246457678,0.4448510271856776],
   [mode==='autumn-close'?'07-autumn-close-control':'05-close-lawn-tree-n3465746670',-66.71,88.93,-66.71,116.93],
 ];
 const views=mode==='summer-firstscreen'?[]:mode==='autumn-close'?allViews.slice(3):allViews;
 const states=[];
 for(const [id,x,z,tx,tz] of views){
   const yaw=yawToward(x,z,tx,tz);
   await page.evaluate(({x,z,yaw})=>globalThis.__UVA_PERF__?.teleport?.(x,z,yaw),{x,z,yaw});
   await sleep(1800);
   await page.screenshot({path:path.join(out,`${id}.png`),timeout:60000});
   const frameProbe=await page.evaluate(async()=>new Promise(resolve=>{let frames=0;const start=performance.now();function tick(){frames+=1;const elapsed=performance.now()-start;if(elapsed>=1000)resolve({frames,elapsedMs:elapsed,fps:frames/(elapsed/1000)});else requestAnimationFrame(tick)}requestAnimationFrame(tick);setTimeout(()=>resolve({frames,elapsedMs:performance.now()-start,fps:null,timedOut:true}),1800)}));
   states.push({id,camera:{x,z,targetX:tx,targetZ:tz,yaw},state:await page.evaluate(()=>({player:globalThis.__UVA_PERF__?.getPlayer?.()??null,renderer:globalThis.__UVA_PERF__?.getRendererInfo?.()??null})),frameProbe});
 }
 await writeFile(path.join(out,'capture-state.json'),JSON.stringify({url,proofUrl:proofUrl.toString(),readyMs,environment:{viewport:[1280,800],settings:`production-default ${controlSeason}/sunset camera/settings; landmarks explicitly seeded to suppress first-discovery celebration; proof query hides local avatar/NPCs; DOM UI hidden`,chromiumArgs:['--use-angle=vulkan','--enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan','--ignore-gpu-blocklist','--enable-gpu'],frameProbeCaveat:'headless requestAnimationFrame timing is noisy diagnostic evidence, not a benchmark'},initialState,states,consoleErrors,pageErrors},null,2));
} finally {
 if(browser)await browser.close();
 release();
}
