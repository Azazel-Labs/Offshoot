#!/usr/bin/env node
// Entry point for both the GitHub Action and local runs.
//
//   node src/main.mjs --repository Klipper3d/klipper --out offshoot-site
//
// In an Action, options come from the action's inputs (INPUT_* variables). Locally they
// come from --flags, and the token from GITHUB_TOKEN, GH_TOKEN or `gh auth token`.

import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildReport } from './crawl.mjs';
import { GitHub } from './github.mjs';
import { renderBadge, renderHtml, renderMarkdown } from './render.mjs';

const inAction = process.env.GITHUB_ACTIONS === 'true';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const m = argv[i].match(/^--([\w-]+)(?:=(.*))?$/);
    if (!m) throw new Error(`Unexpected argument "${argv[i]}". Options look like --repository owner/name.`);
    args[m[1]] = m[2] ?? argv[++i];
  }
  return args;
}

function options(argv, env) {
  const args = parseArgs(argv);
  const get = (name, fallback) => {
    const value = args[name] ?? env[`INPUT_${name.toUpperCase()}`];
    return value === undefined || value === '' ? fallback : String(value).trim();
  };
  const int = (name, fallback) => {
    const n = Number(get(name, fallback));
    if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number, not "${get(name)}".`);
    return n;
  };
  const repository = get('repository', env.GITHUB_REPOSITORY);
  if (!repository || !/^[\w.-]+\/[\w.-]+$/.test(repository)) {
    throw new Error('Name the repository to scan as owner/name, with --repository or the repository input.');
  }
  return {
    repository,
    out: resolve(get('out', get('output-dir', 'offshoot-site'))),
    topic: get('topic', ''),
    maxForks: int('max-forks', 10000),
    maxDepth: int('max-depth', 3),
    maxCompare: int('max-compare', 500),
    top: int('top', 25),
  };
}

function token(env) {
  const t = env.INPUT_TOKEN || env.GITHUB_TOKEN || env.GH_TOKEN;
  if (t) return t;
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
  } catch {
    throw new Error('No GitHub token found. Set GITHUB_TOKEN, or sign in with `gh auth login`.');
  }
}

async function main() {
  const opts = options(process.argv.slice(2), process.env);
  const log = (msg) => console.error(msg);
  const gh = new GitHub({
    token: token(process.env),
    apiUrl: process.env.GITHUB_API_URL,
    graphqlUrl: process.env.GITHUB_GRAPHQL_URL,
    log,
  });

  const report = await buildReport(gh, { ...opts, log });
  const markdown = renderMarkdown(report, { top: opts.top });

  mkdirSync(opts.out, { recursive: true });
  writeFileSync(join(opts.out, 'forks.json'), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(opts.out, 'FORKS.md'), markdown);
  writeFileSync(join(opts.out, 'index.html'), renderHtml(report));
  writeFileSync(join(opts.out, 'badge.json'), `${JSON.stringify(renderBadge(report))}\n`);

  const c = report.counts;
  log(`Found ${c.distros} distros among ${c.scanned} forks of ${report.repository}. Wrote ${opts.out}.`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `distros=${c.distros}\ndir=${opts.out}\n`);
  }
}

main().catch((err) => {
  console.error(inAction ? `::error::${err.message}` : `offshoot: ${err.message}`);
  process.exitCode = 1;
});
