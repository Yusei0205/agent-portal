import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { reviewFrames, checkPrograms, previewShots, renderVideo, rendererStatus } from '../server/video-render.ts';

// The real renderer: ModernGL on the machine's OpenGL driver, numpy audio, Pillow, FFmpeg. Runs where those are installed
// (pip install -r server/video-render/requirements.txt) and says why when it cannot.
const status = await rendererStatus(true);

// CI installs the renderer, so there a missing renderer fails instead of skipping.
const skipUnlessReady = !status.ok && !process.env.CI && 'renderer not set up: ' + (status.error || status.missing?.join(', '));

test('the renderer is set up where the video tests must run for real (CI)', { skip: !process.env.CI && 'only enforced in CI' }, () => {
  assert.equal(status.ok, true, JSON.stringify(status));
});

const shot = (extra: object = {}) => ({
  image: 0, caption: 'Hello', sky: '#0a1534', horizon: '#4354ac', camera: 'orbit' as const,
  objects: [
    { shape: 'earth' as const, color: '#2a6fd0', position: [-1, -1, -2] as [number, number, number], size: [3, 3, 3] as [number, number, number], spin: [0, 1, 0] as [number, number, number] },
    { shape: 'lathe' as const, surface: 'metal' as const, profile: [[0, -.5], [.35, -.5], [.49, .1], [.16, .4], [.16, .5]] as [number, number][], color: '#f19451', position: [2, 0, 0] as [number, number, number], size: [1.5, 2.5, 1.5] as [number, number, number] },
  ],
  ...extra,
});
const job = (music: boolean) => ({ plan: { music, shots: [shot({ environment: 'space' }), shot({ camera: 'push' })] }, portrait: false, seconds: 2, images: [] });

test('the GPU renderer previews every shot as a PNG', { skip: skipUnlessReady }, async () => {
  const frames = await previewShots(job(false));
  assert.equal(frames.length, 12);
  assert.deepEqual(frames.map(f => f.shot), [1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2]);
  assert.deepEqual(frames.slice(0, 6).map(f => f.at), [.04, .2, .4, .6, .8, .96]);
  for (const frame of frames) assert.equal(Buffer.from(frame.data, 'base64').subarray(1, 4).toString(), 'PNG');
});

test('the GPU renderer encodes an H.264 video with a synthesized AAC soundtrack', { skip: skipUnlessReady }, async () => {
  const progress: number[] = [];
  const mp4 = await renderVideo(job(true), undefined, p => progress.push(p), 180);
  assert.equal(mp4.toString('ascii', 4, 8), 'ftyp');
  assert.ok(mp4.includes('avc1') && mp4.includes('mp4a'), 'an H.264 video track and an AAC audio track');
  assert.ok(progress.length > 1 && progress.at(-1)! <= 1, 'progress is reported while rendering');
  const silent = await renderVideo(job(false), undefined, undefined, 180);
  assert.ok(!silent.includes('mp4a'), 'no audio track when music is off');
});

test('a moving organic subject renders a six-frame sheet and a soundtrack with only effects', {skip:skipUnlessReady},async()=>{
  const program='def scene(g,t):\n    return [g.part(g.body([[-.5,.01,.01,0],[-.12,.35,.2,0],[.15,.36,.3,0],[.5,.03,.02,0]]),position=[t,0,0])]';
  const input={...job(false),plan:{music:false,shots:[shot({camera:'crane',lighting:'cool',focus:0,objects:[],program,smoothMotion:true,
    materialLayers:[{mask:'cloud',axis:[1,4,1],speed:-1,color:'#d2a293',mix:.4}],
    cues:[{at:.1,duration:1.4,pitch:[550,860,710,950,460],gain:.19,echo:true}]})]}};
  const sheet=await reviewFrames(input);
  assert.equal(sheet.data.toString('hex',0,2),'ffd8');
  const clip=await renderVideo(input,undefined,undefined,180);
  assert.ok(clip.includes('mp4a'));
  const composed=await renderVideo(job(true),undefined,undefined,180,[clip,clip]);
  assert.ok(composed.includes('avc1')&&composed.includes('mp4a'));
});

