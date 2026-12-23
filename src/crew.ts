import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { Cloud, type Issue } from './cloud.js';
import { submit, taskReceipt } from './scanner.js';
import { Journal, requireTrue, Stop } from './journal.js';
import { consult, workflow } from './omega.js';
import { allowed, git, hash, independentlyTest, remote, repair } from './worktree.js';

export function families(issues: Issue[], project: string) {
  const groups = new Map<string, Issue[]>();
  for (const item of issues) {
    if (!item.component.startsWith(`${project}:`) || !allowed.has(item.component.slice(project.length+1))) continue;
    if (item.type !== 'CODE_SMELL' || !/^typescript:S\d+$/.test(item.rule) || !item.key) continue;
    const group = groups.get(item.rule) ?? [];
    group.push(item);
    groups.set(item.rule, group);
  }
  return groups;
}
type Job = {id:string; base:string; rule:string; family:Issue[]};
type Candidate = Awaited<ReturnType<typeof repair>>;
type Tests = ReturnType<typeof independentlyTest>;

export async function cycle(db: Journal, cloud: Cloud, shift: string, tick: number, base: string) {
  const { project, repo } = cloud.config;
  let current = db.get<Job>('active');
  if (!current) {
    const scan = `${shift}-${tick}`;
    await workflow(db,shift,scan,[{ name:'scout', execute:async () => {
      requireTrue(remote('main') === base, 'Main moved; restart from reviewed baseline');
      const snapshot = await cloud.latest('main');
      await cloud.passing(base, snapshot);
      const issues = await cloud.issues('main');
      requireTrue((await cloud.latest('main')).key === snapshot.key, 'Main analysis changed');
      const choices = [...families(issues, project)].map(([rule,family]) => ({
        rule, family, base, id:hash([repo,project,base,rule].join(':')).slice(0,20)
      })).filter(j => !db.get(`${j.id}:terminal`));
      const rule = await consult(db,shift,scan,'Scout',choices.map(c => ({rule:c.rule, count:c.family.length, sample:c.family[0].message})));
      const selected = choices.find(c => c.rule === rule);
      requireTrue(selected || rule === 'SKIP', 'Scout returned an unknown family');
      if (selected) db.set('active',selected);
      return `${issues.length} open findings, ${choices.length} eligible families, selected ${rule} · analysis ${snapshot.key}`;
    }}]);
    current = db.get<Job>('active');
  }
  if (!current) return;
  const {family,id,rule} = current;
  requireTrue(current.base === base, 'Active job baseline changed');
  const files = [...new Set(family.map(i => i.component.slice(project.length+1)))];
  const branch = `branch-nightproof-${id}`;
  const candidate = () => db.get<Candidate>(`${id}:candidate`)!;
  const checks = () => db.get<Tests>(`${id}:checks`)!;
  try {
    await workflow(db,shift,id,[
      { name:'detective', execute:async () => {
        const sources = [...allowed].map(file => ({file,code:git('.', 'show',`${base}:${file}`)}));
        const plan = await consult(db,shift,id,'Detective',{family,sources});
        requireTrue(plan !== 'SKIP','Detective requested human review');
        return `${rule} · ${family.map(i => i.key).join(', ')} · ${files.join(', ')}`;
      }},
      { name:'engineer', execute:async () => {
        const plan = await consult(db,shift,id,'Engineer',{family,plan:db.get(`${id}:agent:Detective`)});
        requireTrue(plan !== 'SKIP','Engineer declined unsafe work');
        const result = await repair(db,id,base,files,family,plan);
        db.set(`${id}:candidate`,result);
        return `Tirion ${result.receipt.run} · ${result.commit} · Vortex clean`;
      }},
      { name:'gatekeeper', execute:async () => {
        const {commit} = candidate();
        const tests = independentlyTest(db,id,commit);
        const patch = git('.', 'diff',base,commit);
        const verdict = await consult(db,shift,id,'Gatekeeper',{family,patch,tests});
        requireTrue(verdict === 'APPROVE','Independent review rejected candidate');
        db.set(`${id}:checks`,tests);
        return `Independent checks passed for ${commit}`;
      }},
      { name:'push', execute:async () => {
        const {commit} = candidate();
        requireTrue(remote('main') === base, 'Base moved before push');
        const pushed = await db.effect(`${id}:push`, async () => {
          requireTrue(!remote(branch), 'Remote branch already exists');
          git('.', 'push','origin',`${commit}:refs/heads/${branch}`);
          return remote(branch);
        }, async () => remote(branch));
        requireTrue(pushed === commit, 'Remote branch conflict');
        return `${branch} · ${commit}`;
      }},
      { name:'verified', execute:async () => {
        const {commit,receipt} = candidate();
        const dir = join(db.dir, `verify-${id}`);
        const coverage = join(db.dir, `${commit}.lcov`);
        requireTrue(checks()[1]?.coverageHash === hash(readFileSync(coverage,'utf8')), 'Coverage mismatch');
        const task = await db.effect(`${id}:scan`, async () => submit(dir,branch,commit,coverage), async () => taskReceipt(dir));
        const sonar = await cloud.verify(branch,commit,rule,files.map(file => `${project}:${file}`),task);
        const proof = { repo, project, base, commit, rule, issues:family.map(i=>i.key), tests:checks(), sonar,
          tirion:receipt, at:new Date().toISOString() };
        db.artifact(`${commit}.json`,JSON.stringify(proof,null,2));
        db.set(`${id}:proof`,proof);
        return `${commit} · Sonar ${sonar.analysisId} OK · ${rule} absent in affected files`;
      }},
      { name:'ready', execute:async () => {
        const {commit} = candidate();
        const proof = db.get<{commit:string;sonar:{analysisId:string}}>(`${id}:proof`);
        requireTrue(proof?.commit === commit && checks().length === 2 && checks().every(t=>t.sha === commit),'Incomplete proof');
        const latest = await cloud.latest(branch);
        requireTrue(latest.key === proof.sonar.analysisId, 'Stale proof');
        await cloud.passing(commit,latest);
        await cloud.baseline(base);
        requireTrue(remote('main') === base && remote(branch) === commit, 'Refs moved before delivery');
        const pull = await cloud.deliver(db,id,branch,commit,base,JSON.stringify(proof));
        return `PR #${pull.number} · ${pull.url} · ${pull.sha}`;
      }}
    ]);
    db.set(`${id}:terminal`, 'ready');
  } catch (error) {
    const reason = error instanceof Stop ? error.message : 'Unexpected integration failure; inspect locally';
    const status = db.get(`${id}:tirion`) && !db.get(`${id}:proof`) ? 'rejected' : 'escalated';
    db.record(shift,status,id,reason,{[`${id}:terminal`]:status,active:null});
    return;
  }
  db.set('active',null);
}
