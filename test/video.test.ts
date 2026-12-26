import { setCallTextModelOverride } from '../server/testing/model-provider.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs, readdirSync, writeFileSync, utimesSync, existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The routes run the renderer through a stand-in, so this file needs no GPU, Python packages or FFmpeg.
process.env.PORTAL_VIDEO_PYTHON = process.execPath;
process.env.PORTAL_VIDEO_RENDERER = fileURLToPath(new URL('./fixtures/fake-video-renderer.mjs', import.meta.url));
const { renderSessionVideo } = await import('../server/video-motion.ts');
const { snapshotWorkDir } = await import('../server/output-files.ts');
const { createTestServer, fetchJson, cleanup } = await import('./fixtures.ts');

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
const shot={image:0,caption:'Fly',sky:'#003344',horizon:'#FFFFFF',camera:'push',objects:[{shape:'box',color:'#ff8800',position:[0,0,0],size:[1,1,1]}]};

async function signedIn() {
  const { baseUrl } = await createTestServer();
  const {cookie} = await fetchJson(baseUrl,'/api/auth/setup',{method:'POST',body:{
    email:'video@example.com',password:'password1234',name:'Admin',provider:'demo',
  }});
  const r = await fetchJson(baseUrl,'/api/projects',{method:'POST',cookie,body:{name:'Video'}});
  // Free-form is off on a new portal; the admin allows it in Settings › Tools, as the free-form tests here need.
  await fetchJson(baseUrl,'/api/settings/packs/video/freeform',{method:'PUT',cookie,body:{enabled:true}});
  return { baseUrl, cookie, url:'/api/projects/' + (r.body as {project:{id:string}}).project.id + '/video' };
}

test('free-form scripts run only after an admin allows them in the portal, and only for admins: on every route that could run one',async()=>{
  const {baseUrl,cookie,url}=await signedIn();
  const { getDb } = await import('../server/db.ts');
  const script={...shot,objects:[],script:'import numpy as np\ndef frame(t, w, h):\n    return np.zeros((h, w, 3), np.uint8)'};
  const calls=()=>[
    fetchJson(baseUrl,url+'/plan',{method:'POST',cookie,body:{prompt:'A cat',notes:'',images:[],seconds:10,portrait:false,freeform:true}}),
    fetchJson(baseUrl,url+'/direct',{method:'POST',cookie,body:{prompt:'A cat',images:[],references:[],seconds:10,portrait:false,shareImages:false,freeform:true}}),
    fetchJson(baseUrl,url+'/render',{method:'POST',cookie,body:{plan:{music:false,shots:[script]},portrait:false,seconds:6}}),
    fetchJson(baseUrl,url+'/preview',{method:'POST',cookie,body:{plan:{music:false,shots:[script]},portrait:false,seconds:6}}),
  ];
  const toggle=(enabled:unknown)=>fetchJson(baseUrl,'/api/settings/packs/video/freeform',{method:'PUT',cookie,body:{enabled}});
  const video=async()=>((await fetchJson(baseUrl,'/api/settings/packs',{cookie})).body as {packs:{id:string;freeform?:boolean}[]}).packs.find(p=>p.id==='video')!;
  try {
    assert.equal((await toggle(false)).status,200);
    assert.equal((await video()).freeform,false,'the Tools page shows the switch off');
    for(const r of await Promise.all(calls())){assert.equal(r.status,403,JSON.stringify(r.body));assert.match((r.body as {error:string}).error,/Settings › Tools › Video renderer/);}
    assert.equal(((await fetchJson(baseUrl,url,{cookie})).body as {freeformAllowed:boolean}).freeformAllowed,false);
    assert.equal((await toggle('yes')).status,400,'only true or false');
    assert.equal((await toggle(true)).status,200);
    assert.equal((await video()).freeform,true);
    getDb().prepare('UPDATE users SET is_admin = 0').run();
    for(const r of await Promise.all(calls())) assert.equal(r.status,403,'a project owner who is not an admin cannot run scripts');
    assert.equal((await toggle(false)).status,403,'nor switch it');
    getDb().prepare('UPDATE users SET is_admin = 1').run();
    assert.equal(((await fetchJson(baseUrl,url,{cookie})).body as {freeformAllowed:boolean}).freeformAllowed,true);
    assert.equal((await fetchJson(baseUrl,url+'/preview',{method:'POST',cookie,body:{plan:{music:false,shots:[script]},portrait:false,seconds:6}})).status,200,'an admin, once allowed, can');
  } finally {await cleanup();}
});

