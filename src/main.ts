import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Pool } from 'pg';
import { createProviderFromModel } from '@future-agi/omega-core';
import { Cloud } from './cloud.js';
import { cycle } from './crew.js';
import { Journal, requireTrue, Stop } from './journal.js';
import { command, git, remote } from './worktree.js';

const duration = 6 * 3600000;
const deadline = Date.parse('2026-12-23T23:59:00+05:30');
const directory = resolve('.nightproof');

async function preflight() {
  const env = process.env;
  const problems: string[] = [];
  for (const key of ['GITHUB_REPOSITORY','GITHUB_TOKEN','SONAR_TOKEN','SONAR_PROJECT_KEY','SONAR_ORGANIZATION','OMEGA_MODEL','TEST_DATABASE_URL']) {
    if (!env[key]?.trim()) problems.push(`${key} missing`);
  }
  const repo = env.GITHUB_REPOSITORY ?? '';
  if (repo && !/^[\w-]+\/[\w.-]+$/.test(repo)) problems.push('Invalid repository');
  try {
    requireTrue(git('.','branch','--show-current') === 'main' && !git('.','status','--porcelain'), 'Not clean main');
    git('.','var','GIT_AUTHOR_IDENT');
    git('.','var','GIT_COMMITTER_IDENT');
    git('.','rev-parse','HEAD');
  } catch { problems.push('Require a clean committed main checkout with Git identity'); }
  try {
    const origin = git('.','remote','get-url','--push','--all','origin').replace(/\.git$/,'');
    requireTrue(repo && [`https://github.com/${repo}`,`git@github.com:${repo}`].includes(origin), 'Unexpected origin');
    requireTrue(git('.','remote','get-url','origin').replace(/\.git$/,'') === origin,'Mismatched fetch URL');
  } catch { problems.push('origin missing or does not match repository'); }
  try {
    const status = JSON.parse(command('.','tirion',['vortex','status','--json'],12000)).data;
    requireTrue(status.phase === 'ready' && status.available_tools?.includes('vortex_analyze_changes') &&
      Object.values(status.binding ?? {}).includes(env.SONAR_PROJECT_KEY), 'Project not bound');
  } catch { problems.push('Tirion Vortex not ready for the project'); }
  if (env.OMEGA_MODEL) {
    try { createProviderFromModel(env.OMEGA_MODEL); } catch { problems.push('Omega provider configuration invalid'); }
  }
  requireTrue(!problems.length, problems.join('; '));
  const cloud = new Cloud({repo, github:env.GITHUB_TOKEN!, sonar:env.SONAR_TOKEN!, project:env.SONAR_PROJECT_KEY!, org:env.SONAR_ORGANIZATION!});
  const base = git('.','rev-parse','HEAD');
  requireTrue(remote('main') === base,'Local main is not remote main');
  const baseline = await cloud.baseline(base);
  const issues = await cloud.issues('main');
  const pool = new Pool({connectionString:env.TEST_DATABASE_URL,connectionTimeoutMillis:5000, statement_timeout:5000});
  try { await pool.query('SELECT 1'); } finally { await pool.end(); }
  console.log(`Main ${base} · Sonar ${baseline.analysisId} OK · ${issues.length} open findings`);
  return {cloud,base};
}

type Shift = { id:string; base:string; repo:string; project:string; tick:number; activeMs:number; errors:number };
async function run(db: Journal, cloud: Cloud, base: string) {
  const {repo,project} = cloud.config;
  const saved = db.get<Shift>('shift');
  const state = saved ?? { id:randomUUID(),repo,project,base,tick:0,activeMs:0,errors:0 };
  requireTrue(state.base === base && state.repo === repo && state.project === project, 'Shift target changed');
  requireTrue(state.errors < 3, 'Circuit open: inspect the last three scan failures');
  const event = process.argv.includes('--event');
  if (event) requireTrue(Date.now() >= Date.parse('2026-12-17T00:01:00+05:30') && Date.now()+duration-state.activeMs <= deadline,
    'Six unattended hours do not fit inside the hackathon');
  db.record(state.id,saved ? 'recovered':'started',db.get<{id:string}>('active')?.id ?? '',
    `main ${base} · ${state.activeMs} ms previously recorded · ${event?'event':'regular'} shift`, {shift:state});
  // Only account for live intervals in this process. No downtime credit on resume.
  while (state.activeMs < duration) {
    const start = performance.now();
    if (event) requireTrue(Date.now() < deadline,'Hackathon deadline reached');
    try {
      await cycle(db,cloud,state.id,state.tick,base);
      state.errors = 0;
    } catch (error) {
      state.errors++;
      db.record(state.id,'escalated',`${state.id}-${state.tick}`,error instanceof Stop ? error.message : 'Scan failed; integration error');
    }
    state.tick++;
    db.set('shift',state);
    requireTrue(state.errors < 3,'Circuit open after three failed scans');
    const pause = Math.min(300000, duration-state.activeMs);
    await wait(pause);
    state.activeMs += Math.floor(performance.now()-start);
    db.record(state.id,'heartbeat','',`${state.tick} scans attempted · ${state.activeMs} ms elapsed`,{shift:state});
  }
  if (event) requireTrue(Date.now() <= deadline,'Shift overran the event window');
  db.record(state.id,'finished','',`Elapsed ${state.activeMs} ms, ${state.tick} cycles; review outcomes separately`,{shift:null});
}

async function main() {
  const mode = process.argv[2];
  requireTrue(['shift','preflight','report'].includes(mode),'Expected shift, preflight or report');
  const live = mode === 'report' ? undefined : await preflight();
  if (mode === 'preflight') return;
  const journal = new Journal(directory);
  try {
    journal.export();
    if (live) await run(journal,live.cloud,live.base);
  } finally { journal.close(); }
}
main().catch(error => {
  console.error(error instanceof Stop ? error.message : 'NightProof stopped; unexpected runtime failure (details withheld)');
  process.exitCode = 1;
});
