import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { requireTrue } from './journal.js';
import { submit } from './scanner.js';
import { git, command, remote, testArgs } from './worktree.js';

const base = git('.','rev-parse','HEAD');
requireTrue(git('.','branch','--show-current') === 'main' && !git('.','status','--porcelain') && remote('main') === base,'Require clean published main');
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
requireTrue(TEST_DATABASE_URL, 'Test database required');
mkdirSync('coverage',{recursive:true});
const path = resolve('coverage/lcov.info');
command('.', process.execPath,['node_modules/typescript/bin/tsc','--noEmit'],90000);
const report = command('.',process.execPath,testArgs(path),90000,{TEST_DATABASE_URL});
requireTrue(/^# skipped 0$/m.test(report) && /^# pass [1-9]\d*$/m.test(report),'Incomplete test results');
console.log(`Main ${base} · Sonar task ${submit('.','main',base,path)}`);
