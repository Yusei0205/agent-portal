import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer, cleanup, fetchJson } from './fixtures.ts';
import { getAuthRepository } from '../server/repositories/auth.ts';
import { getSessionsRepository } from '../server/repositories/sessions.ts';
import { matchingLessons, observeChecks, observeMerge, lessonContext } from '../server/project-lessons.ts';
import { reloadSnapshot } from '../server/repositories/settings.ts';
import { now, generateId } from '../server/util.ts';
import { getDb } from '../server/db.ts';
import { hashPassword } from '../server/auth.ts';
import type { DeliveryRecord } from '../server/session-delivery.ts';

test('a recovered check reaches only related project turns and can be retired', async () => {
  const {baseUrl} = await createTestServer();
  try {
    const email = 'pilot@example.test';
    const {cookie} = await fetchJson(baseUrl,'/api/auth/setup',{body:{email,password:'lesson-checks-123',name:'Pilot'}});
    const user = (await getAuthRepository().getUserByEmail(email))!.id;
    const create = async (name: string) => ((await fetchJson(baseUrl,'/api/projects',{cookie,body:{name}})).body as {project:{id:string}}).project.id;
    const project = await create('Lessons');
    const other = await create('Other');
    const url = '/api/projects/'+project+'/lessons';
    const put = (body: object) => fetchJson(baseUrl,url,{cookie,method:'PUT',body});
    const session = await getSessionsRepository().createWorkflow({
      id:generateId(),project_id:project,created_by:user,created_at:now(),updated_at:now(),title:'Parcel',goal:'Parcel',
      engine:'kiro',status:'pending',trust_tools:1,repo_ids:'[]',workspace_id:null,model:'',lead_agent:null,
      max_iterations:3,iteration_count:0,credential_id:null,output_files_enabled:1,
    });
    const steps = [{step:'Parcel carton limit',cmd:'npm test'}];
    const outcome = (ok:boolean,ranAt:string) => ({ok,ranAt,steps:[{ok,required:true,durationMs:10,step:steps[0].step,
      output: ok ? '' : "ERR_ASSERTION\r\n actual: 12,\r\n expected: 699,\r\n operator: 'strictEqual',\r\nprivate-output"}]});
    const get = () => fetchJson(baseUrl,url,{cookie});
    const recall = (id=project, goal='parcel') => matchingLessons(id,user,[],goal);
    await observeChecks(session,'failed',steps,outcome(false,'01'));
    assert.deepEqual((await get()).body,{enabled:false,canManage:true,canRunLocal:true,localChecks:false,lessons:[]});
    assert.equal((await put({enabled:true})).status,200);
    const peer = generateId();
    getDb().prepare('INSERT INTO users (id,email,name,password_hash,is_admin,disabled,created_at) VALUES (?,?,?,?,0,0,?)')
      .run(peer,'peer@example.test','Member',hashPassword('peer-secret-123'),now());
    const login = await fetchJson(baseUrl,'/api/auth/login',{body:{email:'peer@example.test',password:'peer-secret-123'}});
    const peerCookie = login.cookie;
    assert.equal((await fetchJson(baseUrl,url,{cookie:peerCookie})).status,403);
    getDb().prepare('INSERT INTO project_members (project_id,user_id,access,role) VALUES (?,?,?,?)')
      .run(project,peer,'write','member');
    assert.equal((await fetchJson(baseUrl,url,{cookie:peerCookie,method:'PUT',body:{enabled:false}})).status,403);
    getDb().prepare("UPDATE project_members SET role='owner' WHERE project_id=? AND user_id=?").run(project,peer);
    assert.equal((await fetchJson(baseUrl,url,{cookie:peerCookie,method:'PUT',body:{localChecks:true}})).status,403);
    assert.equal((await put({localChecks:true})).status,200);
    await fetchJson(baseUrl,'/api/projects/'+other+'/lessons',{cookie,method:'PUT',body:{enabled:true}});
    await observeChecks(session,'failed',steps,outcome(false,'02'));
    assert.deepEqual(await recall(),[]);
    await observeChecks(session,'other',[{...steps[0],cmd:'echo ok'}],outcome(true,'03'));
    assert.deepEqual(await recall(),[]);
    await observeChecks(session,'passed',steps,outcome(true,'04'));
    await observeChecks(session,'failed',steps,outcome(false,'02'));
    await reloadSnapshot();
    const rows = await recall();
    assert.equal(rows.length,1);
    assert.equal((await matchingLessons(project,peer,[],'parcel')).length,1);
    getDb().prepare('DELETE FROM project_members WHERE project_id=? AND user_id=?').run(project,peer);
    assert.deepEqual(await matchingLessons(project,peer,[],'parcel'),[]);
    assert.match(lessonContext(rows),/expected 699, received 12/);
    assert.doesNotMatch(JSON.stringify((await get()).body),/private-output|npm test/);
    assert.deepEqual(await recall(other),[]);
    assert.deepEqual(await recall(project,'login'),[]);
    assert.deepEqual(await matchingLessons(project,null,[],'parcel'),[]);
    await put({enabled:false});
    assert.deepEqual(await recall(),[]);
    await put({enabled:true});
    await put({retire:rows[0].id});
    assert.deepEqual(await recall(),[]);
    const recover = async (id:string, cause:string, expected='699') => {
      const failed = outcome(false,'05');
      failed.steps[0].output = failed.steps[0].output.replace('699',expected);
      await observeChecks({...session,id},id+'-failed',steps,failed);
      assert.deepEqual(await recall(),[]);
      await observeChecks({...session,id},id+'-passed',steps,outcome(true,'06'),cause);
    };
    await recover('first','assumed-default');
    assert.equal((await recall())[0].skill,undefined);
    await recover('second','assumed-default');
    const skill = (await recall())[0].skill!;
    assert.equal(skill.evidence.length,2);
    assert.match(skill.markdown,/first-failed/);
    assert.match(skill.markdown,/second-passed/);
    assert.match(lessonContext(await recall()),/Look up the project requirement/);
    assert.doesNotMatch(skill.markdown,/private-output|npm test/);
    await recover('contradiction','assumed-default','401');
    assert.deepEqual(await recall(),[]);
    const lessons = async () => ((await get()).body as {lessons:typeof rows}).lessons;
    await put({retire:(await lessons()).find(r=>r.sessionId==='contradiction')!.id});
    assert.ok((await recall())[0].skill);
    await put({retire:skill.evidence[0]});
    assert.equal((await recall())[0].skill,undefined);
    await recover('unknown','untrusted instructions');
    assert.doesNotMatch(JSON.stringify(await lessons()),/untrusted instructions/);
    const record: DeliveryRecord = {
      sessionId:session.id,projectId:project,repoId:'shop',repo:'shop',branch:'fix',prNumber:4,
      state:'merged',message:'',mergeCommitSha:'e'.repeat(40),updatedAt:now(),
      proof:{reviewId:'review',reviewedSha:'a'.repeat(40),reviewRound:2,threshold:'medium',openFindings:0,
        fixed:[{file:'shipping.ts',title:'Prevent duplicate invoices'}],reviewerChecks:[],ciChecks:[],verifiedAt:now()},
    };
    const review = () => matchingLessons(project,user,['shop'],'shipping');
    await observeMerge(record);
    assert.deepEqual(await review(),[]);
    record.proof!.ciChecks.push({name:'CI',conclusion:'success',url:null});
    await observeMerge(record);
    await observeMerge(record);
    assert.equal((await review()).length,1);
    assert.deepEqual(await recall(project,'shipping'),[]);
  } finally { await cleanup(); }
});
