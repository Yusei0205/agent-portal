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
      if (route.request().url().endsWith('/video')) return route.fulfill({json:{ok:true,gpu:'Test GPU',install:'pip install'}});
      if (route.request().url().endsWith('/api/credentials/summary')) return route.fulfill({json:{summary:[
        {engine:'claude-code',configured:true,credentials:[{id:'c1',name:'Work plan',mode:'api_key',isDefault:true}]},
        {engine:'kiro',configured:false,credentials:[]},{engine:'codex',configured:true,credentials:[]}]}});
      if (/\/api\/engines\/(codex|claude-code)\/models/.test(route.request().url())) return route.fulfill({json:{models:[{id:'gpt-5.5',label:'GPT-5.5'}]}});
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
    let planned:any, rendered:any;
    const shot={image:1,caption:'Hello',sky:'#112233',horizon:'#554433',camera:'push',objects:[]};
    await page.route(base+'/plan',route=>{planned=route.request().postDataJSON();return route.fulfill({json:{music:false,shots:[shot]}});});
    await page.route(base+'/preview',route=>route.fulfill({json:{frames:[{shot:1,data:tinyPng}]}}));
    await page.route(base+'/progress',route=>route.fulfill({json:{progress:.5,log:[{at:Date.now(),text:'The model replied (812 characters). Checking the shot list'}]}}));
    await page.route(base+'/render',route=>{rendered=route.request().postDataJSON();return route.fulfill({json:{data:Buffer.from('\0\0\0\x18ftypisom').toString('base64')}});});
    await page.getByLabel('Describe your video').fill('A quiet morning');
    await page.locator('input[type=file]').setInputFiles([
      {name:'sunrise.png',mimeType:'image/png',buffer:await page.screenshot()},
      {name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('Greet viewers')},
    ]);
    await page.getByText('notes.txt',{exact:true}).waitFor();
    const provider=page.getByLabel('Director provider');
    assert.deepEqual(await provider.locator('option').allInnerTexts(),['Automatic (portal or personal default)','Claude · Work plan','Codex · my ChatGPT account']);
    assert.equal(await page.getByLabel('Effort').isEnabled(),true,'effort can be set with the automatic provider too');
    await provider.selectOption({label:'Codex · my ChatGPT account'});
    await page.getByRole('option',{name:'GPT-5.5'}).waitFor({state:'attached'});
    await page.getByLabel('Director model').selectOption('gpt-5.5');
    await page.getByLabel('Effort').selectOption('xhigh');
    await page.getByRole('button',{name:'Generate scenes'}).click();
    await page.getByLabel('Shot 1').waitFor();
    assert.deepEqual(planned,{prompt:'A quiet morning',portrait:false,seconds:10,notes:'notes.txt\nGreet viewers',images:['sunrise.png'],
      credentialId:'codex-account',model:'gpt-5.5',effort:'xhigh',visuals:'scene'});
    await page.getByAltText('Shot 1 preview').waitFor();
    await page.getByText('Behind the scenes').waitFor();
    await page.getByText(/The model replied \(812 characters\)/).waitFor();
    await page.getByLabel('Shot 1').fill('Good morning');
    await page.getByRole('button',{name:'Render video'}).click();
    await page.getByRole('link',{name:'Download MP4'}).waitFor();
    assert.equal(rendered.plan.shots[0].caption,'Good morning');
    assert.equal(rendered.images.length,1);
    assert.equal(rendered.seconds,10);
    });
});

test('AI director explains how to install the renderer when the server has none', async () => {
  await withStudio(async page=>{
    await page.route('http://localhost/api/projects/test/video',route=>route.fulfill({json:{ok:false,missing:['moderngl'],install:'pip install -r server/video-render/requirements.txt'}}));
    await page.reload();
    await page.getByText(/missing moderngl/).waitFor();
    await page.getByLabel('Describe your video').fill('A rocket');
    assert.equal(await page.getByRole('button',{name:'Generate scenes'}).isDisabled(),true);
  });
});

test('AI director with a video model asks for confirmation before the paid generation', async () => {
  await withStudio(async page=>{
    const base='http://localhost/api/projects/test/video';
    let planned:any, made:any;
    await page.route(base,route=>route.fulfill({json:{ok:true,gpu:'Test GPU',install:'x',footage:{configured:true,model:'Wan 2.2 (fal.ai)'}}}));
    await page.route(base+'/plan',route=>{planned=route.request().postDataJSON();return route.fulfill({json:{music:true,shots:[{caption:'Paws up',prompt:'A happy corgi dances in a sunlit living room, medium shot, warm light.'}]}});});
    await page.route(base+'/progress',route=>route.fulfill({json:{progress:0,log:[]}}));
    await page.route(base+'/footage',route=>{made=route.request().postDataJSON();return route.fulfill({json:{data:Buffer.from('\0\0\0\x18ftypisom').toString('base64')}});});
    await page.reload();
    await page.getByLabel('Describe your video').fill('A corgi dancing');
    assert.equal(await page.getByLabel('Visuals').inputValue(),'footage','realistic footage is the default when a key is set');
    await page.getByRole('button',{name:'Generate scenes'}).click();
    await page.getByLabel('Video prompt').waitFor();
    assert.equal(planned.visuals,'footage');
    const generate=page.getByRole('button',{name:'Generate video'});
    assert.equal(await generate.isDisabled(),true);
    await page.getByLabel('Video prompt').fill('A happy corgi dances on its hind legs in a cozy living room, full-body shot, static camera.');
    await page.getByLabel(/I understand this sends 1 paid request/).check();
    await generate.click();
    await page.getByRole('link',{name:'Download MP4'}).waitFor();
    assert.equal(made.confirmCharge,true);
    assert.match(made.plan.shots[0].prompt,/hind legs/);
  });
});
