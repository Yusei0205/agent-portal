/// <reference lib="dom" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

test('session delivery checkbox and PR/review/merge result work on desktop and mobile', async () => {
  const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
import React from 'react'; import {createRoot} from 'react-dom/client';
import {SessionDelivery} from './web/src/pages/sessions/SessionDelivery.jsx';
import './web/src/styles.css';
function App(){const [w,setW]=React.useState({id:'s1',status:'done',auto_merge:false});
return <main style={{padding:16}}><SessionDelivery workflow={w} projectId="p1" onPolicyChanged={()=>setW({...w,auto_merge:!w.auto_merge})}/></main>}
createRoot(document.getElementById('root')).render(<App/>);` }, bundle:true, write:false, outfile:'ui.js', jsx:'automatic', logLevel:'silent', define:{'process.env.NODE_ENV':'"production"'}, loader:{'.woff':'dataurl','.woff2':'dataurl','.svg':'dataurl'} });
  const file = (suffix: string) => bundle.outputFiles.find((f) => f.path.endsWith(suffix))!.text;
  const browser = await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
  try {
    for (const width of [1440,390]) {
      const page=await browser.newPage({viewport:{width,height:1000}});
      const errors:string[]=[]; page.on('pageerror',(e)=>errors.push(e.message));
      let enabled=false; let records:any[]=[]; const publishes:boolean[]=[];
      await page.route('**/*',async(route)=>{
        const req=route.request(), url=req.url();
        if(url.endsWith('/ui.js')) return route.fulfill({body:file('.js'),contentType:'text/javascript'});
        if(url.endsWith('/ui.css')) return route.fulfill({body:file('.css'),contentType:'text/css'});
        if(url.includes('/api/')) {
          if(url.includes('/reviews?')) return route.fulfill({json:{reviews:[{id:'review1',status:'done',merge_source:'agent'}]}});
          if(req.method()==='PATCH') {enabled=req.postDataJSON().autoMerge; return route.fulfill({json:{ok:true}});}
          if(req.method()==='POST') {publishes.push(req.postDataJSON().publish);records=[{repoId:'r1',repo:'shop',prNumber:42,url:'https://github.com/acme/shop/pull/42',reviewId:'review1',state:'merged',message:'PR merged after review and GitHub checks.',mergeCommitSha:'a'.repeat(40)}];}
          return route.fulfill({json:{deliveries:records}});
        }
        return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/ui.css"></head><body><div id="root"></div><script type="module" src="/ui.js"></script></body></html>'});
      });
      await page.goto('http://portal.test/');
      const summary = page.locator('summary');
      await summary.click();
      const checkbox=page.getByRole('checkbox');
      assert.equal(await checkbox.isChecked(),false);
      await checkbox.click();
      await page.waitForFunction(()=>document.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked);
      assert.equal(enabled,true);
      await page.getByRole('button',{name:'Create PR & start review',exact:true}).click();
      await page.getByRole('status').getByText('PR merged after review and GitHub checks.').waitFor();
      await page.getByRole('link',{name:'GitHub checks'}).waitFor();
      await summary.click();
      await summary.getByText('PR #42 → Review complete → Checks passed → Merged by agent').waitFor();
      await summary.click();
      assert.deepEqual(publishes,[true]);
      assert.equal(await page.getByRole('link',{name:'Open code review'}).getAttribute('href'),'#/p/p1/reviews/code/review1');
      assert.equal(await page.getByRole('link',{name:'PR #42'}).getAttribute('href'),'https://github.com/acme/shop/pull/42');
      await page.getByText('Merge aaaaaaaa',{exact:true}).waitFor();
      await page.getByRole('link',{name:'View result on Dashboard'}).click();
      assert.equal(await page.evaluate(()=>sessionStorage.getItem('dash-project')),'p1');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      assert.deepEqual(errors,[]); await page.close();
    }
  } finally {await browser.close();}
});

test('selecting a workspace preselects delivery, allows opting out and clears elevated permissions on switch', async () => {
  const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {NewSessionDialog} from './web/src/pages/sessions/NewSessionDialog.jsx';
const workspaces = [{id:'a',name:'Auto',default_engine:'codex',default_auto_merge:1,default_trust_tools:1,repo_ids:[]},
  {id:'b',name:'Manual',default_engine:'codex',repo_ids:[]}];
createRoot(document.getElementById('root')).render(<NewSessionDialog project={{id:'p1'}} workspaces={workspaces} onClose={()=>{}}/>);
` }, bundle:true, write:false, outfile:'ui.js', jsx:'automatic', logLevel:'silent', define:{'process.env.NODE_ENV':'"production"'}, loader:{'.woff':'dataurl','.woff2':'dataurl','.svg':'dataurl'} });
  const browser = await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', e=>console.error(e.message));
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url.endsWith('/ui.js')) return route.fulfill({ body:bundle.outputFiles.find(f=>f.path.endsWith('ui.js'))!.text, contentType:'text/javascript' });
      if (url.includes('/api/')) return route.fulfill({json:{summary:[{engine:'codex',configured:true}]}});
      return route.fulfill({contentType:'text/html',body:'<div id="root"></div><script src="/ui.js"></script>'});
    });
    await page.goto('http://portal.test/',{waitUntil:'networkidle'});
    const picker = page.locator('#ns-workspace');
    const trust = page.getByRole('checkbox',{name:/Trust all tools/});
    const merge = page.getByRole('checkbox',{name:/AI may review/});
    await picker.selectOption('a');
    assert.equal(await trust.isChecked(),true);
    assert.equal(await merge.isChecked(),true);
    await merge.uncheck();
    assert.equal(await trust.isChecked(),true);
    await merge.check();
    await trust.uncheck();
    assert.equal(await merge.isChecked(),false);
    await merge.check();
    await picker.selectOption('b');
    assert.equal(await merge.isChecked(),false);
    assert.equal(await trust.isChecked(),false);
    await picker.selectOption('a');
    await picker.selectOption('');
    assert.equal(await merge.isChecked(),true,'no workspace: autonomous delivery is ticked by default');
    assert.equal(await trust.isChecked(),true);
  } finally { await browser.close(); }
});
