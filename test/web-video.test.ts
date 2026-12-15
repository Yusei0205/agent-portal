/// <reference lib="dom" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

async function withStudio(check: (page: import('playwright').Page) => Promise<void>, expectedPosts:string[] = []) {
  const bundle = await build({
    stdin: { resolveDir:process.cwd(), loader:'jsx', contents:`
      import {createRoot} from 'react-dom/client';
      import {VideoStudio} from './web/src/pages/VideoStudio.jsx';
      createRoot(document.querySelector('main')).render(<VideoStudio projectId="test"/>);` },
    bundle:true, write:false, outfile:'studio.js', jsx:'automatic', define:{'process.env.NODE_ENV':'"production"'},
  });
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || undefined, args:['--enable-unsafe-swiftshader']});
  try {
    const page = await browser.newPage();
    const posts: string[] = [];
    await page.route('**/*',route=>{
      if (route.request().method() === 'POST') posts.push(route.request().url());
      if (route.request().url().endsWith('/studio.js')) return route.fulfill({
        contentType:'text/javascript',body:bundle.outputFiles.find(f=>f.path.endsWith('.js'))!.text,
      });
      if (route.request().url().endsWith('/video')) return route.fulfill({json:{ok:true,gpu:'Test GPU',install:'pip install',voices:[{id:'en_US-lessac-medium',label:'Lessac · US English, female',ready:false}]}});
      if (route.request().url().endsWith('/api/credentials/summary')) return route.fulfill({json:{summary:[
        {engine:'claude-code',configured:true,credentials:[{id:'c1',name:'Work plan',mode:'api_key',isDefault:true}]},
        {engine:'kiro',configured:false,credentials:[]},{engine:'codex',configured:true,credentials:[]}]}});
      if (/\/api\/engines\/claude-code\/models/.test(route.request().url())) return route.fulfill({json:{models:[],error:'The Claude sign-in has expired.'}});
      if (/\/api\/engines\/codex\/models/.test(route.request().url())) return route.fulfill({json:{models:[{id:'gpt-5.5',label:'GPT-5.5'}]}});
      return route.fulfill({contentType:'text/html',body:'<main></main><script src="/studio.js"></script>'});
    });
    await page.goto('http://localhost/');
    await check(page);
    assert.deepEqual(posts,expectedPosts);
  } finally { await browser.close(); }
}

test('Video studio plays a locally encoded portrait clip', async () => {
  await withStudio(async page => {
    await page.getByRole('button',{name:'Motion graphics'}).click();
    await page.locator('select').first().selectOption('portrait');
    await page.locator('select').last().selectOption('2');
    await page.getByRole('button',{name:'Remove scene'}).last().click();
    await page.getByRole('button',{name:'Render video'}).click();
    await page.getByRole('link',{name:/Download (MP4|WEBM)/}).waitFor();
    const dimensions = await page.locator('video').evaluate(async (v: HTMLVideoElement)=>{
      v.muted = true;
      await v.play();
      return [v.videoWidth,v.videoHeight];
    });
    assert.deepEqual(dimensions,[1080,1920]);
  });
});

