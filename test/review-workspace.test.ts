import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { preparePinnedReviewWorkspace } from '../server/agent/review-workspace.ts';

let root: string, remote: string, seed: string, work: string, base: string, head: string;
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, {cwd, encoding:'utf8', stdio:['pipe','pipe','pipe'], env:{...process.env,GIT_AUTHOR_NAME:'Review test',GIT_AUTHOR_EMAIL:'test@example.invalid',GIT_COMMITTER_NAME:'Review test',GIT_COMMITTER_EMAIL:'test@example.invalid'}}).trim();
beforeEach(() => {
  root=fs.mkdtempSync(path.join(os.tmpdir(),'portal-pinned-review-'));
  remote=path.join(root,'remote.git'); seed=path.join(root,'seed'); work=path.join(root,'work');
  git(root,'init','--bare','-b','main',remote);
  git(root,'clone','-c','core.autocrlf=false',remote,seed);
  fs.writeFileSync(path.join(seed,'README.md'),'base\n');
  git(seed,'add','.');git(seed,'commit','-m','base');git(seed,'push','origin','main');base=git(seed,'rev-parse','HEAD');
  git(root,'clone','--single-branch','--branch','main','-c','core.autocrlf=false',remote,work);
  git(seed,'checkout','-b','feature');
  fs.writeFileSync(path.join(seed,'task.txt'),'feature\n');
  fs.writeFileSync(path.join(seed,'.gitattributes'),'task.txt filter=review-test\n');
  git(seed,'add','.');git(seed,'commit','-m','feature');git(seed,'push','origin','feature');head=git(seed,'rev-parse','HEAD');
});
afterEach(() => {
  assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep));
  fs.rmSync(root,{recursive:true,force:true});
});
const input = () => ({repoDir:work,workDir:root,remoteUrl:remote,baseRef:'main',headRef:'feature',baseSha:base,headSha:head});

test('fetches a missing PR head and prepares real pinned patch and head files',async()=>{
  assert.throws(()=>git(work,'cat-file','-e',`${head}^{commit}`));
  const evidence=await preparePinnedReviewWorkspace(input());
  assert.equal(git(work,'rev-parse','HEAD'),head);
  assert.equal(fs.readFileSync(path.join(work,'task.txt'),'utf8'),'feature\n');
  const patch=fs.readFileSync(path.join(root,'diff.patch'),'utf8');
  assert.match(patch,/\+feature/);assert.equal(evidence.headSha,head);assert.equal(evidence.baseSha,base);
  assert.deepEqual(evidence.files,['.gitattributes','task.txt']);
  assert.equal(evidence.patchSha256,createHash('sha256').update(patch).digest('hex'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'review-context.json'),'utf8')).headSha,head);
});

test('a moving branch does not replace the pinned reviewed commit',async()=>{
  fs.writeFileSync(path.join(seed,'task.txt'),'later unreviewed change\n');
  git(seed,'add','.');git(seed,'commit','-m','later');git(seed,'push','origin','feature');
  assert.notEqual(git(seed,'rev-parse','HEAD'),head);
  await preparePinnedReviewWorkspace(input());
  assert.equal(git(work,'rev-parse','HEAD'),head);
  assert.equal(fs.readFileSync(path.join(work,'task.txt'),'utf8'),'feature\n');
  assert.doesNotMatch(fs.readFileSync(path.join(root,'diff.patch'),'utf8'),/later unreviewed/);
});

test('missing commits, empty diffs and dirty workspaces cannot produce review evidence',async()=>{
  await assert.rejects(preparePinnedReviewWorkspace({...input(),headSha:'f'.repeat(40)}));
  assert.equal(fs.existsSync(path.join(root,'diff.patch')),false);
  await assert.rejects(preparePinnedReviewWorkspace({...input(),headSha:base}),/no diff/i);
  fs.writeFileSync(path.join(work,'notes.txt'),'preserve\n');
  await assert.rejects(preparePinnedReviewWorkspace(input()),/local changes/i);
  assert.equal(fs.readFileSync(path.join(work,'notes.txt'),'utf8'),'preserve\n');
});

test('preparing the PR head does not run checkout hooks or smudge filters',async()=>{
  git(work,'fetch','origin',head);
  fs.writeFileSync(path.join(work,'.git/hooks/post-checkout'),'#!/bin/sh\necho invoked > hook-ran\n',{mode:0o755});
  git(work,'config','filter.review-test.smudge',`node -e "require('fs').writeFileSync('filter-ran','yes');process.stdin.pipe(process.stdout)"`);
  git(work,'config','filter.review-test.clean',`node -e "require('fs').writeFileSync('clean-filter-ran','yes');process.stdin.pipe(process.stdout)"`);
  git(work,'config','filter.review-test.required','true');
  git(work,'checkout','--detach',head);
  assert.equal(fs.existsSync(path.join(work,'hook-ran')),true,'fixture hook would run without protection');
  assert.equal(fs.existsSync(path.join(work,'filter-ran')),true,'fixture filter would run without protection');
  fs.unlinkSync(path.join(work,'hook-ran'));fs.unlinkSync(path.join(work,'filter-ran'));
  git(work,'checkout','--detach',base);fs.unlinkSync(path.join(work,'hook-ran'));
  assert.equal(fs.existsSync(path.join(work,'clean-filter-ran')),true,'fixture clean filter would run without protection');
  fs.unlinkSync(path.join(work,'clean-filter-ran'));
  await preparePinnedReviewWorkspace(input());
  assert.equal(fs.existsSync(path.join(work,'hook-ran')),false);
  assert.equal(fs.existsSync(path.join(work,'filter-ran')),false);
  assert.equal(fs.existsSync(path.join(work,'clean-filter-ran')),false);
  assert.equal(fs.readFileSync(path.join(work,'task.txt'),'utf8'),'feature\n');
});
