import { setTimeout as delay } from 'node:timers/promises';
import { Journal, requireTrue, Stop } from './journal.js';

export type Config = { repo: string; project: string; org: string; github: string; sonar: string };
export type Issue = { key: string; rule: string; component: string; message: string; line: number; type: string };
export type Analysis = { key: string; revision: string };
export type Pull = { number: number; state: string; draft: boolean; html_url: string; body: string;
  head: {sha: string; ref: string; repo: {full_name: string}}; base: {ref: string; sha: string} };

async function request<T>(url: URL, token: string, body?: object): Promise<T> {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, 'Content-Type':'application/json' },
    redirect: 'error', method: body ? 'POST' : 'GET', body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  requireTrue(response.ok, `${url.hostname} HTTP ${response.status}`);
  return await response.json() as T;
}

export function gate(expected: string, analysis: Analysis, status: string) {
  requireTrue(/^[a-f0-9]{40}$/.test(expected) && analysis.revision === expected && !!analysis.key,
    'Missing or stale Sonar revision');
  requireTrue(status === 'OK', 'Sonar quality gate did not pass');
}

export class Cloud {
  constructor(readonly config: Config) {}
  private sonar<T>(path: string, params: Record<string,string>) {
    const url = new URL(`/api/${path}`, 'https://sonarcloud.io');
    url.search = new URLSearchParams(params).toString();
    return request<T>(url, this.config.sonar);
  }
  private github<T>(suffix: string, body?: object) {
    const url = new URL(`/repos/${this.config.repo}${suffix}`, 'https://api.github.com');
    return request<T>(url, this.config.github, body);
  }
  async baseline(sha: string) {
    const repo = await this.github<{private:boolean;default_branch:string;permissions:{push:boolean}}>('');
    requireTrue(repo.private === false && repo.default_branch === 'main' && repo.permissions?.push,
      'Require a public repository with push access and main as default');
    const { component } = await this.sonar<{component:{organization:string;key:string}}>('components/show', {component:this.config.project});
    requireTrue(component?.organization === this.config.org && component.key === this.config.project, 'Sonar project mismatch');
    const current = await this.latest('main');
    return this.passing(sha, current);
  }
  async latest(branch: string) {
    const { analyses } = await this.sonar<{analyses:Analysis[]}>('project_analyses/search', { project:this.config.project, branch, ps:'1' });
    requireTrue(analyses?.[0]?.key, 'No Sonar analysis');
    return analyses[0];
  }
  async passing(sha: string, analysis: Analysis) {
    const { projectStatus } = await this.sonar<{projectStatus:{status:string}}>('qualitygates/project_status', { analysisId: analysis.key });
    gate(sha, analysis, projectStatus?.status);
    return { analysisId:analysis.key, revision:analysis.revision, gate:projectStatus.status };
  }
  async issues(branch: string, rule?: string) {
    const data = await this.sonar<{issues:Issue[];paging:{total:number}}>('issues/search', {
      componentKeys:this.config.project, branch, resolved:'false', ps:'500', ...(rule ? {rules:rule} : {}) });
    requireTrue(Array.isArray(data.issues) && data.paging?.total === data.issues.length, 'Incomplete Sonar issue list');
    return data.issues;
  }
  async verify(branch: string, sha: string, rule: string, paths: string[], taskId: string) {
    // A PR-only analysis is a new-code delta. It cannot prove an old issue was removed.
    for (let n = 0; n < 20; n++) {
      const {task} = await this.sonar<{task:{id:string;status:string;analysisId:string;componentKey:string}}>('ce/task',{id:taskId});
      requireTrue(task?.id === taskId && task.componentKey === this.config.project, 'Sonar task identity mismatch');
      if (task.status === 'PENDING' || task.status === 'IN_PROGRESS') { await delay(15000); continue; }
      requireTrue(task.status === 'SUCCESS' && task.analysisId, 'Sonar compute task failed');
      const {branches} = await this.sonar<{branches:{name:string;type:string}[]}>('project_branches/list',{project:this.config.project});
      const found = branches.find(b => b.name === branch);
      if (found) {
        requireTrue(found.type === 'LONG', 'Full branch analysis required');
        const snapshot = await this.latest(branch);
        if (snapshot.revision === sha) {
          requireTrue(snapshot.key === task.analysisId, 'Latest analysis does not match scanner task');
          const proof = await this.passing(sha, snapshot);
          const issues = await this.issues(branch, rule);
          requireTrue(!issues.some(i => paths.includes(i.component)), 'Defect family still present');
          for (const component of paths) {
            const file = await this.sonar<{component:{key:string}}>('components/show', {component, branch});
            requireTrue(file.component?.key === component, 'Sonar did not index target');
          }
          requireTrue((await this.latest(branch)).key === snapshot.key, 'Analysis changed during verification');
          return {...proof, taskId, branch};
        }
      }
      await delay(15000);
    }
    throw new Stop('Candidate analysis deadline exceeded');
  }
  async deliver(db: Journal, job: string, branch: string, sha: string, base: string, proof: string) {
    const query = new URLSearchParams({state:'all',head:`${this.config.repo.split('/')[0]}:${branch}`, base:'main'});
    const find = async () => {
      const list = await this.github<Pull[]>(`/pulls?${query}`);
      requireTrue(list.length <= 1, 'Multiple PRs for this family');
      return list[0];
    };
    const validate = (pr: Pull) => {
      requireTrue(pr?.head?.repo?.full_name === this.config.repo && pr.head.sha === sha && pr.head.ref === branch &&
        pr.base.ref === 'main' && pr.base.sha === base && pr.state === 'open' && pr.draft === false && pr.body?.includes(proof),
        'PR identity or proof mismatch');
      return { number:pr.number, url:pr.html_url, sha };
    };
    return db.effect(`${job}:pull`, async () => {
      const old = await find();
      if (old) return validate(old);
      return validate(await this.github<Pull>('/pulls', { title:`NightProof: repair ${job}`, base:'main', head:branch,
        body:`Human review required. No automatic merge.\n\nProof Certificate\n\n${proof}`, draft:false }));
    }, async () => { const old = await find(); return old && validate(old); });
  }
}