test('AI director sends the chosen provider, model and effort and shows server-rendered frames', async () => {
  const tinyPng='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==';
  await withStudio(async page=>{
    const base='http://localhost/api/projects/test/video';
    let planned:any, rendered:any, releaseRender=()=>{};
    const renders:any[]=[], gate=new Promise<void>(r=>{releaseRender=r;});
    const shot={image:1,caption:'Hello',sky:'#112233',horizon:'#554433',camera:'push',objects:[]};
    await page.route(base+'/direct',route=>{planned=route.request().postDataJSON();return route.fulfill({json:{review:{reviewed:false,issues:[],revisions:0},plan:{music:false,shots:[shot]}}});});
    await page.route(base+'/preview',route=>route.fulfill({json:{frames:[{shot:1,data:tinyPng}]}}));
    await page.route(base+'/progress',route=>route.fulfill({json:{progress:.5,log:[{at:Date.now(),text:'The model replied (812 characters). Checking the shot list'}]}}));
    await page.route(base+'/render',async route=>{rendered=route.request().postDataJSON();renders.push(rendered);await gate;return route.fulfill({json:{data:Buffer.from('\0\0\0\x18ftypisom').toString('base64')}});});
    await page.getByLabel('Describe your video').fill('A quiet morning');
    await page.locator('input[type=file]').setInputFiles([
      {name:'sunrise.png',mimeType:'image/png',buffer:await page.screenshot()},
      {name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('Greet viewers')},
    ]);
    await page.getByText('notes.txt',{exact:true}).waitFor();
    await page.getByText("Advanced settings").click();
    const provider=page.getByLabel('Director provider');
    assert.deepEqual(await provider.locator('option').allInnerTexts(),['Automatic (portal or personal default)','Claude · Work plan','Codex · my ChatGPT account']);
    assert.equal(await page.getByLabel('Effort').isEnabled(),true,'effort can be set with the automatic provider too');
    await provider.selectOption({label:'Claude · Work plan'});
    await page.getByText('The Claude sign-in has expired.').waitFor();
    await provider.selectOption({label:'Codex · my ChatGPT account'});
    await page.getByRole('option',{name:'GPT-5.5'}).waitFor({state:'attached'});
    assert.equal(await page.getByText('The Claude sign-in has expired.').count(),0,'the error clears when the provider changes');
    await page.getByLabel('Director model').selectOption('gpt-5.5');
    await page.getByLabel('Effort').selectOption('xhigh');
    await page.getByRole('button',{name:'Generate video'}).click();
    await page.getByAltText('Shot 1 preview').waitFor();
    assert.equal(planned.references.length,1);
    assert.equal(planned.references[0].mime_type,'image/png');
    assert.deepEqual({...planned},{references:planned.references,shareImages:false,prompt:'A quiet morning',portrait:false,seconds:10,notes:'notes.txt\nGreet viewers',images:['sunrise.png'],
      credentialId:'codex-account',model:'gpt-5.5',effort:'xhigh',freeform:false,timeoutMinutes:15,voice:null});
    await page.getByAltText('Shot 1 preview').waitFor();
    await page.getByText('Behind the scenes').waitFor();
    await page.getByText(/The model replied \(812 characters\)/).waitFor();
    releaseRender();
    await page.getByRole('link',{name:'Download MP4'}).waitFor();
    assert.equal(renders.length,1,'a review with no issues exports automatically');
    assert.equal(renders[0].plan.shots[0].caption,'Hello');
    await page.getByLabel('Describe your video').fill('A quiet morning, edited');
    assert.equal(await page.getByRole('link',{name:'Download MP4'}).count(),1,'typing a new description keeps the finished video until Generate video is clicked');
    assert.equal(await page.getByLabel('Shot 1').inputValue(),'Hello');
    await page.getByLabel('Shot 1').fill('Good morning');
    await page.getByRole('button',{name:'Render video'}).click();
    await page.getByRole('link',{name:'Download MP4'}).waitFor();
    assert.equal(renders.length,2);
    assert.equal(rendered.plan.shots[0].caption,'Good morning');
    assert.equal(rendered.images.length,1);
    assert.equal(rendered.seconds,10);
    assert.equal(rendered.resolution,1080);
    await page.getByLabel('Refine this scene').fill('Soften the light');
    await Promise.all([page.waitForResponse(r=>r.url()===base+'/render'),
      page.getByRole('button',{name:'Apply changes'}).click()]);
    assert.equal(planned.refine.request,'Soften the light');
    assert.equal(planned.refine.plan.shots[0].caption,'Good morning');
    });
});

test('AI director duration is a 5 second to 5 minute slider and revisions are not capped', async () => {
  await withStudio(async page=>{
    const base='http://localhost/api/projects/test/video';
    let planned:any;
    await page.route(base+'/direct',route=>{planned=route.request().postDataJSON();return route.fulfill({json:{review:{reviewed:false,issues:['Shot 1 clipped'],revisions:0},plan:{music:false,shots:[{image:0,caption:'Hi',sky:'#112233',horizon:'#554433',camera:'push',objects:[]}]}}});});
    await page.route(base+'/preview',route=>route.fulfill({json:{frames:[]}}));
    await page.route(base+'/progress',route=>route.fulfill({json:{progress:0,log:[]}}));
    const slider=page.getByRole('slider',{name:/Duration/});
    assert.deepEqual([await slider.getAttribute('min'),await slider.getAttribute('max'),await slider.getAttribute('step'),await slider.inputValue()],['5','300','5','10']);
    await page.getByText('Duration: 10 seconds').waitFor();
    await slider.focus();
    await page.keyboard.press('End');
    await page.getByText('Duration: 5 min',{exact:true}).waitFor();
    await page.keyboard.press('Home');
    await page.getByText('Duration: 5 seconds').waitFor();
    await slider.fill('95');
    await page.getByText('Duration: 1 min 35 s').waitFor();
    assert.equal(await slider.getAttribute('aria-valuetext'),'1 min 35 s');
    await page.getByText('Advanced settings').click();
    assert.equal(await page.getByLabel(/Automatic revisions/).count(),0,'there is no revision cap to set');
    await page.getByLabel('Describe your video').fill('A long flight');
    await page.getByRole('button',{name:'Generate video'}).click();
    await page.getByText('Shot 1 clipped').waitFor();
    assert.equal(planned.seconds,95);
    assert.equal('revisions' in planned,false);
  });
});