test('local director renders articulated Python motion with a moving lens and procedural surfaces', {skip:skipUnlessReady},async()=>{
  const program=[
    'def scene(g,t):',
    '    whale=g.orca(position=[t-0.5,0,0],rotation=[0,-0.4,t*0.1],stroke=0.8,dorsal=0.9)',
    '    rock=g.part(g.sphere(),color="#a08846",texture="stone",grain=1.4,position=[1,-2,-1])',
    '    return [whale,rock]',
  ].join('\n');
  const input: Parameters<typeof reviewFrames>[0] = {...job(false),plan:{music:false,shots:[{
    ...shot(),water:[1,.8,1.2],environment:'underwater',camera:'track',objects:[],program,
    lens:{start:[-2,0,9],end:[2,1,8],aim:[0,0,0],aimEnd:[.5,.2,0],fov:36},
  }]}};
  assert.equal(await checkPrograms(input.plan.shots),null);
  const sheet=await reviewFrames(input);
  assert.deepEqual(sheet.issues,[]);
  assert.ok(sheet.data.length>5000);
  assert.match(await checkPrograms([{program:program.replace('stroke=0.8','stroke=8')}])??'',/stroke/);
});

test('a custom waving surface and a separate solid share one camera and visibility check', {skip:skipUnlessReady},async()=>{
  const program=[
    'def scene(g,t):',
    '    rows=[[[i/5-2,j/6-1,.24*math.sin(i*.35+t*5)] for i in range(21)] for j in range(13)]',
    '    return [g.part(g.sheet(rows),color="#1177ff",texture="silk"),g.part(g.sphere(seg=16),position=[t,0,1])]',
  ].join('\n');
  const input:Parameters<typeof reviewFrames>[0]={...job(false),plan:{music:false,shots:[
    {...shot(),objects:[],caption:"",program,camera:"orbit"},
  ]}};
  assert.equal(await checkPrograms(input.plan.shots),null);
  assert.deepEqual((await reviewFrames(input)).issues,[]);
  input.plan.shots[0].program='def scene(g,t):\n    return [g.part(g.box(),position=[20,0,0])]';
  assert.match((await reviewFrames(input)).issues.join(' '),/nearly invisible/);
  assert.match((await checkPrograms([{program:'def scene(g,t):\n    return [g.part(g.sheet([[0]]))]'}]))||'',/sheet needs/);
});

test('a single swimming orca renders with stereo calls and a moving camera', {skip:skipUnlessReady}, async()=>{
  const input: Parameters<typeof renderVideo>[0] = {...job(false), plan:{music:false,shots:[{
    ...shot(),caption:'',objects:[],environment:'underwater',camera:'track',lighting:'cool',focus:0,
    program:'def scene(g,t):\n    return [g.orca(position=[t,0,0],rotation=[0,-0.6+t*0.4,0],length=6)]',
    effect:'surf',cues:[{at:.05,duration:.6,pitch:[410,760,460],gain:.19,echo:true}],
    smoothMotion:true,water:[.85,.7,1.3],
  }]}};
  const sheet=await reviewFrames(input);
  assert.deepEqual(sheet.issues,[]);
  const video=await renderVideo(input,undefined,undefined,144);
  assert.ok(video.includes('avc1') && video.includes('mp4a'));
  assert.ok(Math.abs(duration(video)-2)<.1);
});

test('cancelling stops a running render', { skip: skipUnlessReady }, async () => {
  const stop = new AbortController();
  const run = renderVideo({ ...job(false), seconds: 30 }, stop.signal, undefined, 360);
  setTimeout(() => stop.abort(), 600);
  await assert.rejects(run, /Cancelled/);
});

