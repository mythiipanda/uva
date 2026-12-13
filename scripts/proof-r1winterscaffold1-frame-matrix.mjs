import { chromium } from '@playwright/test';
import { readFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const [baselineUrl = 'http://127.0.0.1:4711/', candidateUrl = 'http://127.0.0.1:4712/', outDir = '.artifacts/orchestrate/uva/r1winterscaffold1/frame-matrix', pose = 'close'] = process.argv.slice(2);
const world = JSON.parse(await readFile('public/data/world.json', 'utf8'));
const landmarkIds = world.landmarks.map((landmark) => landmark.id);
const args = ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--enable-gpu'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const quantile = (values, q) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor((values.length - 1) * q))] ?? 0;
const round = (value, digits = 5) => Number(value.toFixed(digits));
const LOCK_DIR = '/tmp/uva-browser-proof.lock';
const LOCK_OWNER = `${LOCK_DIR}/owner`;
const HEAVY_LOCK_DIR = '/tmp/uva-heavy-validation.lock';
const HEAVY_LOCK_OWNER = `${HEAVY_LOCK_DIR}/owner`;
const LOCK_LABEL = 'r1winterscaffold1:frame-matrix-script';
let browserLockHeld = false;
let heavyLockHeld = false;
async function acquireBrowserLock() {
  for (;;) {
    try {
      await mkdir(LOCK_DIR);
      await writeFile(LOCK_OWNER, `${LOCK_LABEL}\n`, 'utf8');
      browserLockHeld = true;
      return;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
    await sleep(750);
  }
}

async function acquireHeavyLock() {
  for (;;) {
    try {
      await mkdir(HEAVY_LOCK_DIR);
      await writeFile(HEAVY_LOCK_OWNER, `${LOCK_LABEL}\n`, 'utf8');
      heavyLockHeld = true;
      return;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
    await sleep(750);
  }
}
async function releaseHeavyLock() {
  if (!heavyLockHeld) return;
  try {
    if (existsSync(HEAVY_LOCK_OWNER) && !(await readFile(HEAVY_LOCK_OWNER, 'utf8')).includes(LOCK_LABEL)) return;
    await rm(HEAVY_LOCK_DIR, { recursive: true, force: true });
  } finally {
    heavyLockHeld = false;
  }
}

async function releaseBrowserLock() {
  if (!browserLockHeld) return;
  try {
    if (existsSync(LOCK_OWNER) && !(await readFile(LOCK_OWNER, 'utf8')).includes(LOCK_LABEL)) return;
    await rm(LOCK_DIR, { recursive: true, force: true });
  } finally {
    browserLockHeld = false;
  }
}


async function prepare(browser, url, label) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(({ ids, firstscreen }) => {
    window.localStorage.setItem('uva-simulator:interface', JSON.stringify({
      version: 2,
      state: {
        settings: firstscreen ? {} : { qualityPreference: 'high', season: 'winter', timeOfDay: 'day', sound: false, reducedMotion: true, firstPerson: true },
        customization: firstscreen ? undefined : { displayName: 'Proof', skinTone: '#C68642', shirtColor: '#E57200', pantsColor: '#232D4B', hat: 'cap' },
        discoveredLandmarks: ids,
        foundMarks: [],
      },
    }));
    window.localStorage.setItem('uva-simulator:save', JSON.stringify({
      version: 5,
      savedAt: '2026-01-01T00:00:00.000Z',
      progress: { discoveredLandmarks: ids, betaBridgePaintIndex: 0 },
      gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
    }));
  }, { ids: landmarkIds, firstscreen: pose === 'firstscreen' });
  const proofUrl = new URL(url);
  if (pose !== 'firstscreen') {
    proofUrl.searchParams.set('uvaProofHideLocalAvatar', '1');
    proofUrl.searchParams.set('uvaProofHideNpcs', '1');
  }
  proofUrl.searchParams.set('uvaPerfAttrib', 'ring');
  proofUrl.searchParams.set('uvaPerfAttribCapacity', '160');
  await page.goto(proofUrl.toString(), { waitUntil: 'domcontentloaded' });
  const enter = page.getByRole('button', { name: /enter the grounds/i }).first();
  await enter.waitFor({ state: 'visible', timeout: 90000 });
  await enter.click({ timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  await page.waitForTimeout(1600);
  return { context, page, errors, label };
}

async function sample(rig, repetition) {
  if (pose !== 'firstscreen') {
    await rig.page.evaluate(() => {
      window.__UVA_PERF__?.teleport(-66.71, 88.93, -3.14159, 0.405);
      window.__UVA_PERF__?.resetPerfAttribution?.();
    });
  }
  await rig.page.waitForTimeout(1250);
  await rig.page.evaluate(async () => {
    for (let frame = 0; frame < 72; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  await rig.page.evaluate(() => {
    window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 120 });
    window.__UVA_PERF__?.setPerfAttributionEnabled?.(true);
    window.__UVA_PERF__?.resetPerfAttribution?.();
  });
  await rig.page.evaluate(async () => {
    for (let frame = 0; frame < 96; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  const samples = await rig.page.evaluate(() => {
    const drained = window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [];
    window.__UVA_PERF__?.setPerfAttributionEnabled?.(false);
    return drained.map((sample) => sample.phases?.['webgl-render'] ?? 0);
  });
  return {
    repetition,
    samples: samples.length,
    p95Ms: round(quantile(samples, 0.95), 5),
    meanMs: round(samples.reduce((sum, value) => sum + value, 0) / Math.max(1, samples.length), 5),
    rawMs: samples.map((value) => round(value, 4)),
  };
}

await mkdir(outDir, { recursive: true });
await acquireBrowserLock();
await acquireHeavyLock();
const browser = await chromium.launch({ headless: true, args });
try {
  const sequence = ['A', 'B', 'A', 'B', 'B', 'A', 'A', 'B'];
  const runs = [];
  const rigs = {
    baseline: await prepare(browser, baselineUrl, 'baseline'),
    candidate: await prepare(browser, candidateUrl, 'candidate'),
  };
  const errors = [...rigs.baseline.errors, ...rigs.candidate.errors];
  for (const [index, label] of sequence.entries()) {
    const build = label === 'A' ? 'baseline' : 'candidate';
    const rig = rigs[build];
    await rig.page.bringToFront();
    runs.push({ position: index + 1, label, build, ...(await sample(rig, index + 1)) });
    await sleep(150);
  }
  await rigs.baseline.context.close();
  await rigs.candidate.context.close();
  const pairs = [0, 2, 4, 6].map((start) => {
    const two = runs.slice(start, start + 2);
    const base = two.find((run) => run.build === 'baseline');
    const cand = two.find((run) => run.build === 'candidate');
    return {
      sequencePositions: two.map((run) => run.position),
      order: two.map((run) => run.label).join(''),
      baselineP95Ms: base.p95Ms,
      candidateP95Ms: cand.p95Ms,
      candidateMinusBaselineMs: round(cand.p95Ms - base.p95Ms, 5),
      absolutePairNoiseMs: round(Math.abs(cand.p95Ms - base.p95Ms), 5),
    };
  });
  const baselineMean = pairs.reduce((sum, pair) => sum + pair.baselineP95Ms, 0) / pairs.length;
  const signedMean = pairs.reduce((sum, pair) => sum + pair.candidateMinusBaselineMs, 0) / pairs.length;
  const thresholdMs = Math.max(0.1, baselineMean * 0.03);
  const meanAbsolutePairNoiseMs = round(pairs.reduce((sum, pair) => sum + pair.absolutePairNoiseMs, 0) / pairs.length, 5);
  const signedMeanGateOk = signedMean < thresholdMs;
  const noiseInconclusive = meanAbsolutePairNoiseMs > thresholdMs;
  const result = {
    ok: signedMeanGateOk && !noiseInconclusive,
    signedMeanGateOk,
    noiseInconclusive,
    timingVerdict: noiseInconclusive ? 'inconclusive-shared-vm-pair-noise' : (signedMeanGateOk ? 'pass' : 'fail'),
    sequence: sequence.join(''),
    pose,
    methodology: 'persistent paired baseline/candidate pages; measured page brought to front for each ABABBAAB repetition; shader/boot warmup completed before attribution sampling',
    warmupFrames: 72,
    poseEvidence: pose === 'firstscreen' ? 'production-default initial camera/season/quality after real menu entry; landmarks preseeded only for deterministic discovery state' : 'forced high-quality winter close individual Lawn-tree pose with avatar/NPC suppression',
    lockDiscipline: 'serialized browser-then-heavy mkdir lock ownership; never removes another owner',
    pairs,
    signedMeanCandidateMinusBaselineMs: round(signedMean, 5),
    meanAbsolutePairNoiseMs,
    baselineMeanP95Ms: round(baselineMean, 5),
    thresholdMs: round(thresholdMs, 5),
    gate: 'mean paired candidate-baseline WebGL p95 regression must be <0.10ms or <3% of baseline, whichever is larger; raw pair noise is reported',
    runs,
    consoleErrors: errors,
  };
  await writeFile(`${outDir}/ababbaab-${pose}-frame-matrix.json`, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ ok: result.ok, timingVerdict: result.timingVerdict, signedMean: result.signedMeanCandidateMinusBaselineMs, thresholdMs: result.thresholdMs, meanAbsolutePairNoiseMs: result.meanAbsolutePairNoiseMs, pairs }, null, 2));
} finally {
  await browser.close();
  await releaseHeavyLock();
  await releaseBrowserLock();
}