test('when the director runs out of time, Continue revising carries on from the last plan and its issues', async()=>{
  await withStudio(async page=>{
    const base='http://localhost/api/projects/test/video';
    const sent:any[]=[];
    const plan={music:false,shots:[{image:0,caption:'Hi',sky:'#112233',horizon:'#554433',camera:'push',objects:[]}]};
    await page.route(base+'/direct',route=>{
      sent.push(route.request().postDataJSON());
      const review=sent.length===1?{reviewed:false,issues:['Shot 1 appears blank'],revisions:3,timedOut:true}:{reviewed:false,issues:[],revisions:1};
      return route.fulfill({json:{review,plan}});
    });
    await page.route(base+'/progress',route=>route.fulfill({json:{progress:0,log:[]}}));
    await page.route(base+'/preview',route=>route.fulfill({json:{frames:[1,2].map(n=>({shot:1,at:n/10,data:''}))}}));
    await page.route(base+'/render',route=>route.fulfill({json:{data:Buffer.from('mock').toString('base64')}}));
    await page.getByLabel('Describe your video').fill('A cartoon chase');
    await page.getByRole('button',{name:'Generate video'}).click();
    const next=page.getByRole('button',{name:'Continue revising'});
    await next.waitFor();
    assert.equal(await page.getByAltText('Shot 1 preview at 10%').count(),1,'every preview frame is shown with its place in the shot');
    assert.equal(await page.getByAltText('Shot 1 preview at 20%').count(),1);
    assert.equal(sent[0].timeoutMinutes,15,'the Director time limit is still sent');
    await next.click();
    await page.getByRole('link',{name:'Download MP4'}).waitFor();
    assert.deepEqual(sent[1].refine,{plan,request:'Fix the remaining issues: Shot 1 appears blank'});
    assert.equal(await next.count(),0,'the button goes once the checks pass');
  });
});

test('after a refresh the page follows the running director job, then shows its brief, plan and preview frames; Cancel stops it on the server', async()=>{
  await withStudio(async page=>{
    const base='http://localhost/api/projects/test/video';
    const plan={music:false,shots:[{image:0,caption:'Kitchen chase',sky:'#112233',horizon:'#554433',camera:'push',objects:[]}]};
    let polls=0, cancelled=0;
    const job=(busy:boolean)=>({busy,prompt:'Tom chases Jerry',seconds:15,portrait:false,plan:busy?null:plan,review:busy?null:{reviewed:false,issues:[],revisions:1},error:null});
    await page.route(base+'/progress',route=>route.fulfill({json:{progress:0,log:[{at:Date.now(),text:'Kiro CLI is still working'}],director:job(++polls<4)}}));
    await page.route(base+'/preview',route=>route.fulfill({json:{frames:[{shot:1,at:.04,data:''}]}}));
    await page.reload();
    await page.getByText('The director is planning your scenes…').waitFor();
    assert.equal(await page.getByLabel('Describe your video').inputValue(),'Tom chases Jerry','the brief comes back');
    await page.getByAltText('Shot 1 preview at 4%').waitFor();
    assert.equal(await page.getByLabel('Shot 1').inputValue(),'Kitchen chase','the plan comes back');
    assert.equal(await page.getByText('Duration: 15 seconds').count(),1);

    polls=0;
    await page.route(base+'/direct/cancel',route=>{cancelled++;return route.fulfill({json:{ok:true,cancelled:true}});});
    await page.route(base+'/progress',route=>route.fulfill({json:{progress:0,log:[],director:job(cancelled===0)}}));
    await page.reload();
    await page.getByRole('button',{name:'Cancel'}).click();
    for(let i=0;i<50&&!cancelled;i++) await page.waitForTimeout(20);
    assert.equal(cancelled,1,'Cancel tells the server to stop the job');
  });
});

