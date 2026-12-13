import { setCallTextModelOverride } from '../server/testing/model-provider.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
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
  return { baseUrl, cookie, url:'/api/projects/' + (r.body as {project:{id:string}}).project.id + '/video' };
}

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
    assert.deepEqual(JSON.parse(mp4.subarray(12).toString()),{shots:2,seconds:6,portrait:true,music:true,images:1});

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
