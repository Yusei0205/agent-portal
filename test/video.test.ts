import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateFootage } from '../server/video.ts';
import { renderSessionVideo } from '../server/video-motion.ts';
import { snapshotWorkDir } from '../server/output-files.ts';
import { createTestServer, fetchJson, cleanup } from './fixtures.ts';

test('video provider sends a portrait request and reads only completed model output', async () => {
  const data = Buffer.from('0000ftypisom').toString('base64');
  const video = await generateFootage('test-key','sunrise',true,async (url,opts) => {
    assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(new Headers(opts?.headers).get('x-goog-api-key'),'test-key');
    assert.deepEqual(JSON.parse(String(opts?.body)),{
      model:'gemini-omni-1.2-flash',input:'sunrise',response_format:{type:'video',aspect_ratio:'9:16',resolution:'1080p'},
    });
    return Response.json({status:'completed',steps:[
      {type:'user_input',content:[{type:'video',mime_type:'video/mp4',data:'wrong'}]},
      {type:'model_output',content:[{type:'video',mime_type:'video/mp4',data}]},
    ]});
  });
  assert.equal(video,data);
  await assert.rejects(generateFootage('test','a',false,async()=>Response.json({status:'failed'})),/No completed MP4/);
  await assert.rejects(generateFootage('test','a',false,async()=>new Response('',{status:429})),/HTTP 429/);
});

test('a paid request needs project access and explicit confirmation', async () => {
  const { baseUrl } = await createTestServer();
  try {
    const {cookie} = await fetchJson(baseUrl,'/api/auth/setup',{method:'POST',body:{
      email:'video@example.com',password:'password1234',name:'Admin',provider:'demo',
    }});
    const r = await fetchJson(baseUrl,'/api/projects',{method:'POST',cookie,body:{name:'Video'}});
    const url = '/api/projects/' + (r.body as {project:{id:string}}).project.id + '/video';
    assert.equal((await fetchJson(baseUrl,url)).status,401);
    const status = await fetchJson(baseUrl,url,{cookie});
    assert.deepEqual(Object.keys(status.body as object).sort(),['configured','model']);
    assert.equal((await fetchJson(baseUrl,url,{method:'POST',cookie,body:{prompt:'abc',portrait:false}})).status,403);
    assert.equal((await fetchJson(baseUrl,url,{method:'POST',cookie,body:{confirmCharge:true,prompt:'',portrait:false}})).status,400);
  } finally { await cleanup(); }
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