test('unresolved review holds export, excludes narration and requires fresh consent for paid footage', async()=>{
  await withStudio(async page=>{
    const base='http://localhost/api/projects/test/video';
    let request:any,paid:any;
    await page.route(base,route=>route.fulfill({json:{ok:true,footage:true}}));
    await page.route(base+'/direct',route=>{
      request=route.request().postDataJSON();
      return route.fulfill({json:{review:{reviewed:true,issues:['Shot 1 clipped'],revisions:1},
        plan:{music:true,shots:[{caption:'',image:0,footage:'Camera follows the whale'}]}}});
    });
    await page.route(base+'/progress',route=>route.fulfill({json:{progress:0,log:[]}}));
    await page.route(base+'/preview',route=>route.fulfill({json:{frames:[]}}));
    await page.route(base+'/footage',route=>{
      paid=route.request().postDataJSON();
      return route.fulfill({json:{data:Buffer.from('mock').toString('base64')}});
    });
    await page.getByLabel('Describe your video').fill('A whale with no voice-over');
    await page.getByText('Advanced settings').click();
    await page.getByLabel('Also prepare optional paid footage prompts').check();
    await page.getByRole('button',{name:'Generate video'}).click();
    await page.getByText(/Automatic export paused/).waitFor();
    assert.equal(request.voice,null);
    assert.equal(await page.locator('video').count(),0);
    await page.getByText(/Realistic footage/).click();
    const consent=page.getByLabel(/Send these prompts/);
    const button=page.getByRole('button',{name:'Generate paid footage'});
    assert.ok(await button.isDisabled());
    await consent.check();
    await page.getByLabel('Clip 1').fill('A whale dives into the ocean');
    assert.ok(await button.isDisabled());
    await consent.check();
    await button.click();
    await page.getByRole('link',{name:'Download MP4'}).waitFor();
    assert.equal(paid.confirmClips,1);
    assert.equal(paid.plan.shots[0].footage,'A whale dives into the ocean');
  });
});

test('the Gallery tab lists saved videos apart from the progress, and deletes one after a second click', async () => {
  await withStudio(async page=>{
    let videos=[{id:'11111111-1111-1111-1111-111111111111',projectId:'test',title:'Blue whale',seconds:10,bytes:2097152,createdAt:'2026-12-15T01:00:00.000Z'}];
    const deleted:string[]=[];
    await page.route('http://localhost/api/projects/test/video/library',route=>route.fulfill({json:{videos,bytes:videos.reduce((n,v)=>n+v.bytes,0)}}));
    await page.route('http://localhost/api/projects/test/video/library/*',route=>{
      if(route.request().method()==='DELETE'){deleted.push(route.request().url());videos=[];return route.fulfill({json:{ok:true}});}
      return route.fulfill({status:200,contentType:'video/mp4',body:''});
    });
    await page.reload();
    const gallery=page.getByRole('tab',{name:'Gallery (1)'});
    await gallery.waitFor();
    assert.equal(await page.getByRole('tab',{name:'Progress'}).getAttribute('aria-selected'),'true','the page opens on the current generation');
    assert.equal(await page.getByText('Blue whale').count(),0,'saved videos stay out of the progress view');
    await gallery.click();
    await page.getByText('Blue whale').waitFor();
    await page.getByText(/1 saved on this server, 2.0 MB/).waitFor();
    assert.equal(await page.getByText('Start with a brief').count(),0,'the progress view is hidden in the gallery');
    const thumb=page.getByLabel('Thumbnail: Blue whale');
    assert.match(await thumb.getAttribute('src')??'',/\/library\/11111111-1111-1111-1111-111111111111#t=1$/,'each card shows the video itself as its thumbnail');
    assert.equal(await thumb.getAttribute('preload'),'metadata','only the start of the file loads');
    await page.getByRole('button',{name:'Play'}).click();
    assert.equal(await page.getByLabel('Saved video: Blue whale').getAttribute('controls'),'','Play swaps the thumbnail for a player');
    await page.getByRole('button',{name:'Stop'}).click();
    await thumb.waitFor();
    await page.getByRole('button',{name:'Delete Blue whale'}).click();
    assert.equal(deleted.length,0,'one click only asks to confirm');
    await page.getByRole('button',{name:'Confirm delete Blue whale'}).click();
    await page.getByText('Blue whale').waitFor({state:'detached'});
    assert.deepEqual(deleted,['http://localhost/api/projects/test/video/library/11111111-1111-1111-1111-111111111111']);
    await page.getByText('No saved videos yet.').waitFor();
    assert.equal(await page.getByRole('tab',{name:'Gallery'}).count(),1,'the count goes when the gallery is empty');
  });
});

test('AI director explains how to install the renderer when the server has none', async () => {
  await withStudio(async page=>{
    await page.route('http://localhost/api/projects/test/video',route=>route.fulfill({json:{ok:false,missing:['moderngl'],install:'pip install -r server/video-render/requirements.txt'}}));
    await page.reload();
    await page.getByText(/missing moderngl/).waitFor();
    await page.getByLabel('Describe your video').fill('A rocket');
    assert.equal(await page.getByRole('button',{name:'Generate video'}).isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:/Generate scenes|Regenerate scenes/}).count(),0,'only Generate video is offered');
    assert.equal(await page.getByRole('link',{name:/Install it in Settings › Tools › Video renderer/}).getAttribute('href'),'#/settings?tab=tools','one click to the Install button');
  });
});

