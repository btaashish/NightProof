import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { command, git } from './worktree.js';
import { requireTrue } from './journal.js';

export function taskReceipt(dir: string) {
  const data = readFileSync(join(dir,'.scannerwork','report-task.txt'),'utf8');
  const id = /^ceTaskId=([\w-]+)$/m.exec(data)?.[1];
  requireTrue(id && /^projectKey=(.+)$/m.exec(data)?.[1] === process.env.SONAR_PROJECT_KEY,'Invalid scanner receipt');
  return id;
}
export function submit(dir: string, branch: string, sha: string, coverage: string) {
  const {SONAR_TOKEN,SONAR_PROJECT_KEY,SONAR_ORGANIZATION} = process.env;
  requireTrue(SONAR_TOKEN && SONAR_PROJECT_KEY && SONAR_ORGANIZATION,'Sonar credentials missing');
  requireTrue(git(dir,'rev-parse','HEAD') === sha && !git(dir,'status','--porcelain'),'Dirty or stale scanner checkout');
  const args = [resolve('node_modules/@sonar/scan/bin/sonar-scanner.js'),
    '-Dsonar.host.url=https://sonarcloud.io',`-Dsonar.organization=${SONAR_ORGANIZATION}`,`-Dsonar.projectKey=${SONAR_PROJECT_KEY}`,
    `-Dsonar.javascript.lcov.reportPaths=${coverage}`];
  if (branch !== 'main') args.push(`-Dsonar.branch.name=${branch}`, '-Dsonar.branch.target=main');
  else args.push('-Dsonar.qualitygate.wait=true');
  command(dir,process.execPath,args,360000,{SONAR_TOKEN});
  return taskReceipt(dir);
}