// Security boundary. Ways it could fail: with the switch off, a brief that steers the model into answering the ordinary AI director
// with a "script" or "cinetic" shot gets Python checked (run) on the server, or handed back for preview and render.
test('the ordinary AI director never takes a Python script from the model: the admin switch cannot be bypassed by a prompt',async()=>{
  const {baseUrl,cookie,url}=await signedIn();
  try {
    await fetchJson(baseUrl,'/api/settings/packs/video/freeform',{method:'PUT',cookie,body:{enabled:false}});
    await fetchJson(baseUrl,url+'?refresh=1',{cookie});
    const smuggled={...shot,script:'def frame(t, w, h):\n    pass',cinetic:true};
    setCallTextModelOverride(async()=>JSON.stringify({music:false,shots:[smuggled]}));
    const r=await fetchJson(baseUrl,url+'/plan',{method:'POST',cookie,body:{prompt:'A cat',notes:'',images:[],seconds:10,portrait:false}});
    assert.equal(r.status,200,JSON.stringify(r.body));
    const got=(r.body as {shots:{script?:string;cinetic?:boolean}[]}).shots[0];
    assert.deepEqual([got.script,got.cinetic],[undefined,undefined]);
  } finally { setCallTextModelOverride(null); await cleanup(); }
});

test('duration runs from 5 seconds to 5 minutes, revisions are not capped, and long renders get a longer time limit',async()=>{
  const { productionInput } = await import('../server/video-production.ts');
  const { renderInput } = await import('../server/video-director.ts');
  const { renderTimeoutMs } = await import('../server/video-render.ts');
  const brief=(seconds:number,extra:object={})=>productionInput.safeParse({prompt:'A flight',images:[],references:[],seconds,portrait:false,shareImages:false,...extra});
  const render=(seconds:number)=>renderInput.safeParse({plan:{music:false,shots:[shot]},portrait:false,seconds});
  for(const s of [5,300]) assert.ok(brief(s).success && render(s).success,s+' seconds is accepted');
  for(const s of [4,301,10.5]) assert.ok(!brief(s).success && !render(s).success,s+' seconds is refused');
  assert.ok(!brief(10,{revisions:2}).success,'there is no revision count to set');
  const colors=renderInput.safeParse({plan:{music:false,shots:[{...shot,sky:'#fff',horizon:'#11223344'}]},portrait:false,seconds:5});
  assert.ok(colors.success,'short and alpha hex colors are accepted');
  assert.deepEqual([colors.data!.plan.shots[0].sky,colors.data!.plan.shots[0].horizon],['#ffffff','#112233']);
  assert.ok(!renderInput.safeParse({plan:{music:false,shots:[{...shot,sky:'#ggg'}]},portrait:false,seconds:5}).success);
  assert.equal(renderTimeoutMs(10),20*60_000,'short videos keep 20 minutes');
  assert.equal(renderTimeoutMs(300),200*60_000,'5 minutes of video get 200 minutes');
});

test('director checks the rendered sheet, revises the shot and preserves image consent',async()=>{
  const {baseUrl,cookie,url}=await signedIn();
  try {
    const input={prompt:'A flight',images:['ref.png'],references:[{mime_type:'image/png',data:png}],seconds:6,portrait:false,shareImages:true};
    let reviews=0;
    const seen:string[][]=[];
    setCallTextModelOverride(async(system,message,options)=>{
      seen.push((options.images||[]).map(i=>i.filename));
      if(system.includes('actual rendered storyboard')){
        reviews++;
        return JSON.stringify({approved:reviews>1,issues:reviews===1?['Shot 1 subject clipped']:[]});
      }
      return JSON.stringify({music:false,shots:[{...shot,caption:message.includes('subject clipped')?'Reframed':'Fly'}]});
    });
    const direct=()=>fetchJson(baseUrl,url+'/direct',{method:'POST',cookie,body:input});
    const r=await direct();
    assert.equal(r.status,200,JSON.stringify(r.body));
    assert.equal((r.body as any).plan.shots[0].caption,'Reframed');
    assert.deepEqual((r.body as any).review,{reviewed:true,revisions:1,issues:[]});
    assert.deepEqual(seen,[['ref.png'],['ref.png','rendered-shots.jpg'],['ref.png','rendered-shots.jpg'],['ref.png','rendered-shots.jpg']]);
    input.shareImages=false;
    const local=await direct();
    assert.equal((local.body as any).review.reviewed,false);
    assert.deepEqual(seen.slice(4),[[]]);
    // A Claude plan runs through Claude Code with text only: no images, local frame checks.
    const { getDb } = await import('../server/db.ts');
    const { encrypt } = await import('../server/secrets.ts');
    const { config } = await import('../server/config.ts');
    const owner=(getDb().prepare('SELECT id FROM users').get() as {id:string}).id, ts=new Date().toISOString();
    getDb().prepare(`INSERT INTO engine_credentials (id, user_id, engine, name, mode, secret_enc, extra_config, is_default, last4, created_at, updated_at, updated_by)
      VALUES ('plan', ?, 'claude-code', 'Plan', 'subscription_token', ?, '{}', 1, 'fake', ?, ?, ?)`).run(owner, encrypt('oauth-fake', config.secretKey), ts, ts, owner);
    input.shareImages=true;
    const plan=await fetchJson(baseUrl,url+'/direct',{method:'POST',cookie,body:{...input,credentialId:'plan'}});
    assert.equal(plan.status,200,JSON.stringify(plan.body));
    assert.equal((plan.body as any).review.reviewed,false);
    assert.deepEqual(seen.slice(5),[[]]);
    const job={plan:{music:true,shots:[{...shot,footage:'A plane in the sky'}]},seconds:6,portrait:false};
    assert.equal((await fetchJson(baseUrl,url+'/footage',{method:'POST',cookie,body:job})).status,403);
    assert.equal((await fetchJson(baseUrl,url+'/footage',{method:'POST',cookie,body:{...job,confirmClips:2}})).status,403);
    assert.equal((await fetchJson(baseUrl,url+'/render',{method:'POST',cookie,body:{...job,resolution:5000}})).status,400);
  } finally { setCallTextModelOverride(null);await cleanup(); }
});

