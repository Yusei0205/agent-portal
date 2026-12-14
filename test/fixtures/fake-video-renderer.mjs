// Stands in for server/video-render/render.py in tests that must not need a GPU, Python packages or FFmpeg.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const [, , command, jobFile] = process.argv;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==', 'base64');
if (command === 'check') {
  if (process.env.FAKE_RENDERER_MODE === 'missing') console.log(JSON.stringify({ ok: false, missing: ['moderngl'], error: 'moderngl: not installed' }));
  else console.log(JSON.stringify({ ok: true, gpu: 'Fake GPU' }));
} else if (command === 'validate') {
  const job = JSON.parse(readFileSync(jobFile, 'utf8'));
  const bad = job.shots.findIndex(x => (x.program || x.script) && (x.program || x.script).includes('BAD'));
  console.log(JSON.stringify(bad < 0 ? { ok: true } : { ok: false, error: `Shot ${bad + 1}: 'Import' is not allowed.` }));
} else {
  const job = JSON.parse(readFileSync(jobFile, 'utf8'));
  if (process.env.FAKE_RENDERER_MODE === 'fail') { console.error('Traceback...\nRuntimeError: shader failed'); process.exit(1); }
  if(command==='review'){
    writeFileSync(path.join(path.dirname(job.out),'review.jpg'),Buffer.from('contact sheet'));
    console.log(JSON.stringify({issues:[]}));
  } else if (command === 'preview') {
    mkdirSync(job.outDir, { recursive: true });
    const files = job.shots.map((_, i) => { const f = path.join(job.outDir, `shot-${i + 1}.png`); writeFileSync(f, png); return f; });
    console.log(JSON.stringify({ files }));
  } else {
    // Echo what the renderer was given so tests can check the job it received.
    console.log(JSON.stringify({ progress: 0.5 }));
    writeFileSync(job.out, Buffer.concat([Buffer.from('\0\0\0\x18ftypisom'), Buffer.from(JSON.stringify({ shots: job.shots.length, seconds: job.seconds, portrait: job.portrait, music: job.music, images: job.images.length, voice: job.voice, narrations: job.shots.map(x => x.narration || '') }))]));
    console.log(JSON.stringify({ progress: 1, out: job.out }));
  }
}
