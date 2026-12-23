# NightProof — Your Autonomous Overnight Engineering Crew

**Find once. Fix everywhere. Prove every change.**

NightProof is a Windows-compatible TypeScript repair worker for this repository's OrderFlow service. No credentials, sample shifts or claims of live success are bundled. Use only a personal public project you control. [Night Shift rules](https://www.wemakedevs.org/hackathons/nightshift/rules).

## Windows launch sequence

Run from the repository root in a dedicated PowerShell session. Use Node >=22.18 (tested locally with 26.15), npm, Git for Windows, Tirion on PATH with a funded working provider, and a disposable PostgreSQL database. Never enter tokens in chat, command arguments or a Git URL. These values last for the process only; after a reboot set them again. `.env.example` documents the names. Do not commit `.env` or `.nightproof`.

```powershell
npm.cmd ci --ignore-scripts --fetch-timeout=15000 --fetch-retries=1
if ($LASTEXITCODE) { throw 'Install failed' }
function Set-PrivateValue($name) {
  $value = Read-Host $name -AsSecureString
  [Environment]::SetEnvironmentVariable($name, [Net.NetworkCredential]::new('', $value).Password, 'Process')
}
$env:GITHUB_REPOSITORY = Read-Host 'GitHub owner/repo'
Set-PrivateValue GITHUB_TOKEN
Set-PrivateValue TEST_DATABASE_URL
$env:OMEGA_MODEL = 'openai:gpt-4o-mini'
Set-PrivateValue OPENAI_API_KEY
npm.cmd run check
if ($LASTEXITCODE) { throw 'Type check failed' }
npm.cmd test
if ($LASTEXITCODE) { throw 'Tests failed' }
```

Use a fine-grained GitHub token for this repository with Contents and Pull requests read/write. Authenticate Git separately with Git Credential Manager on first push. For PostgreSQL use the **direct** connection URI of an empty personal test database; the test role needs CREATE SCHEMA. Check there are **zero skips**. Omega uses the named vendor's credentials, independently of Tirion. The model above is an example; use an accessible `vendor:model` and its corresponding key. Provider and scanner calls require network access and can incur costs.

For a new empty remote only, configure Git identity locally, rename the initial branch to main, set origin to the public GitHub repository, review the staged files and push. No private tokens, logs, database contents or credentials belong in the commit.

```powershell
git config --local user.name (Read-Host 'Git author')
git config --local user.email (Read-Host 'GitHub email or noreply address')
git branch -m main
git remote add origin "https://github.com/$env:GITHUB_REPOSITORY.git"
git add -- .gitignore .env.example LICENSE README.md package.json package-lock.json tsconfig.json sonar-project.properties src test orderflow ui
git diff --cached --stat
git diff --cached --check
# After inspecting the staged change:
git commit -m "Build NightProof repair workflow and OrderFlow target"
if ($LASTEXITCODE) { throw 'Commit failed' }
git push -u origin main
```

Import the repository in **SonarQube Cloud EU** under your own organization during the event. Use build-based analysis (not simultaneous automatic analysis), the unchanged event gate, and main as the primary branch. The account needs organization membership, Browse, Execute Analysis and Vortex access. The project needs full long-lived branch analysis for `branch-nightproof-*` before first analysis. Check [branch setup](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/branch-analysis/branch-analysis-setup) and [plan availability](https://docs.sonarsource.com/sonarqube-cloud/administering-sonarcloud/managing-subscription/subscription-plans). PR deltas alone cannot establish removal of pre-existing findings. Do not substitute a main result for candidate proof.

```powershell
$env:SONAR_ORGANIZATION = Read-Host 'Sonar organization key'
$env:SONAR_PROJECT_KEY = Read-Host 'Sonar project key'
Set-PrivateValue SONAR_TOKEN
npm.cmd run analyze:main
if ($LASTEXITCODE) { throw 'Main analysis or gate failed; review in Sonar' }
$env:SONAR_TOKEN | tirion vortex setup --cloud eu --organization $env:SONAR_ORGANIZATION --project $env:SONAR_PROJECT_KEY
if ($LASTEXITCODE) { throw 'Vortex setup failed' }
tirion vortex status --json
npm.cmd run preflight
if ($LASTEXITCODE) { throw 'Do not launch until ready' }
npm.cmd run shift -- --event
```

`analyze:main` checks the clean published SHA, runs type checking and tests with LCOV, submits via the pinned SonarScanner for NPM and waits for the gate. Fix failures honestly with Tirion; never change the gate, suppress findings, omit coverage or insert artificial defects. Keep the terminal open, machine awake and network connected. The event mode requires room for six hours before 23:59 IST on 23 December 2026. Start well before 17:59 IST. A regular `npm.cmd run shift` outside the event is **not** event evidence. On restart use the same command, target, checkout and local `.nightproof` directory. Reload `.nightproof/index.html` for progress. `npm.cmd run report` regenerates the dashboard, `events.jsonl` and `morning.md` when the writer is stopped.

## Boundaries and evidence

- `src/omega.ts` runs native [Omega](https://github.com/future-agi/omega) workflows with synchronous checkpoint persistence ([39](https://docs.futureagi.com/docs/omega/cookbook/39-crash-safe-workflow/)), SDK role calls and file memory. The manager schedules recurring live scans with persisted progress, inspired by [41](https://docs.futureagi.com/docs/omega/cookbook/41-nightly-scheduled-agent/), not a simulated clock. [52](https://docs.futureagi.com/docs/omega/cookbook/52-supervise-cli-subagents/) informs the bounded command runner for headless Tirion. Packages use the published Future AGI scope only.
- Scout selects real eligible Sonar TypeScript code smells. Detective investigates the family; Engineer delegates editing only to Tirion. The initial policy restricts edits to OrderFlow app, schema and order logic with identical transpiled JS. Vortex must report clean task changes. Gatekeeper reviews independently after clean detached-worktree checks. Branch push is not approval. The manager checks scanner task, analysis, revision, unresolved family, gate and remote refs before a review-ready PR. No merge operation exists.
- SQLite WAL retains operation intents, receipts, checkpoints and timeline. Ambiguous writes with no verifiable receipt escalate rather than replay. Test fixtures use isolated temporary storage, not shift logs. Each successful proof is `.nightproof/<commit>.json`. Keep the entire directory private: it also holds worktrees, source context and model output. Publish only reviewed, redacted evidence. No eligible findings means no repairs, not a successful repair demonstration.
- `npm.cmd run orderflow` additionally needs `DATABASE_URL`. The Fastify demo binds to loopback by default and exposes `/openapi.json`, `/products`, `/orders`, `/orders/:id` and `/orders/:id/status`. It is not a public authenticated service.
- AI disclosure: built in Tirion with an OpenAI model, including implementation, research, tests and documentation. Tirion subagents contributed OrderFlow and the report renderer. Omega's configured model performs live reasoning; the headless Tirion worker is the sole autonomous patch author. Record actual providers, versions and human changes with submission evidence.

For the ≤3 minute demo show actual Tirion work, a real finding and active Omega workflow, abrupt termination and resumed checkpoints, then exact-SHA checks, PR and briefing. Distinguish automated crash tests from live recovery. Include the public repo, main gate link, real unattended log and feedback form. Never publish tokens or fabricate missing results.