test('the director revises until the review approves, and stops at the Director time limit so the person can continue',async()=>{
  const {baseUrl,cookie,url}=await signedIn();
  const realNow=Date.now;
  try {
    const input={prompt:'A flight',images:['ref.png'],references:[{mime_type:'image/png',data:png}],seconds:6,portrait:false,shareImages:true,timeoutMinutes:1};
    let reviews=0, approveAt=13;
    setCallTextModelOverride(async(system)=>{
      if(system.includes('actual rendered storyboard')){
        reviews++;
        return JSON.stringify({approved:reviews>=approveAt,issues:reviews>=approveAt?[]:['Shot 1 subject clipped']});
      }
      return JSON.stringify({music:false,shots:[shot]});
    });
    const direct=()=>fetchJson(baseUrl,url+'/direct',{method:'POST',cookie,body:input});
    const many=await direct();
    assert.equal(many.status,200,JSON.stringify(many.body));
    assert.deepEqual((many.body as any).review,{reviewed:true,revisions:12,issues:[]},'more than the old cap of 10 revisions');
    reviews=0; approveAt=Infinity;
    // Each review moves the clock 25 s: the 1-minute limit is passed after the third check.
    setCallTextModelOverride(async(system)=>{
      if(system.includes('actual rendered storyboard')){ reviews++; const t=realNow()+reviews*25_000; Date.now=()=>t; return JSON.stringify({approved:false,issues:['Shot 1 subject clipped']}); }
      return JSON.stringify({music:false,shots:[shot]});
    });
    const capped=await direct();
    assert.equal(capped.status,200,JSON.stringify(capped.body));
    assert.deepEqual((capped.body as any).review,{reviewed:true,revisions:2,issues:['Shot 1 subject clipped'],timedOut:true},'the person is offered Continue revising');
  } finally { Date.now=realNow; setCallTextModelOverride(null);await cleanup(); }
});

test('a refresh does not stop the director: the job runs on, /progress hands back its result, and only Cancel stops it',async()=>{
  const {baseUrl,cookie,url}=await signedIn();
  try {
    let stopped=false, release:(v:string)=>void=()=>{};
    // A director call that ends when released or cancelled, like a long Kiro run.
    setCallTextModelOverride((_s,_u,options)=>new Promise((resolve,reject)=>{
      release=resolve;
      options.signal!.addEventListener('abort',()=>{stopped=true;reject(options.signal!.reason);});
    }));
    const input={prompt:'A flight',images:[],references:[],seconds:6,portrait:false,shareImages:false};
    const start=()=>{
      const page=new AbortController();
      const done=fetch(baseUrl+url+'/direct',{method:'POST',headers:{cookie:cookie!,'content-type':'application/json','x-requested-with':'agent-portal'},body:JSON.stringify(input),signal:page.signal}).catch(()=>null);
      return {page,done};
    };
    const director=async()=>((await fetchJson(baseUrl,url+'/progress',{cookie})).body as {director:any}).director;
    const waitFor=async(ok:()=>Promise<boolean>|boolean)=>{for(let i=0;i<100&&!(await ok());i++) await new Promise(r=>setTimeout(r,20));};

    // Refresh: the page drops its request, the job keeps going and its result is kept.
    let run=start();
    await waitFor(async()=>(await director())?.busy===true);
    run.page.abort(); await run.done;
    await new Promise(r=>setTimeout(r,100));
    assert.equal(stopped,false,'closing the page does not cancel');
    assert.deepEqual({...(await director()),plan:undefined,review:undefined},{busy:true,prompt:'A flight',seconds:6,portrait:false,plan:undefined,review:undefined,error:null});
    // Any revision after this answers at once.
    setCallTextModelOverride(async()=>JSON.stringify({music:false,shots:[shot]}));
    release(JSON.stringify({music:false,shots:[shot]}));
    await waitFor(async()=>(await director())?.busy===false);
    const finished=await director();
    assert.equal(finished.plan.shots[0].caption,'Fly','the refreshed page can pick up the plan');
    assert.equal(finished.review.reviewed,false);

    // Cancel: stops the job at once and frees the account.
    setCallTextModelOverride((_s,_u,options)=>new Promise((_,reject)=>options.signal!.addEventListener('abort',()=>{stopped=true;reject(options.signal!.reason);})));
    run=start();
    await waitFor(async()=>(await director())?.busy===true);
    const cancel=await fetchJson(baseUrl,url+'/direct/cancel',{method:'POST',cookie,body:{}});
    assert.deepEqual(cancel.body,{ok:true,cancelled:true});
    await waitFor(()=>stopped);
    assert.ok(stopped,'the director call received the cancel');
    await run.done;
    await waitFor(async()=>(await director())?.busy===false);
    assert.equal((await director()).error,'Cancelled.');
    setCallTextModelOverride(async()=>JSON.stringify({music:false,shots:[shot]}));
    const again=await fetchJson(baseUrl,url+'/direct',{method:'POST',cookie,body:input});
    assert.equal(again.status,200,JSON.stringify(again.body));
  } finally {setCallTextModelOverride(null);await cleanup();}
});