const program = 'def scene(g, t):\n    body = g.cache("b", lambda: g.lathe([[0, -.5], [.3, -.3], [.4, 0], [.2, .4], [0, .5]], 32))\n    m = g.copy(body)\n    p = g.positions(m)\n    p[:, 0] += 0.1 * np.sin(p[:, 1] * 4 + t * 6.28)\n    return [g.part(m, color="#101418", surface="gloss", rotation=[0, 0, -1.57], size=[1.2, 4, 1.2]), g.part(g.sphere(), color="#f2f4f5", position=[0.4, -0.2, 0.3], size=[1, .4, .5])]\n';

test('a scene program is checked, previewed and rendered', { skip: skipUnlessReady }, async () => {
  const shots = [{ caption: '', sky: '#04202e', horizon: '#1d6f8c', camera: 'orbit' as const, image: 0, objects: [], program }];
  assert.equal(await checkPrograms(shots), null);
  const frames = await previewShots({ plan: { music: false, shots }, portrait: false, seconds: 6, images: [] });
  assert.equal(Buffer.from(frames[0].data, 'base64').subarray(1, 4).toString(), 'PNG');
  const mp4 = await renderVideo({ plan: { music: false, shots }, portrait: false, seconds: 1, images: [] }, undefined, undefined, 180);
  assert.equal(mp4.toString('ascii', 4, 8), 'ftyp');
});

test('a scene program that could do harm or does not run is refused with a reason', { skip: skipUnlessReady }, async () => {
  const check = (source: string) => checkPrograms([{ program: source }]);
  assert.match((await check('import os\ndef scene(g, t):\n    return []'))!, /Shot 1: 'Import' is not allowed/);
  assert.match((await check('def scene(g, t):\n    return [g.__class__]'))!, /'__class__' is not allowed/);
  assert.match((await check('def scene(g, t):\n    x = f"{t}"\n    return []'))!, /JoinedStr/);
  assert.match((await check('def scene(g, t):\n    np.zeros(10**9)\n    return []'))!, /too large/);
  assert.match((await check('def scene(g, t):\n    return [g.part(g.sphere(), color="blurple")]'))!, /hex strings such as '#101418', color names, or \(r, g, b\) tuples/);
  assert.equal(await check('def scene(g, t):\n    return [g.part(g.sphere(), color="red"), g.part(g.sphere(), color="#fff"), g.part(g.sphere(), color=(1.0, .5, 0))]'), null, 'common color spellings are accepted');
  assert.match((await check('def scene(g, t):\n    return [g.part(g.sphere(), color="#112233", size=[1/0, 1, 1])]'))!, /ZeroDivisionError/);
  assert.match((await check('def helper(g):\n    return []'))!, /Define `def scene\(g, t\):`/);
});

test('a program can sweep a continuous tube and build a raw triangle mesh, and bad input is refused', { skip: skipUnlessReady }, async () => {
  const check = (source: string) => checkPrograms([{ program: source }]);
  const ok = 'def scene(g, t):\n    tail = [[i*.1, .1*math.sin(t*6+i), 0] for i in range(12)]\n    return [g.part(g.tube(tail, .05)), g.part(g.mesh([[0,0,0],[1,0,0],[0,1,0]], [[0,1,2]]))]';
  assert.equal(await check(ok), null);
  assert.match((await check('def scene(g, t):\n    return [g.part(g.tube([[0,0,0]], .1))]'))!, /tube needs/);
  assert.match((await check('def scene(g, t):\n    return [g.part(g.mesh([[0,0,0],[1,0,0],[0,1,0]], [[0,1,5]]))]'))!, /out of range/);
});

