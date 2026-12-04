#!/usr/bin/env node
/*
 * Render the Atlas launch video: steps the deterministic timeline in index.html frame by frame,
 * screenshots each frame with Playwright/Chromium and pipes it into ffmpeg (H.264, yuv420p, faststart).
 *
 *   node render.cjs                                  16:9, 1920x1080, 60 fps -> out/atlas-beta-launch-16x9-60fps.mp4
 *   node render.cjs --format 9x16                    vertical 1080x1920 for YouTube Shorts -> out/atlas-beta-shorts-9x16-60fps.mp4
 *   node render.cjs --audio out/launch-audio.wav     also mux the sound (build it first: python3 audio/build_audio.py)
 *   node render.cjs --stills 1.5,6,11                PNG stills at those seconds -> out/stills/<format>/
 *   node render.cjs --from 8 --to 17                 render just a range (preview)
 *   node render.cjs --workers 4 --fps 30             parallel segments (joined at the end), other frame rate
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

const format = opt('--format', '16x9');
if (!['16x9', '9x16'].includes(format)) { console.error('--format must be 16x9 or 9x16'); process.exit(1); }
const vertical = format === '9x16';
const W = vertical ? 1080 : 1920, H = vertical ? 1920 : 1080;
const FPS = Number(opt('--fps', 60));
fs.mkdirSync(path.join(outDir, 'stills', format), { recursive: true });
const url = pathToFileURL(path.join(here, 'index.html')).href + (vertical ? '?v=1' : '');
const defaultName = vertical ? `atlas-beta-shorts-9x16-${FPS}fps.mp4` : `atlas-beta-launch-16x9-${FPS}fps.mp4`;

async function openPage(browser) {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => { console.error('page error:', e.message); process.exitCode = 1; });
  await page.goto(url);
  await page.evaluate(() => window.READY);
  return page;
}

function ffmpegProc(outFile, fps, crf, preset) {
  const p = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
    '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', String(fps), '-g', String(fps * 2),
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
    if ((f - from) % 120 === 0) console.log(`[${tag}] frame ${f - from}/${to - from}  (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  }
  p.stdin.end();
  await done;
}

(async () => {
  const browser = await chromium.launch({ args: ['--disable-gpu', '--force-color-profile=srgb'] });
  const probe = await openPage(browser);
  const dur = await probe.evaluate(() => window.DURATION);

  const stills = opt('--stills');
  if (stills) {
    for (const s of stills.split(',')) {
      await probe.evaluate((t) => window.renderAt(t), Number(s));
      const file = path.join(outDir, 'stills', format, `t-${String(s).replace('.', '_')}.png`);
      await probe.screenshot({ path: file, type: 'png' });
      console.log('wrote', file);
    }
    await browser.close();
    return;
  }

  const fromSec = Number(opt('--from', 0));
  const from = Math.round(fromSec * FPS);
  const to = Math.min(Math.round(Number(opt('--to', dur)) * FPS), Math.round(dur * FPS));
  const crf = opt('--crf', '17'); const preset = opt('--preset', 'slow');
  const workers = Math.max(1, Math.min(Number(opt('--workers', 1)), os.cpus().length));
  const audio = opt('--audio');
  const finalFile = path.resolve(opt('--out', path.join(outDir, defaultName)));
  const silentFile = audio ? finalFile.replace(/\.mp4$/, '') + '.silent.mp4' : finalFile;
  const t0 = Date.now();

  if (workers === 1) {
    await renderFrames(probe, from, to, FPS, silentFile, crf, preset, 'w0');
  } else {
    const pages = [probe]; for (let i = 1; i < workers; i++) pages.push(await openPage(browser));
    const per = Math.ceil((to - from) / workers); const segs = [];
    await Promise.all(pages.map((pg, i) => {
      const a = from + i * per, b = Math.min(to, a + per); if (a >= b) return Promise.resolve();
      const seg = path.join(outDir, `seg-${format}-${i}.mp4`); segs.push([i, seg]);
      return renderFrames(pg, a, b, FPS, seg, crf, preset, 'w' + i);
    }));
    segs.sort((x, y) => x[0] - y[0]);
    const list = path.join(outDir, `segs-${format}.txt`);
    fs.writeFileSync(list, segs.map(([, s]) => `file '${s.replace(/'/g, "'\\''")}'`).join('\n'));
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', silentFile], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('concat failed');
    segs.forEach(([, s]) => fs.unlinkSync(s)); fs.unlinkSync(list);
  }

  if (audio) {
    // video is copied untouched; the sound is encoded as AAC 256k stereo, trimmed to the rendered range
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', silentFile, '-ss', String(fromSec), '-i', path.resolve(audio),
      '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-shortest', '-movflags', '+faststart', finalFile], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('mux failed');
    fs.unlinkSync(silentFile);
  }
  console.log(`done: ${finalFile}  (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