test('refinements carry forward editable scene, water, material and audio settings',async()=>{
  const {baseUrl,cookie,url}=await signedIn();
  try {
    const cue={at:.1,duration:1.5,pitch:[400,710,540],gain:.2,echo:true};
    const scene={...shot,water:[1,.8,1],smoothMotion:true,cues:[cue],
      materialLayers:[{mask:'bands',axis:[0,4,1],mix:.3,color:'#aabbcc',speed:-1}]};
    const plan={music:false,shots:[scene]};
    const body={prompt:'Swim',images:[],references:[],seconds:18,portrait:false,shareImages:false,
      refine:{plan,request:'Softer light'}};
    let request='';
    setCallTextModelOverride(async(system,message)=>{
      if(system.includes('actual rendered storyboard'))return JSON.stringify({approved:true,issues:[]});
      request=message;
      return JSON.stringify(plan);
    });
    const send=()=>fetchJson(baseUrl,url+'/direct',{method:'POST',cookie,body});
    const result=await send();
    assert.equal(result.status,200);
    assert.match(request,/Softer light/);
    assert.deepEqual(JSON.parse(JSON.parse(request).revision).plan.shots[0].cues,[cue]);
    assert.deepEqual((result.body as any).plan.shots[0].materialLayers,scene.materialLayers);
    cue.pitch=[80000,1];
    assert.equal((await send()).status,400);
  } finally {setCallTextModelOverride(null);await cleanup();}
});

test('the director plans shots with the chosen provider, model and effort and rejects bad scenes', async () => {
  const { baseUrl, cookie, url } = await signedIn();
  try {
    assert.equal((await fetchJson(baseUrl,url)).status,401);
    const brief={prompt:'A flight',notes:'blue sky',images:['plane.png'],seconds:10,portrait:false};
    const plan=(extra:object={})=>fetchJson(baseUrl,url+'/plan',{method:'POST',cookie,body:{...brief,...extra}});
    const seen:Record<string,unknown>[]=[];
    setCallTextModelOverride(async (_,user,opts)=>{
      assert.deepEqual(JSON.parse(user),brief);
      seen.push({credentialId:opts.credentialId,model:opts.model,effort:opts.effort});
      return JSON.stringify({music:true,shots:[{...shot,image:1}]});
    });
    assert.equal((await plan()).status,200);
    assert.equal((await plan({credentialId:'codex-account',model:'gpt-5.5',effort:'xhigh'})).status,200);
    assert.deepEqual(seen,[
      {credentialId:null,model:null,effort:null},
      {credentialId:'codex-account',model:'gpt-5.5',effort:'xhigh'},
    ]);
    assert.equal((await plan({effort:'extreme'})).status,400);
    assert.equal((await plan({model:''})).status,400);
    const bottle={shape:'lathe',surface:'metal',profile:[[0,-.5],[.4,-.5],[.2,.5]],color:'#f9bb41',size:[1,2,1],position:[0,0,0]};
    setCallTextModelOverride(async ()=>JSON.stringify({music:false,shots:[{...shot,caption:'',objects:[bottle]}]}));
    assert.equal((await plan()).status,200);
    // Pixel-art and 2D briefs must be drawn on a canvas: a 3D answer is sent back once, then the look is set on every shot.
    const canvas='def frame(c, t):\n    c.sky("#112244", "#336699")\n    c.sprite(["BB","BB"], {"B":"#ffffff"}, 10 + t * 50, 20, 4)';
    for(const [prompt,look] of [['pixel art of a blue whale','pixel'],['an anime girl on a hill','flat']] as const){
      let calls=0;
      setCallTextModelOverride(async ()=>{calls++;return JSON.stringify({music:false,shots:[calls===1?{...shot,caption:'',objects:[bottle]}:{...shot,caption:'',objects:[],canvas}]});});
      const drawn=await fetchJson(baseUrl,url+'/plan',{method:'POST',cookie,body:{...brief,prompt}});
      assert.equal(drawn.status,200);
      assert.equal(calls,2,'the 3D answer was refused once');
      const got=(drawn.body as {shots:{look:string;pixel?:number;canvas:string}[]}).shots[0];
      assert.deepEqual([got.look,got.pixel,got.canvas],[look,look==='pixel'?6:undefined,canvas]);
    }
    setCallTextModelOverride(async ()=>JSON.stringify({music:false,shots:[{...shot,caption:'',objects:[bottle]}]}));
    assert.equal((await fetchJson(baseUrl,url+'/plan',{method:'POST',cookie,body:{...brief,prompt:'pixel art of a whale'}})).status,502,'a 3D answer to a pixel brief is refused for good');
    const plain=await plan();
    assert.equal((plain.body as {shots:{look?:string}[]}).shots[0].look,undefined);
    bottle.profile=[];
    assert.equal((await plan()).status,502);
    setCallTextModelOverride(async ()=>JSON.stringify({music:true,shots:[{...shot,image:2}]}));
    assert.equal((await plan()).status,502);
    setCallTextModelOverride(async ()=>'<script>bad()</script>');
    assert.equal((await plan()).status,502);
    setCallTextModelOverride(async ()=>{ throw new Error('kiro-cli is not installed'); });
    const failed=await plan();
    assert.match((failed.body as {error:string}).error,/kiro-cli is not installed/,'the real reason is shown');
    const {log}=(await fetchJson(baseUrl,url+'/progress',{cookie})).body as {log:{text:string}[]};
    assert.ok(log.some(l=>/Sending the brief .*effort: default/.test(l.text)) && log.some(l=>/Failed: kiro-cli is not installed/.test(l.text)),'the log says what was tried and why it failed');
  } finally { setCallTextModelOverride(null); await cleanup(); }
});