test('free-form mode is blocked with a fix link when its sandbox cannot load the Python packages', async () => {
  await withStudio(async page=>{
    await page.route('http://localhost/api/projects/test/video',route=>route.fulfill({json:{ok:true,gpu:'Test GPU',install:'pip install',freeformAllowed:true,freeform:false,freeformError:"ModuleNotFoundError: No module named 'numpy'",voices:[]}}));
    await page.reload();
    await page.getByLabel('Describe your video').fill('A cartoon chase');
    const generate=page.getByRole('button',{name:'Generate video'});
    await generate.waitFor();
    assert.equal(await generate.isDisabled(),false,'scenes still render without free-form');
    await page.getByText('Advanced settings').click();
    await page.getByLabel(/Free-form script mode/).check();
    await page.getByText(/No module named 'numpy'/).waitFor();
    assert.equal(await generate.isDisabled(),true);
    assert.equal(await page.getByRole('link',{name:/Fix it in Settings › Tools › Video renderer/}).getAttribute('href'),'#/settings?tab=tools');
  });
});

test('AI director with a voice shows editable narration and the scene code, and sends the voice to the renderer', async () => {
  await withStudio(async page=>{
    const base='http://localhost/api/projects/test/video';
    let planned:any, rendered:any;
    const renders:any[]=[];
    await page.route(base+'/direct',route=>{planned=route.request().postDataJSON();return route.fulfill({json:{review:{reviewed:true,issues:[],revisions:0},plan:{music:true,shots:[
      {image:0,caption:'',sky:'#112233',horizon:'#554433',camera:'orbit',objects:[],narration:'Meet Orca Cloud.',program:'def scene(g, t):\n    return []'}]}}});});
    await page.route(base+'/preview',route=>route.fulfill({json:{frames:[]}}));
    await page.route(base+'/progress',route=>route.fulfill({json:{progress:0,log:[]}}));
    await page.route(base+'/render',route=>{rendered=route.request().postDataJSON();renders.push(rendered);return route.fulfill({json:{data:Buffer.from('\0\0\0\x18ftypisom').toString('base64')}});});
    await page.getByLabel('Describe your video').fill('An advert for Orca Cloud with narration');
    assert.equal(await page.getByLabel('Voice-over').count(),0);
    await page.getByRole('button',{name:'Generate video'}).click();
    await page.getByRole('link',{name:'Download MP4'}).waitFor();
    assert.equal(planned.voice,'en_US-lessac-medium');
    assert.equal(renders[0].plan.shots[0].narration,'Meet Orca Cloud.');
    const narration=page.getByLabel('Narration 1');
    assert.equal(await narration.inputValue(),'Meet Orca Cloud.');
    await page.getByText('Scene code 1').click();
    await page.getByText('def scene(g, t):').waitFor();
    await narration.fill('Meet Orca Cloud, now faster.');
    await page.getByRole('button',{name:'Render video'}).click();
    await page.getByRole('link',{name:'Download MP4'}).waitFor();
    assert.equal(rendered.voice,'en_US-lessac-medium');
    assert.equal(renders.length,2);
    assert.equal(rendered.plan.shots[0].narration,'Meet Orca Cloud, now faster.');
  });
});