test('a 2D canvas program draws pixel art and flat art, and bad programs are refused with a reason', { skip: skipUnlessReady }, async () => {
  const draw = 'def frame(c, t):\n    c.sky("#112244", "#336699")\n    c.sprite(["BB","BB"], {"B":"#ffffff"}, 10 + t * 50, 20, 4)\n    c.line([[0,0],[c.w,c.h]], "#ff0000", 3)';
  const base = { caption: '', sky: '#000000', horizon: '#000000', camera: 'still' as const, image: 0, objects: [] };
  assert.equal(await checkPrograms([{ canvas: draw, look: 'pixel' }, { canvas: draw, look: 'flat' }]), null);
  assert.match((await checkPrograms([{ canvas: 'import os\ndef frame(c, t):\n    pass' }]))!, /'Import' is not allowed/);
  assert.match((await checkPrograms([{ canvas: 'def scene(c, t):\n    pass' }]))!, /Define `def frame\(c, t\)/);
  assert.match((await checkPrograms([{ canvas: 'def frame(c, t):\n    c.rect(0, 0, 1, 1, (300, 0, 0))' }]))!, /hex strings such as/);
  assert.equal(await checkPrograms([{ canvas: 'def frame(c, t):\n    c.rect(0, 0, 1, 1, "red")\n    c.rect(0, 0, 1, 1, "#ff000080")' }]), null);
  const shots = [{ ...base, canvas: draw, look: 'pixel' }, { ...base, canvas: draw, look: 'flat' }];
  const frames = await previewShots({ ...job(false), plan: { music: false, shots } } as never);
  assert.equal(frames.length, 12);
  const png = (i: number) => Buffer.from(frames[i].data, 'base64');
  assert.ok(png(0).length > 100 && png(1).length > 100);
});

test('a free-form script renders to MP4, is checked first, leaves nothing behind and cannot import, read files or return a wrong frame', { skip: skipUnlessReady }, async () => {
  const ok = 'import numpy as np\ndef setup(w, h):\n    global y\n    y = np.mgrid[0:h, 0:w][0]\ndef frame(t, w, h):\n    a = np.zeros((h, w, 3), np.uint8)\n    a[..., 1] = (y * 255 // h).astype(np.uint8)\n    return a\ndef audio(seconds, rate):\n    return 0.1 * np.sin(np.arange(int(seconds * rate)) * 0.05)';
  const check = (script: string) => checkPrograms([{ script }]);
  assert.equal(await check(ok), null);
  assert.match((await check('import os\ndef frame(t, w, h):\n    pass'))!, /import os is not allowed/);
  assert.match((await check('import numpy as np\ndef frame(t, w, h):\n    return ().__class__'))!, /not allowed/);
  assert.match((await check('import numpy as np\ndef frame(t, w, h):\n    np.load("x.npy")\n    return np.zeros((h, w, 3), np.uint8)'))!, /may not read or write files/);
  assert.match((await check('import numpy as np\ndef frame(t, w, h):\n    return np.zeros((5, 5, 3), np.uint8)'))!, /must return an array of shape/);
  assert.match((await check('def other():\n    pass'))!, /Define `def frame/);
  // A script reached C functions (system included) through numpy; these spellings are refused.
  for (const probe of ['PID = np.ctypeslib.ctypes.CDLL(None).getpid()', 'from numpy import ctypeslib', 'import numpy.ctypeslib', 'x = ctypes'])
    assert.match((await check('import numpy as np\n' + probe + '\ndef frame(t, w, h):\n    return np.zeros((h, w, 3), np.uint8)'))!, /not allowed/, probe);
  // The bug a director model wrote: a 1.2 s sound added into a 1 s buffer. The check runs audio() and sends it back.
  const frameOk = 'import numpy as np\ndef frame(t, w, h):\n    return np.zeros((h, w, 3), np.uint8)\n';
  assert.match((await check(frameOk + 'def audio(seconds, rate):\n    out = np.zeros(rate)\n    out += np.zeros(int(rate * 1.2))\n    return out'))!, /operands could not be broadcast/);
  assert.match((await check(frameOk + 'def audio(seconds, rate):\n    return np.zeros((10, 3))'))!, /must return a 1-D array or shape \(n, 2\)/);
  const before = (await fs.readdir(os.tmpdir())).filter(n => n.startsWith('portal-video-')).length;
  const shots = [{ caption: '', sky: '#000000', horizon: '#000000', camera: 'still' as const, image: 0, objects: [], script: ok }];
  const mp4 = await renderVideo({ plan: { music: false, shots }, portrait: false, seconds: 1, images: [] } as never, undefined, undefined, 180);
  assert.equal(mp4.toString('ascii', 4, 8), 'ftyp');
  assert.equal((await fs.readdir(os.tmpdir())).filter(n => n.startsWith('portal-video-')).length, before, 'the script and its files are deleted');
  const quiet = frameOk + 'def audio(seconds, rate):\n    return np.zeros(rate // 2)';
  const padded = await renderVideo({ plan: { music: false, shots: [{ ...shots[0], script: quiet }] }, portrait: false, seconds: 2, images: [] } as never, undefined, undefined, 180);
  assert.ok(duration(padded) > 1.9, 'half a second of sound does not cut a 2 s video short');
  const mono = frameOk + 'def audio(seconds, rate):\n    return 0.1 * np.sin(np.arange(int(seconds * rate)) * 0.05).reshape(-1, 1)';
  const column = await renderVideo({ plan: { music: false, shots: [{ ...shots[0], script: mono }] }, portrait: false, seconds: 2, images: [] } as never, undefined, undefined, 180);
  assert.ok(duration(column) > 1.9, 'one-column sound plays at normal speed, for the whole video');
  const frames = await previewShots({ plan: { music: false, shots }, portrait: false, seconds: 2, images: [] } as never);
  assert.deepEqual(frames.map(f => f.at), [.04, .2, .4, .6, .8, .96], 'free-form previews six frames too');
});

