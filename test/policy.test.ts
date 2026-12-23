import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Cloud, gate } from '../src/cloud.js';
import { families } from '../src/crew.js';
import { Journal } from '../src/journal.js';
import { validatePatch, vortex } from '../src/worktree.js';

const sha = 'a'.repeat(40);
const base = 'b'.repeat(40);
const config = {repo:'owner/repo',project:'orders',org:'owner',sonar:'',github:''};
const cloud = new Cloud(config);

test('Sonar gate cannot be borrowed from main, missing, stale or non-OK', () => {
  const scan = {revision:sha,key:'analysis'};
  gate(sha,scan,'OK');
  for (const state of ['ERROR','WARN','NONE','PENDING','']) assert.throws(()=>gate(sha,scan,state));
  assert.throws(()=>gate(base,scan,'OK'));
  assert.throws(()=>gate(sha,{...scan,key:''},'OK'));
});

test('Vortex requires clean complete task coverage, not just successful CLI exit', () => {
  const analysis = {scope:'task_changes', change_status:'clean', findings:0, analyzed_file_count:2};
  const check = (override: Partial<typeof analysis>) => vortex({exit_classification:'success',vortex:{phase:'ready',analysis:{...analysis,...override}}},2);
  check({});
  for (const invalid of [{scope:'files'},{change_status:'partial'},{findings:1},{analyzed_file_count:1}]) assert.throws(()=>check(invalid));
  assert.throws(()=>vortex({exit_classification:'success'},1));
});

test('same rule across OrderFlow modules forms one family; tests, security and unrelated projects excluded', () => {
  const issue = {key:'1',rule:'typescript:S1234',component:'orders:orderflow/orders.ts',line:2,type:'CODE_SMELL',message:'test input'};
  const found = families([issue,{...issue,key:'2',component:'orders:orderflow/app.ts'},
    {...issue,component:'orders:orderflow/app.test.ts'},{...issue,component:'other:orderflow/app.ts'},
    {...issue,type:'VULNERABILITY'}],'orders');
  assert.deepEqual(found.get(issue.rule)?.map(i=>i.key),['1','2']);
});

test('automatic patch policy rejects suppression and changes to money arithmetic', () => {
  const before = 'const total: number = price * quantity;';
  validatePatch(before,'const total = price * quantity;');
  assert.throws(()=>validatePatch(before,before+' // NOSONAR'));
  assert.throws(()=>validatePatch(before,'const total = price + quantity;'));
});

test('a lost creation response is reconciled by branch, never POSTed twice', async t => {
  const dir = mkdtempSync(join(tmpdir(),'nightproof-pr-'));
  const db = new Journal(dir);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  let posts = 0;
  const pull = {number:1,head:{sha,ref:'branch',repo:{full_name:config.repo}},base:{ref:'main',sha:base},state:'open',draft:false,body:'proof'};
  t.mock.method(globalThis,'fetch',async (_url:URL, options:RequestInit) => {
    if (options.method === 'POST') { posts++; throw new Error('lost acknowledgement'); }
    return Response.json(posts ? [pull] : []);
  });
  const deliver = () => cloud.deliver(db,'job','branch',sha,base,'proof');
  await assert.rejects(deliver,/lost acknowledgement/);
  assert.equal((await deliver()).sha,sha);
  await deliver();
  assert.equal(posts,1);
  await assert.rejects(cloud.deliver(db,'other','branch',base,base,'proof'), /mismatch/);
  assert.equal(posts,1);
});

test('full branch verification binds CE task, analysis, revision, file and issue absence',async t => {
  const responses: Record<string,unknown> = {
    '/api/ce/task':{task:{id:'task',componentKey:'orders',status:'SUCCESS',analysisId:'analysis'}},
    '/api/project_branches/list':{branches:[{name:'branch',type:'LONG'}]},
    '/api/project_analyses/search':{analyses:[{key:'analysis',revision:sha}]},
    '/api/qualitygates/project_status':{projectStatus:{status:'OK'}},
    '/api/issues/search':{issues:[],paging:{total:0}},
    '/api/components/show':{component:{key:'orders:file'}}
  };
  t.mock.method(globalThis,'fetch',async (url:URL) => Response.json(responses[url.pathname]));
  const verify = () => cloud.verify('branch',sha,'rule',['orders:file'],'task');
  assert.equal((await verify()).revision,sha);
  responses['/api/issues/search'] = {issues:[{component:'orders:file'}],paging:{total:1}};
  await assert.rejects(verify,/still present/);
  responses['/api/issues/search'] = {issues:[],paging:{total:1}};
  await assert.rejects(verify,/Incomplete/);
  responses['/api/project_branches/list'] = {branches:[{name:'branch',type:'SHORT'}]};
  await assert.rejects(verify,/Full branch/);
});