test('the director writes a scene program, retries when it does not run, and writes narration only when a voice is chosen', async () => {
  const { baseUrl, cookie, url } = await signedIn();
  try {
    const program = 'def scene(g, t):\n    return [g.part(g.sphere(), color="#112233", position=[t, 0, 0])]\n';
    const brief = { prompt: 'An orca ad', notes: '', images: [], seconds: 6, portrait: false };
    const asked: { system: string; user: string }[] = [];
    let answers: object[] = [
      { music: true, shots: [{ ...shot, camera: 'unknown' }] },
      { music: true, shots: [{ ...shot, objects: [], program: 'import os BAD', narration: 'Meet the orca.' }] },
      { music: true, shots: [{ ...shot, objects: [], program, narration: 'Meet the orca.' }] },
    ];
    setCallTextModelOverride(async (system, user) => { asked.push({ system, user }); return JSON.stringify(answers.shift()); });
    const planned = await fetchJson(baseUrl, url + '/plan', { method: 'POST', cookie, body: { ...brief, voice: 'en_GB-alan-medium' } });
    assert.equal(planned.status, 200, JSON.stringify(planned.body));
    assert.equal(asked.length, 3, 'both the shot list and program are corrected');
    assert.match(JSON.parse(asked[1].user).problem, /shots.0.camera/);
    assert.match(asked[0].system, /Alan · British English/);
    assert.match(JSON.parse(asked[2].user).problem, /Shot 1: 'Import' is not allowed/);
    assert.equal((planned.body as any).shots[0].program, program);
    assert.equal((planned.body as any).shots[0].narration, 'Meet the orca.');
    const log = ((await fetchJson(baseUrl, url + '/progress', { cookie })).body as { log: { text: string }[] }).log;
    assert.ok(log.some(l => /scene program has a problem/.test(l.text)) && log.some(l => /1 custom scene program/.test(l.text) && /voice-over/.test(l.text)));

    answers = [{ music: true, shots: [{ ...shot, objects: [], program, narration: 'Spoken anyway' }] }];
    const silent = await fetchJson(baseUrl, url + '/plan', { method: 'POST', cookie, body: brief });
    assert.equal((silent.body as any).shots[0].narration, '', 'no voice, no narration');
    assert.match(asked.at(-1)!.system, /No voice-over/);

    answers = Array.from({ length: 3 }, () => ({ music: true, shots: [{ ...shot, objects: [], program: 'BAD' }] }));
    const broken = await fetchJson(baseUrl, url + '/plan', { method: 'POST', cookie, body: brief });
    assert.equal(broken.status, 502);
    assert.match((broken.body as { error: string }).error, /could not write a working scene program/);
    assert.equal((await fetchJson(baseUrl, url + '/plan', { method: 'POST', cookie, body: { ...brief, voice: '../../etc/passwd' } })).status, 400);
  } finally { setCallTextModelOverride(null); await cleanup(); }
});

test('the renderer receives the voice and the narration, and the page lists the voices', async () => {
  const { baseUrl, cookie, url } = await signedIn();
  try {
    const voices = ((await fetchJson(baseUrl, url, { cookie })).body as { voices: { id: string; ready: boolean }[] }).voices;
    assert.ok(voices.some(v => v.id === 'en_US-lessac-medium'));
    const body = { plan: { music: false, shots: [{ ...shot, narration: 'Hello there' }] }, portrait: false, seconds: 6, voice: 'en_US-lessac-medium', images: [] };
    const render = await fetchJson(baseUrl, url + '/render', { method: 'POST', cookie, body });
    assert.equal(render.status, 200, JSON.stringify(render.body));
    const echoed = JSON.parse(Buffer.from((render.body as { data: string }).data, 'base64').subarray(12).toString());
    assert.deepEqual([echoed.voice, echoed.narrations], ['en_US-lessac-medium', ['Hello there']]);
    const log = ((await fetchJson(baseUrl, url + '/progress', { cookie })).body as { log: { text: string }[] }).log;
    assert.ok(log.some(l => /Voice-over with en_US-lessac-medium/.test(l.text)));
    assert.equal((await fetchJson(baseUrl, url + '/render', { method: 'POST', cookie, body: { ...body, voice: 'nope' } })).status, 400);
  } finally { await cleanup(); }
});