// Security boundary. Ways it could fail: the canvas a Cinetic script draws on leads to Skia classes that open or write any file.
test('a Cinetic script cannot read or write files through the drawing library', { skip: skipUnlessReady }, async t => {
  if (!(await rendererStatus()).cinetic) return t.skip('Cinetic packages are not installed');
  const target = path.join(os.tmpdir(), `portal-skia-probe-${process.pid}.png`).replaceAll('\\', '/');
  const probe = (body: string) => checkPrograms([{ cinetic: true, script: [
    'def setup(w, h):', '    def art(canvas):', '        image = canvas.getSurface().makeImageSnapshot()', `        ${body}`,
    '    cinetic.draw(cinetic.plate("#000000"), art)', 'def frame(t, w, h):', '    return cinetic.plate("#000000")'].join('\n') }], undefined, 5);
  for (const body of [`image.save("${target}")`, `type(image).open("${target}")`, `type(image.encodeToData()).MakeFromFileName("${target}")`])
    assert.match((await probe(body))!, /may not read or write files/, body);
  assert.equal(existsSync(target), false);
});

function duration(mp4: Buffer) {
  const py = process.env.PORTAL_VIDEO_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const exe = spawnSync(py, ['-c', 'import shutil,imageio_ffmpeg;print(shutil.which("ffmpeg") or imageio_ffmpeg.get_ffmpeg_exe())'], { encoding: 'utf8' }).stdout.trim();
  const out = spawnSync(exe, ['-hide_banner', '-i', 'pipe:0'], { input: mp4, encoding: 'utf8' }).stderr;
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(out)!;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

test('narration is mixed over the music and lengthens a shot that needs it', { skip: skipUnlessReady }, async () => {
  process.env.PORTAL_VIDEO_FAKE_VOICE = '1'; // a tone as long as the words would take: no Piper model, no network
  try {
    const long = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty';
    const plan = (narration: string) => ({ plan: { music: true, shots: [{ ...shot(), objects: [], narration }] }, portrait: false, seconds: 2, voice: 'en_US-lessac-medium' as const, images: [] });
    const short = duration(await renderVideo(plan(''), undefined, undefined, 180));
    const spoken = duration(await renderVideo(plan(long), undefined, undefined, 180));
    assert.ok(Math.abs(short - 2) < 0.2, 'no narration: the chosen duration (' + short + ')');
    assert.ok(spoken > 8 && spoken < 10, 'twenty words need about 8.6 s (' + spoken + ')');
  } finally { delete process.env.PORTAL_VIDEO_FAKE_VOICE; }
});
