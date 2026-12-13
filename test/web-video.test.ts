/// <reference lib="dom" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

test('Video studio plays a locally encoded portrait clip and blocks unconfigured paid generation', async () => {
  const bundle = await build({
    stdin: { resolveDir:process.cwd(), loader:'jsx', contents:`
      import {createRoot} from 'react-dom/client';
      import {VideoStudio} from './web/src/pages/VideoStudio.jsx';
      createRoot(document.querySelector('main')).render(<VideoStudio projectId="test"/>);` },
    bundle:true, write:false, outfile:'studio.js', jsx:'automatic', define:{'process.env.NODE_ENV':'"production"'},
  });
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || undefined});
  try {
    const page = await browser.newPage();
    const posts: string[] = [];
    await page.route('**/*',route=>{
      if (route.request().method() === 'POST') posts.push(route.request().url());
      if (route.request().url().endsWith('/studio.js')) return route.fulfill({
        contentType:'text/javascript',body:bundle.outputFiles.find(f=>f.path.endsWith('.js'))!.text,
      });
      if (route.request().url().endsWith('/video')) return route.fulfill({json:{configured:false}});
      return route.fulfill({contentType:'text/html',body:'<main></main><script src="/studio.js"></script>'});
    });
    await page.goto('http://localhost/');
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
    await page.getByRole('button',{name:'AI footage'}).click();
    await page.getByText(/PORTAL_VIDEO_GEMINI_KEY/).waitFor();
    assert.equal(await page.getByRole('button',{name:'Generate AI video'}).isDisabled(),true);
    assert.deepEqual(posts,[]);
  } finally { await browser.close(); }
});