test('preview and render run the renderer and report when it is not set up', async () => {
  const { baseUrl, cookie, url } = await signedIn();
  try {
    const status=await fetchJson(baseUrl,url,{cookie});
    assert.equal((status.body as {ok:boolean}).ok,true);
    const body={plan:{music:true,shots:[shot,{...shot,image:1}]},portrait:true,seconds:6,images:[{mime_type:'image/png',data:png+'AAAAAAAA'}]};
    const bad=await fetchJson(baseUrl,url+'/render',{method:'POST',cookie,body:{...body,images:[]}});
    assert.equal(bad.status,400, 'a shot may only use an image that was sent');
    assert.equal((await fetchJson(baseUrl,url+'/render',{method:'POST',cookie,body:{...body,images:[{mime_type:'image/png',data:'bogus'}]}})).status,400);

    const preview=await fetchJson(baseUrl,url+'/preview',{method:'POST',cookie,body:{...body,images:[{mime_type:'image/png',data:body.images[0].data}]}});
    assert.equal(preview.status,200);
    assert.equal((preview.body as {frames:unknown[]}).frames.length,2);

    const render=await fetchJson(baseUrl,url+'/render',{method:'POST',cookie,body});
    assert.equal(render.status,200,JSON.stringify(render.body));
    const mp4=Buffer.from((render.body as {data:string}).data,'base64');
    assert.equal(mp4.toString('ascii',4,8),'ftyp');
    const done=(await fetchJson(baseUrl,url+'/progress',{cookie})).body as {busy:boolean;log:{text:string}[]};
    assert.equal(done.busy,false);
    assert.ok(done.log.some(l=>/Encoded MP4/.test(l.text)));
    assert.deepEqual(JSON.parse(mp4.subarray(12).toString()),{shots:2,seconds:6,portrait:true,music:true,images:1,voice:null,narrations:['','']});

    process.env.FAKE_RENDERER_MODE='fail';
    const failed=await fetchJson(baseUrl,url+'/render',{method:'POST',cookie,body});
    assert.equal(failed.status,502);
    assert.match((failed.body as {error:string}).error,/shader failed/);

    process.env.FAKE_RENDERER_MODE='missing';
    const missing=await fetchJson(baseUrl,url+'?refresh=1',{cookie});
    assert.deepEqual([(missing.body as {ok:boolean}).ok,(missing.body as {missing:string[]}).missing],[false,['moderngl']]);
    const blocked=await fetchJson(baseUrl,url+'/render',{method:'POST',cookie,body});
    assert.equal(blocked.status,503);
    assert.match((blocked.body as {renderer:{install:string}}).renderer.install,/requirements\.txt/);
  } finally { delete process.env.FAKE_RENDERER_MODE; await cleanup(); }
});

test('the renderer ignores unchanged files and rejects traversal and oversized storyboards', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'portal-motion-'));
  const file = path.join(dir,'video.storyboard.json');
  const render = (baseline = new Map<string,string>()) => renderSessionVideo(dir,baseline,new AbortController().signal,()=>assert.fail('unexpected render'));
  try {
    assert.equal(await render(),undefined);
    await fs.writeFile(file,JSON.stringify({scenes:[{title:'Hello',image:'../secret.png'}]}));
    assert.equal(await render(snapshotWorkDir(dir)),undefined);
    await assert.rejects(render(),/image/);
    await fs.writeFile(file,JSON.stringify({scenes:[{title:'Hello'}],seconds:200}));
    await assert.rejects(render(),/seconds/);
    await fs.writeFile(file,'x'.repeat(17000));
    await assert.rejects(render(),/size limit/);
  } finally { await fs.unlink(file); await fs.rmdir(dir); }
});

