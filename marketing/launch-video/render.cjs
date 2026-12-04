#!/usr/bin/env node
/*
 * Render the Atlas launch video: steps the deterministic timeline in index.html frame by frame,
 * screenshots each frame with Playwright/Chromium and pipes it into ffmpeg (H.264, yuv420p, faststart).
 *
 *   node render.cjs                       full render  -> out/atlas-beta-launch-16x9.mp4
 *   node render.cjs --stills 1.5,6,11     PNG stills at those seconds -> out/stills/
 *   node render.cjs --from 8 --to 17      render just a range (preview)
 *   node render.cjs --workers 4           render in parallel segments, then join them
 *
 * Needs: node 18+, playwright (with Chromium) resolvable from here (NODE_PATH ok), ffmpeg on PATH.
 */
const { chromium } = require('playwright');
const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const here = __dirname;
const outDir = path.join(here, 'out');
fs.mkdirSync(path.join(outDir, 'stills'), { recursive: true });
const url = pathToFileURL(path.join(here, 'index.html')).href;
const W = 1920, H = 1080;

async function openPage(browser) {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => { console.error('page error:', e.message); process.exitCode = 1; });
  await page.goto(url);
  await page.evaluate(() => window.READY);
  return page;
}

function ffmpegProc(outFile, fps, crf, preset) {
  const p = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
    '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p', '-r', String(fps), '-g', String(fps * 2),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', outFile], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((res, rej) => { p.on('close', (c) => (c === 0 ? res() : rej(new Error('ffmpeg exited ' + c)))); });
  return { p, done };
}

async function renderFrames(page, from, to, fps, outFile, crf, preset, tag) {
  const { p, done } = ffmpegProc(outFile, fps, crf, preset);
  const t0 = Date.now();
  for (let f = from; f < to; f++) {
    await page.evaluate((t) => window.renderAt(t), f / fps);
    const buf = await page.screenshot({ type: 'png' });
    if (!p.stdin.write(buf)) await new Promise((r) => p.stdin.once('drain', r));
    if ((f - from) % 60 === 0) console.log(`[${tag}] frame ${f - from}/${to - from}  (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  }
  p.stdin.end();
  await done;
}

(async () => {
  const browser = await chromium.launch({ args: ['--disable-gpu', '--force-color-profile=srgb'] });
  const probe = await openPage(browser);
  const { fps, dur } = await probe.evaluate(() => ({ fps: window.FPS, dur: window.DURATION }));

  const stills = opt('--stills');
  if (stills) {
    for (const s of stills.split(',')) {
      await probe.evaluate((t) => window.renderAt(t), Number(s));
      const file = path.join(outDir, 'stills', `t-${String(s).replace('.', '_')}.png`);
      await probe.screenshot({ path: file, type: 'png' });
      console.log('wrote', file);
    }
    await browser.close();
    return;
  }

  const from = Math.round(Number(opt('--from', 0)) * fps);
  const to = Math.min(Math.round(Number(opt('--to', dur)) * fps), Math.round(dur * fps));
  const crf = opt('--crf', '17'); const preset = opt('--preset', 'slow');
  const workers = Math.max(1, Math.min(Number(opt('--workers', 1)), os.cpus().length));
  const outFile = path.resolve(opt('--out', path.join(outDir, 'atlas-beta-launch-16x9.mp4')));
  const t0 = Date.now();

  if (workers === 1) {
    await renderFrames(probe, from, to, fps, outFile, crf, preset, 'w0');
  } else {
    const pages = [probe]; for (let i = 1; i < workers; i++) pages.push(await openPage(browser));
    const per = Math.ceil((to - from) / workers); const segs = [];
    await Promise.all(pages.map((pg, i) => {
      const a = from + i * per, b = Math.min(to, a + per); if (a >= b) return Promise.resolve();
      const seg = path.join(outDir, `seg-${i}.mp4`); segs.push([i, seg]);
      return renderFrames(pg, a, b, fps, seg, crf, preset, 'w' + i);
    }));
    segs.sort((x, y) => x[0] - y[0]);
    const list = path.join(outDir, 'segs.txt');
    fs.writeFileSync(list, segs.map(([, s]) => `file '${s.replace(/'/g, "'\\''")}'`).join('\n'));
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', outFile], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('concat failed');
    segs.forEach(([, s]) => fs.unlinkSync(s)); fs.unlinkSync(list);
  }
  console.log(`done: ${outFile}  (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
