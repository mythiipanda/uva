import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';

const LANE='r3porticoshell1';
const LOCK='/tmp/uva-browser-proof.lock';
const [url,out,mode='summer-day']=process.argv.slice(2);
if(!url||!out)throw new Error('usage: proof-r3porticoshell1-capture.mjs <url> <out> [summer-day|winter-sunset|production-firstscreen]');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function acquire(){
  const started=Date.now();
  for(;;){
    try{mkdirSync(LOCK);writeFileSync(path.join(LOCK,'owner'),LANE+'\n');return}
    catch(error){
      if(error?.code!=='EEXIST')throw error;
      if(Date.now()-started>300000)throw new Error('browser lock timeout owner '+(existsSync(path.join(LOCK,'owner'))?readFileSync(path.join(LOCK,'owner'),'utf8'):'unknown'));
      await sleep(500);
    }
  }
}
function release(){
  const owner=path.join(LOCK,'owner');
  if(!existsSync(owner)||readFileSync(owner,'utf8').trim()!==LANE)return;
  try{unlinkSync(owner);rmdirSync(LOCK)}catch{}
}
const yawToward=(x,z,tx,tz)=>Math.atan2(-(tx-x),-(tz-z));
mkdirSync(out,{recursive:true});
await acquire();
let browser;
const consoleErrors=[],pageErrors=[],requestFailures=[];
try{
  browser=await chromium.launch({headless:true,args:['--use-angle=vulkan','--enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan','--ignore-gpu-blocklist','--enable-gpu']});
  const page=await browser.newPage({viewport:{width:1280,height:800},reducedMotion:mode==='production-firstscreen'?'no-preference':'reduce'});
  page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text())});
  page.on('pageerror',error=>pageErrors.push(error.message));
  page.on('requestfailed',request=>requestFailures.push(`${request.url()}:${request.failure()?.errorText??'failed'}`));
  const landmarkIds=JSON.parse(readFileSync('public/data/world.json','utf8')).landmarks.map(l=>l.id);
  const productionDefault=mode==='production-firstscreen';
  const season=mode==='summer-day'?'summer':'winter';
  const timeOfDay=mode==='summer-day'?'day':'sunset';
  await page.addInitScript(({landmarkIds,season,timeOfDay,productionDefault})=>{
    window.localStorage.setItem('uva-simulator:interface',JSON.stringify({version:2,state:{
      settings:productionDefault?{}:{qualityPreference:'high',season,timeOfDay,sound:false,reducedMotion:true,firstPerson:false},
      customization:productionDefault?undefined:{displayName:'Proof',skinTone:'#C68642',shirtColor:'#E57200',pantsColor:'#232D4B',hat:'cap'},
      discoveredLandmarks:landmarkIds,foundMarks:[]}}));
    window.localStorage.setItem('uva-simulator:save',JSON.stringify({version:5,savedAt:'2026-01-01T00:00:00.000Z',progress:{discoveredLandmarks:landmarkIds,betaBridgePaintIndex:0},gameplay:{bucketCompleted:[],paintsApplied:0,emotesUsed:[],eventsAttended:[],traditionsHonored:[]}}));
  },{landmarkIds,season,timeOfDay,productionDefault});
  const proofUrl=new URL(url);
  proofUrl.searchParams.set('uvaProofHideLocalAvatar','1');
  proofUrl.searchParams.set('uvaProofHideNpcs','1');
  await page.goto(proofUrl.toString(),{waitUntil:'domcontentloaded'});
  const enter=page.getByRole('button',{name:/enter the grounds/i}).first();
  await enter.waitFor({state:'visible',timeout:90000});
  await enter.click({timeout:60000});
  await page.waitForFunction(()=>Boolean(window.__UVA_PERF__?.getPlayer?.()),null,{timeout:90000});
  await page.evaluate(()=>{
    const canvas=document.querySelector('main canvas');
    if(canvas)canvas.dataset.proofGameCanvas='true';
    const style=document.createElement('style');
    style.textContent="body *{visibility:hidden!important} [data-proof-game-canvas='true']{visibility:visible!important}";
    document.head.appendChild(style);
  });
  const states=[];
  async function capture(id,x,z,tx,tz,yawOverride){
    const yaw=yawOverride??yawToward(x,z,tx,tz);
    await page.evaluate(({x,z,yaw})=>window.__UVA_PERF__?.teleport?.(x,z,yaw),{x,z,yaw});
    await sleep(1600);
    await page.screenshot({path:path.join(out,`${id}.png`),timeout:60000});
    states.push({id,camera:{x,z,targetX:tx,targetZ:tz,yaw},state:await page.evaluate(()=>({player:window.__UVA_PERF__?.getPlayer?.()??null,renderer:window.__UVA_PERF__?.getRendererInfo?.()??null}))});
  }
  if(mode==='production-firstscreen'){
    await capture('00-production-default-firstscreen',-61.56,144.46,-61.56,144.46,-0.35009);
  }else{
    await capture('01-close-portico',-18,36,-4.4,12.8);
    await capture('02-south-lawn-axis',3,60,0,4);
    await capture('03-dome-skyline',2,43,0,4);
  }
  await writeFile(path.join(out,'capture-state.json'),JSON.stringify({url,proofUrl:proofUrl.toString(),mode,environment:{viewport:[1280,800],season:productionDefault?'production-default':season,timeOfDay:productionDefault?'production-default':timeOfDay,quality:productionDefault?'production-default':'high',proof:'landmarks seeded; local avatar/NPCs hidden; DOM UI hidden'},states,consoleErrors,pageErrors,requestFailures},null,2));
}finally{
  if(browser)await browser.close();
  release();
}