test('a finished video is kept in the library, can be fetched and deleted, and is private to its owner', async () => {
  const { baseUrl, cookie, url } = await signedIn();
  try {
    await fetchJson(baseUrl, url + '?refresh=1', { cookie });
    const body = { title: 'A quiet morning', plan: { music: false, shots: [shot] }, portrait: false, seconds: 6, images: [] };
    const render = await fetchJson(baseUrl, url + '/render', { method: 'POST', cookie, body });
    assert.equal(render.status, 200, JSON.stringify(render.body));
    const id = (render.body as { id: string }).id;
    assert.match(id, /^[0-9a-f-]{36}$/);
    const list = (await fetchJson(baseUrl, url + '/library', { cookie })).body as { videos: { id: string; title: string; bytes: number }[]; bytes: number };
    assert.deepEqual(list.videos.map(v => [v.id, v.title]), [[id, 'A quiet morning']]);
    assert.equal(list.bytes, list.videos[0].bytes);
    const file = await fetch(baseUrl + url + '/library/' + id, { headers: { cookie: cookie ?? '' } });
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'video/mp4');
    const whole = Buffer.from(await file.arrayBuffer());
    const range = (r: string) => fetch(baseUrl + url + '/library/' + id, { headers: { cookie: cookie ?? '', range: r } });
    const part = await range('bytes=2-5');
    assert.equal(part.status, 206, 'byte ranges let the gallery jump to a moment for its thumbnail');
    assert.equal(part.headers.get('content-range'), `bytes 2-5/${whole.length}`);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), whole.subarray(2, 6));
    assert.deepEqual(Buffer.from(await (await range('bytes=-3')).arrayBuffer()), whole.subarray(whole.length - 3), 'the last bytes');
    assert.equal((await range(`bytes=${whole.length}-`)).status, 416, 'a range past the end is refused');
    assert.equal((await fetchJson(baseUrl, url + '/library/not-an-id', { cookie })).status, 404);
    // A crash between the video and its details leaves an unlisted .mp4: removed once it is an hour old, not before.
    const { config } = await import('../server/config.ts');
    const userDir = path.join(config.dataDir, 'videos', readdirSync(path.join(config.dataDir, 'videos'))[0]);
    const stale = path.join(userDir, '00000000-0000-4000-8000-000000000001.mp4'), fresh = path.join(userDir, '00000000-0000-4000-8000-000000000002.mp4');
    writeFileSync(stale, 'x'); writeFileSync(fresh, 'x');
    utimesSync(stale, new Date(Date.now() - 2 * 3_600_000), new Date(Date.now() - 2 * 3_600_000));
    await fetchJson(baseUrl, url + '/library', { cookie });
    assert.deepEqual([existsSync(stale), existsSync(fresh)], [false, true]);
    rmSync(fresh);
    assert.equal((await fetchJson(baseUrl, url + '/library/' + id, { method: 'DELETE', cookie })).status, 200);
    assert.deepEqual(((await fetchJson(baseUrl, url + '/library', { cookie })).body as { videos: unknown[] }).videos, []);
    assert.equal((await fetchJson(baseUrl, url + '/library/' + id, { cookie })).status, 404, 'the file is gone');
    assert.equal((await fetchJson(baseUrl, url + '/library')).status, 401);
  } finally { await cleanup(); }
});

test('free-form mode refuses an empty reply instead of accepting it as a script', async () => {
  const { baseUrl, cookie, url } = await signedIn();
  try {
    await fetchJson(baseUrl, url + '?refresh=1', { cookie });
    const replies = ['', '```python\nimport numpy as np\ndef frame(t, w, h):\n    return np.zeros((h, w, 3), np.uint8)\n```'];
    const seen: string[] = [];
    setCallTextModelOverride(async (_system, user) => { seen.push(user); return replies[seen.length - 1]; });
    const r = await fetchJson(baseUrl, url + '/plan', { method: 'POST', cookie, body: { prompt: 'a cat chasing a rat', notes: '', images: [], seconds: 10, portrait: false, freeform: true } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match((r.body as { shots: { script: string }[] }).shots[0].script, /def frame/);
    assert.equal(seen.length, 2, 'the empty reply was sent back');
    assert.match(JSON.parse(seen[1]).problem, /reply was empty/);
  } finally { setCallTextModelOverride(null); await cleanup(); }
});

test('a revision that times out keeps the last checked plan and offers Continue revising', async () => {
  const { baseUrl, cookie, url } = await signedIn();
  try {
    let directs = 0;
    setCallTextModelOverride(async (system) => {
      if (system.includes('actual rendered storyboard')) return JSON.stringify({ approved: false, issues: ['Shot 1 subject clipped'] });
      if (++directs === 2) throw new Error('Kiro CLI timed out after 15 minutes.');
      return JSON.stringify({ music: false, shots: [{ ...shot, caption: 'First' }] });
    });
    const input = { prompt: 'A flight', images: ['ref.png'], references: [{ mime_type: 'image/png', data: png }], seconds: 6, portrait: false, shareImages: true };
    const r = await fetchJson(baseUrl, url + '/direct', { method: 'POST', cookie, body: input });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((r.body as any).plan.shots[0].caption, 'First');
    assert.deepEqual((r.body as any).review, { reviewed: true, revisions: 0, issues: ['Shot 1 subject clipped'], timedOut: true });
    directs = 0;
    setCallTextModelOverride(async (system) => {
      if (system.includes('actual rendered storyboard')) return JSON.stringify({ approved: false, issues: ['Shot 1 subject clipped'] });
      if (++directs === 2) throw new Error('Kiro CLI finished after 700 s with no answer (90000 characters of working notes): the model used up its output budget while reasoning.');
      return JSON.stringify({ music: false, shots: [{ ...shot, caption: 'First' }] });
    });
    const empty = await fetchJson(baseUrl, url + '/direct', { method: 'POST', cookie, body: input });
    assert.equal((empty.body as any).review.timedOut, true, 'an empty revision also keeps the last plan');
    directs = 0;
    setCallTextModelOverride(async (system) => {
      if (system.includes('actual rendered storyboard')) return JSON.stringify({ approved: false, issues: ['Shot 1 subject clipped'] });
      if (++directs > 1) return 'not json';
      return JSON.stringify({ music: false, shots: [{ ...shot, caption: 'First' }] });
    });
    const unfixable = await fetchJson(baseUrl, url + '/direct', { method: 'POST', cookie, body: input });
    assert.equal(unfixable.status, 200, JSON.stringify(unfixable.body));
    assert.equal((unfixable.body as any).plan.shots[0].caption, 'First', 'a revision the model cannot fix in 3 tries keeps the last plan');
    setCallTextModelOverride(async (system) => {
      if (system.includes('actual rendered storyboard')) return JSON.stringify({ approved: false, issues: ['Shot 1 subject clipped'] });
      throw new Error('Kiro CLI timed out after 15 minutes.');
    });
    const first = await fetchJson(baseUrl, url + '/direct', { method: 'POST', cookie, body: input });
    assert.equal(first.status, 502, 'with no plan yet a timeout is an error');
    assert.match((first.body as { error: string }).error, /timed out/);
  } finally { setCallTextModelOverride(null); await cleanup(); }
});

test('a Kiro runaway is retried once with a firmer instruction, and a second one is reported plainly; both modes write a file with no guard', async () => {
  const { baseUrl, cookie, url } = await signedIn();
  const { KiroRunawayError } = await import('../server/testing/model-provider.ts');
  try {
    await fetchJson(baseUrl, url + '?refresh=1', { cookie });
    const seen: { user: string; runaway?: number; file?: string }[] = [];
    let runaways = 1;
    setCallTextModelOverride(async (_s, user, o) => {
      seen.push({ user, runaway: o.runawayNotes, file: o.kiroOutputFile });
      if (runaways-- > 0) throw new KiroRunawayError(20001, 300);
      return o.kiroOutputFile === 'video.py' ? 'import numpy as np\ndef frame(t, w, h):\n    return np.zeros((h, w, 3), np.uint8)' : JSON.stringify({ music: false, shots: [shot] });
    });
    const scene = { prompt: 'A flight', notes: '', images: [], seconds: 10, portrait: false };
    const r = await fetchJson(baseUrl, url + '/plan', { method: 'POST', cookie, body: scene });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(seen.length, 2);
    assert.equal(seen[0].file, 'plan.json', 'scene mode asks Kiro to write the shot list to a file: told to reply, Opus at Effort High wrote it in its notes');
    assert.equal(seen[0].runaway, undefined, 'writing a file, long planning is not stopped: the time limit bounds it');
    assert.match(seen[1].user, /ended before writing \.\/plan\.json\. Start writing \.\/plan\.json with your write tool now/);
    assert.doesNotMatch(seen[1].user, /reasoning/, 'Kiro refuses prompts about the model reasoning (REASONING_EXTRACTION)');
    seen.length = 0; runaways = 2;
    const twice = await fetchJson(baseUrl, url + '/plan', { method: 'POST', cookie, body: scene });
    assert.notEqual(twice.status, 200);
    assert.match(JSON.stringify(twice.body), /kept writing its answer in its working notes .*Try Effort: Low/);
    assert.equal(seen.length, 2, 'it does not keep trying');

    seen.length = 0; runaways = 0;
    const free = await fetchJson(baseUrl, url + '/plan', { method: 'POST', cookie, body: { ...scene, freeform: true } });
    assert.equal(free.status, 200, JSON.stringify(free.body));
    assert.equal(seen[0].file, 'video.py', 'free-form asks Kiro to write the script to a file');
    assert.equal(seen[0].runaway, undefined, 'writing a file, long planning is not stopped: the time limit bounds it');
  } finally { setCallTextModelOverride(null); await cleanup(); }
});

test('free-form mode asks for a whole Python script, retries a broken one and returns it as a one-shot plan', async () => {
  const { baseUrl, cookie, url } = await signedIn();
  try {
    await fetchJson(baseUrl, url + '?refresh=1', { cookie });
    const replies = ['```python\nimport os  # BAD\ndef frame(t, w, h):\n    pass\n```', 'Here you go:\n```python\nimport numpy as np\ndef frame(t, w, h):\n    return np.zeros((h, w, 3), np.uint8)\n```'];
    const seen: { system: string; user: string }[] = [];
    setCallTextModelOverride(async (system, user) => { seen.push({ system, user }); return replies[seen.length - 1]; });
    const r = await fetchJson(baseUrl, url + '/plan', { method: 'POST', cookie, body: { prompt: 'a cat chasing a rat', notes: '', images: [], seconds: 10, portrait: false, freeform: true } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const plan = r.body as { music: boolean; shots: { script: string; program?: string }[] };
    assert.equal(plan.shots.length, 1);
    assert.match(plan.shots[0].script, /^import numpy as np\ndef frame\(t, w, h\):/);
    assert.equal(seen.length, 2, 'the first script was refused once');
    assert.match(seen[0].system, /def frame\(t, w, h\)/);
    assert.doesNotMatch(seen[0].system, /reasoning/i, 'no instructions about the model reasoning: Kiro refuses them as REASONING_EXTRACTION');
    assert.equal(JSON.parse(seen[0].user).freeform, undefined, 'the flag is not sent to the model');
    assert.match(JSON.parse(seen[1].user).problem, /not allowed/);
  } finally { setCallTextModelOverride(null); await cleanup(); }
});
