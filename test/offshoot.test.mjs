import assert from 'node:assert/strict';
import { test } from 'node:test';
import { certifyForks, recentRuleKeys } from '../src/certify.mjs';
import { countBuiltOn, defaultTopic } from '../src/crawl.mjs';
import { parseDistro } from '../src/distro.mjs';
import { findOffshootUses, parsePolicy, refVersion, rulesKey, satisfies } from '../src/policy.mjs';
import { ago, compareLinks, renderForkBadges, renderHtml, renderMarkdown } from '../src/render.mjs';
import { activity, isTouched, scoreFork, status } from '../src/score.mjs';

const NOW = Date.parse('2026-12-12T00:00:00Z');
const daysAgo = (n) => new Date(NOW - n * 86_400_000).toISOString();

const fork = (over = {}) => ({
  fullName: 'someone/app',
  url: 'https://github.com/someone/app',
  description: null,
  stars: 0,
  forks: 0,
  downloads: 0,
  releases: 0,
  topics: [],
  distro: null,
  archived: false,
  createdAt: daysAgo(400),
  pushedAt: daysAgo(5),
  branch: 'main',
  depth: 1,
  parent: 'upstream/app',
  compare: { ahead: 10, behind: 2, branch: 'main' },
  ...over,
});

test('DISTRO.md front matter gives name, tagline, audience and tracking', () => {
  const d = parseDistro('---\nname: "App for Photographers"\ntagline: RAW previews.\nfor: Photographers\ntracks: main, weekly\n---\n\n# Ignored\n');
  assert.deepEqual(d, { name: 'App for Photographers', tagline: 'RAW previews.', audience: 'Photographers', tracks: 'main, weekly' });
});

test('DISTRO.md without front matter uses the first heading and paragraph', () => {
  const d = parseDistro('﻿# App CNC\n\n![logo](x.png)\n\nApp with **CNC** support, see [docs](https://x).\n\nMore.');
  assert.equal(d.name, 'App CNC');
  assert.equal(d.tagline, 'App with CNC support, see docs.');
});

test('a missing or empty DISTRO.md is no declaration', () => {
  assert.equal(parseDistro(undefined), null);
  assert.equal(parseDistro('  \n'), null);
});

test('the default topic is the repository name plus -distro', () => {
  assert.equal(defaultTopic('Azazel-Labs/Hoard'), 'hoard-distro');
  assert.equal(defaultTopic('a/My.Cool_App'), 'my-cool-app-distro');
});

test('a fork never pushed to is untouched', () => {
  assert.equal(isTouched({ createdAt: '2026-11-20T22:55:39Z', pushedAt: '2026-11-20T19:59:40Z' }), false);
  assert.equal(isTouched({ createdAt: '2026-12-02T03:27:30Z', pushedAt: '2026-12-02T18:48:55Z' }), true);
});

test('activity is full for a month, then halves every 180 days, never below a quarter', () => {
  assert.equal(activity(daysAgo(10), NOW), 1);
  assert.ok(Math.abs(activity(daysAgo(210), NOW) - 0.625) < 1e-9);
  assert.ok(activity(daysAgo(5000), NOW) >= 0.25);
});

test('downloads and forks outrank stars, and recent work outranks old', () => {
  const used = scoreFork(fork({ downloads: 500, forks: 10 }), NOW, 'app-distro').score;
  const starred = scoreFork(fork({ stars: 500 }), NOW, 'app-distro').score;
  const stale = scoreFork(fork({ downloads: 500, forks: 10, pushedAt: daysAgo(900) }), NOW, 'app-distro').score;
  assert.ok(used > starred, `${used} > ${starred}`);
  assert.ok(used > stale, `${used} > ${stale}`);
});

test('declaring a fork as a distro adds to its score', () => {
  const plain = scoreFork(fork(), NOW, 'app-distro');
  const tagged = scoreFork(fork({ topics: ['app-distro'] }), NOW, 'app-distro');
  assert.equal(tagged.parts.declared, 2);
  assert.ok(tagged.score > plain.score);
});

test('status follows the last push', () => {
  assert.equal(status(fork(), NOW), 'active');
  assert.equal(status(fork({ pushedAt: daysAgo(200) }), NOW), 'quiet');
  assert.equal(status(fork({ pushedAt: daysAgo(800) }), NOW), 'dormant');
  assert.equal(status(fork({ archived: true }), NOW), 'archived');
});

test('relative times read naturally', () => {
  assert.equal(ago(daysAgo(0.5), NOW), 'today');
  assert.equal(ago(daysAgo(3), NOW), '3 days ago');
  assert.equal(ago(daysAgo(21), NOW), '3 weeks ago');
  assert.equal(ago(daysAgo(400), NOW), '13 months ago');
});

function report(distros) {
  return {
    repository: 'upstream/app',
    url: 'https://github.com/upstream/app',
    branch: 'main',
    topic: 'app-distro',
    generatedAt: new Date(NOW).toISOString(),
    counts: { scanned: 3, truncated: false, untouched: 1, mirrors: 1, notCompared: 0, distros: distros.length },
    distros,
    unknown: [],
    related: [],
  };
}

test('markdown escapes table-breaking text and names the branch with the work', () => {
  const d = { ...fork({ description: 'Pipes | and <tags>', compare: { ahead: 3, behind: 1, branch: 'eddy' } }), rank: 1, ...scoreFork(fork(), NOW, 'x') };
  const md = renderMarkdown(report([d]));
  assert.match(md, /Pipes \\\| and &lt;tags&gt;/);
  assert.match(md, /\(`eddy`\)/);
  assert.match(md, /3 forks scanned · 1 carries its own changes · 1 only mirrors upstream · 1 was never pushed to/);
});

test('the page escapes fork-supplied text', () => {
  const d = { ...fork({ distro: { name: '<script>alert(1)</script>', tagline: null, audience: null, tracks: null } }), rank: 1, status: 'active', ...scoreFork(fork(), NOW, 'x') };
  const html = renderHtml(report([d]));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('an empty network says so', () => {
  assert.match(renderMarkdown(report([])), /No fork carries commits of its own yet/);
});

test('downloads of old releases count for less than current ones', () => {
  const current = scoreFork(fork({ downloads: 3000, releaseDownloads: [{ publishedAt: daysAgo(20), downloads: 3000 }] }), NOW, 'x');
  const old = scoreFork(fork({ downloads: 3000, releaseDownloads: [{ publishedAt: daysAgo(1500), downloads: 3000 }] }), NOW, 'x');
  assert.ok(current.parts.reach > old.parts.reach, `${current.parts.reach} > ${old.parts.reach}`);
});

// --- Policy and certification ---------------------------------------------------------

test('a policy fills in defaults and rejects unknown rules', () => {
  const p = parsePolicy('{"rules":{"offshoot":">=0.1.0 <1.0.0","licenses":["MIT-0"]}}');
  assert.equal(p.listing, 'certified');
  assert.equal(p.rules.runWithinDays, 30);
  assert.equal(p.rules.excludeDescendants, false);
  assert.equal(parsePolicy(''), null);
  assert.throws(() => parsePolicy('{"rules":{"maxStars":3}}'), /unknown rule, "maxStars"/);
  assert.throws(() => parsePolicy('{"rules":{"offshoot":"latest"}}'), /isn't a comparison/);
  assert.throws(() => parsePolicy('{nope'), /isn't valid JSON/);
});

test('the same rules match whatever their order', () => {
  const a = parsePolicy('{"rules":{"licenses":["MIT-0"],"offshoot":">=0.1.0"}}');
  const b = parsePolicy('{"listing":"all","rules":{"offshoot":">=0.1.0","licenses":["MIT-0"]}}');
  assert.equal(rulesKey(a.rules), rulesKey(b.rules));
  assert.notEqual(rulesKey(a.rules), rulesKey(parsePolicy('{"rules":{"offshoot":">=0.2.0","licenses":["MIT-0"]}}').rules));
});

test('version ranges', () => {
  assert.ok(satisfies('0.1.0', '>=0.1.0 <1.0.0'));
  assert.ok(satisfies('0.9.12', '>=0.1.0 <1.0.0'));
  assert.ok(!satisfies('1.0.0', '>=0.1.0 <1.0.0'));
  assert.ok(!satisfies('1.0.0-rc.1', '>=1.0.0'));
  assert.ok(satisfies('v2.3.4', '=2.3.4'));
});

test('only a release pin counts as a version of Offshoot', () => {
  const sha = 'a'.repeat(40);
  const uses = findOffshootUses([
    { file: 'distros.yml', text: `steps:\n  - uses: Azazel-Labs/Offshoot@v0.2.0\n  - uses: azazel-labs/offshoot@main # moves\n      uses: "Azazel-Labs/Offshoot@${sha}"\n  - uses: someone/Offshoot-fork@v9.9.9` },
  ]);
  assert.deepEqual(uses.map((u) => u.ref), ['v0.2.0', 'main', sha]);
  const tags = new Map([[sha, '0.1.3']]);
  assert.equal(refVersion('v0.2.0', tags), '0.2.0');
  assert.equal(refVersion('main', tags), null);
  assert.equal(refVersion(sha, tags), '0.1.3');
  assert.equal(refVersion('b'.repeat(40), tags), null);
});

const POLICY = '{"rules":{"offshoot":">=0.1.0 <1.0.0","licenses":["MIT-0"],"runWithinDays":30}}';
const WORKFLOW = 'jobs:\n  list:\n    steps:\n      - uses: Azazel-Labs/Offshoot@v0.1.0\n';

// A stand-in for GitHub that answers the certification queries from a table of forks.
function fakeGitHub(repos, runs = {}) {
  return {
    async rest(path) {
      if (path.includes('/tags')) return [{ name: 'v0.1.0', commit: { sha: 'c'.repeat(40) } }];
      const m = path.match(/^\/repos\/([^/]+\/[^/]+)\/actions\/workflows\/([^/]+)\/runs/);
      if (m) return { workflow_runs: runs[m[1]] ? [{ id: 7, updated_at: runs[m[1]], head_sha: 'old' }] : [] };
      const j = path.match(/^\/repos\/([^/]+\/[^/]+)\/actions\/runs\/7\/jobs/);
      if (j) {
        const r = repos[j[1]] ?? {};
        const step = { name: r.stepName ?? 'Run Azazel-Labs/Offshoot@v0.1.0', conclusion: r.stepConclusion ?? 'success' };
        return { jobs: [{ completed_at: runs[j[1]], steps: [{ name: 'Set up job', conclusion: 'success' }, step] }] };
      }
      const c = path.match(/^\/repos\/([^/]+\/[^/]+)\/contents\/.+\?ref=(\w+)$/);
      if (c) return { content: Buffer.from(repos[c[1]]?.ranWorkflow ?? repos[c[1]]?.workflow ?? WORKFLOW).toString('base64') };
      throw new Error(`unexpected ${path}`);
    },
    async graphql(query) {
      const data = {};
      for (const [, alias, owner, name] of query.matchAll(/(r\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\)/g)) {
        const r = repos[`${owner}/${name}`] ?? {};
        data[alias] = {
          licenseInfo: { spdxId: r.license ?? 'MIT-0' },
          policyFile: r.policy === undefined ? { text: POLICY } : r.policy && { text: r.policy },
          distroFile: r.distro === undefined ? { text: '---\nname: Good\ntagline: A good fork.\n---' } : r.distro && { text: r.distro },
          workflows: { entries: [{ name: 'distros.yml', object: { text: r.workflow ?? WORKFLOW } }] },
        };
      }
      return data;
    },
  };
}

const candidate = (fullName, parent = 'up/app') => ({ fullName, parent, compare: { branch: 'main', ahead: 3, behind: 1 } });

test('forks are certified only when they keep every rule', async () => {
  const forks = [
    candidate('good/app'),
    candidate('nolicense/app'),
    candidate('changed/app'),
    candidate('unpinned/app'),
    candidate('stale/app'),
    candidate('nodistro/app'),
    candidate('ranbefore/app'),
    candidate('skipped/app'),
    candidate('named/app'),
    candidate('deployfailed/app'),
  ];
  const gh = fakeGitHub(
    {
      'nolicense/app': { license: 'GPL-3.0' },
      'changed/app': { policy: '{"rules":{"offshoot":">=0.0.1","licenses":["MIT-0"],"runWithinDays":30}}' },
      'unpinned/app': { workflow: '      - uses: Azazel-Labs/Offshoot@main\n' },
      'nodistro/app': { distro: null },
      'ranbefore/app': { ranWorkflow: 'jobs:\n  build:\n    steps:\n      - run: make\n' },
      'skipped/app': { stepConclusion: 'skipped' },
      'named/app': { workflow: '      - name: List distros\n        uses: Azazel-Labs/Offshoot@v0.1.0\n', stepName: 'List distros' },
      'deployfailed/app': {},
    },
    {
      'good/app': daysAgo(2), 'nolicense/app': daysAgo(2), 'changed/app': daysAgo(2), 'unpinned/app': daysAgo(2), 'stale/app': daysAgo(45),
      'nodistro/app': daysAgo(1), 'ranbefore/app': daysAgo(1), 'skipped/app': daysAgo(1), 'named/app': daysAgo(1), 'deployfailed/app': daysAgo(1),
    },
  );
  await certifyForks(gh, forks, { policy: parsePolicy(POLICY), network: new Map(), now: NOW, log: () => {} });
  const codes = Object.fromEntries(forks.map((f) => [f.fullName, f.certification.reasons.map((r) => r.code)]));
  assert.deepEqual(codes, {
    'good/app': [],
    'nolicense/app': ['license'],
    'changed/app': ['policy-changed'],
    'unpinned/app': ['offshoot-unpinned'],
    'stale/app': ['offshoot-stale'],
    'nodistro/app': ['distro-missing'],
    'ranbefore/app': ['offshoot-stale'],
    'skipped/app': ['offshoot-stale'],
    'named/app': [],
    'deployfailed/app': [],
  });
  assert.equal(forks[0].certification.offshoot.version, '0.1.0');
  assert.equal(forks[0].distro.name, 'Good');
});

test('a fork of a fork that breaks the rules can be left out with it', async () => {
  const policy = parsePolicy('{"rules":{"licenses":["MIT-0"],"excludeDescendants":true}}');
  const text = '{"rules":{"licenses":["MIT-0"],"excludeDescendants":true}}';
  const forks = [candidate('bad/app'), candidate('child/app', 'bad/app'), candidate('grandchild/app', 'child/app')];
  const gh = fakeGitHub({ 'bad/app': { license: 'GPL-3.0', policy: text }, 'child/app': { policy: text }, 'grandchild/app': { policy: text } });
  const network = new Map([['bad/app', 'up/app'], ['child/app', 'bad/app'], ['grandchild/app', 'child/app']]);
  await certifyForks(gh, forks, { policy, network, now: NOW, log: () => {} });
  assert.deepEqual(forks.map((f) => f.certification.certified), [false, false, false]);
  assert.equal(forks[2].certification.reasons[0].text, 'It was forked from bad/app, which breaks the rules.');
});

test('every checked fork gets a badge from upstream, saying why when it is left out', () => {
  const good = { ...fork({ fullName: 'Good/App' }), rank: 1, status: 'active', ...scoreFork(fork(), NOW, 'x'), certification: { certified: true, reasons: [], offshoot: { version: '0.1.0' } } };
  const r = {
    ...report([good]),
    policy: parsePolicy(POLICY),
    excluded: [{ fullName: 'bad/app', url: 'https://github.com/bad/app', reasons: [{ code: 'license', short: 'license', text: 'Its license is wrong.' }] }],
  };
  r.counts.excluded = 1;
  assert.deepEqual(renderForkBadges(r), [
    { path: 'badges/good/app.json', badge: { schemaVersion: 1, label: 'app distro', message: 'certified · #1', color: 'brightgreen' } },
    { path: 'badges/bad/app.json', badge: { schemaVersion: 1, label: 'app distro', message: 'not listed · license', color: 'lightgrey' } },
  ]);
  const html = renderHtml(r);
  assert.match(html, /Rules for certified forks/);
  assert.match(html, /Is licensed under MIT-0\./);
  assert.match(html, /class="pill certified"/);
});

test('each Offshoot step is found with the name GitHub shows for it', () => {
  const text = [
    'jobs:',
    '  list:',
    '    steps:',
    '      - uses: actions/checkout@v7',
    '      - name: "List the distros"  # a comment',
    '        uses: Azazel-Labs/Offshoot@v0.1.1',
    '      - uses: azazel-labs/offshoot@v0.1.0',
    '        name: After',
    '      - id: plain',
    '        uses: Azazel-Labs/Offshoot@main',
  ].join('\n');
  assert.deepEqual(findOffshootUses([{ file: 'a.yml', text }]), [
    { file: 'a.yml', ref: 'v0.1.1', name: 'List the distros' },
    { file: 'a.yml', ref: 'v0.1.0', name: 'After' },
    { file: 'a.yml', ref: 'main', name: 'Run Azazel-Labs/Offshoot@main' },
  ]);
});

test('a fork keeping rules upstream changed lately is still certified', async () => {
  const old = '{"rules":{"offshoot":">=0.1.0 <1.0.0","licenses":["MIT-0"],"runWithinDays":30}}';
  const current = '{"rules":{"offshoot":">=0.1.0 <1.0.0","licenses":null,"runWithinDays":30}}';
  const gh = {
    async rest(path) {
      if (path.includes('/commits?')) return [{ sha: 'new', commit: { committer: { date: daysAgo(1) } } }, { sha: 'mid', commit: { committer: { date: daysAgo(40) } } }, { sha: 'ancient', commit: { committer: { date: daysAgo(400) } } }];
      const text = { new: current, mid: old, ancient: '{"rules":{"licenses":["GPL-3.0"]}}' }[path.match(/ref=(\w+)/)[1]];
      return { content: Buffer.from(text).toString('base64') };
    },
  };
  const keys = await recentRuleKeys(gh, 'up/app', parsePolicy(current), NOW);
  assert.equal(keys.size, 2, 'the current rules, and the ones in force when the 30 days began');
  assert.ok(keys.has(rulesKey(parsePolicy(old).rules)));
});

test('a fork links to its own changes and to the upstream changes it has not taken', () => {
  const r = { repository: 'up/app', branch: 'main' };
  assert.deepEqual(compareLinks(r, { fullName: 'me/app-plus', compare: { branch: 'feature/raw' } }), {
    ahead: 'https://github.com/up/app/compare/main...me:app-plus:feature/raw',
    behind: 'https://github.com/me/app-plus/compare/feature/raw...up:app:main',
  });
});

test('only forks of a fork that were pushed to count toward its rank', () => {
  const made = '2026-01-01T00:00:00Z';
  const pushedLater = '2026-03-01T00:00:00Z';
  const forks = [
    { fullName: 'a/app', parent: 'up/app', depth: 1, createdAt: made, pushedAt: pushedLater, forks: 52 },
    ...Array.from({ length: 50 }, (_, i) => ({ fullName: `empty${i}/app`, parent: 'a/app', depth: 2, createdAt: made, pushedAt: made, forks: 0 })),
    { fullName: 'real/app', parent: 'a/app', depth: 2, createdAt: made, pushedAt: pushedLater, forks: 1 },
    { fullName: 'deep/app', parent: 'real/app', depth: 3, createdAt: made, pushedAt: pushedLater, forks: 4 },
  ];
  const builtOn = countBuiltOn(forks, { maxDepth: 3, truncated: false });
  assert.equal(builtOn(forks[0]), 1, 'fifty empty forks count for nothing');
  assert.equal(builtOn(forks.at(-1)), null, "the deepest level's own forks weren't listed");
  const padded = scoreFork(fork({ forks: 52, builtOn: 1 }), NOW, 'x').score;
  const honest = scoreFork(fork({ forks: 1, builtOn: 1 }), NOW, 'x').score;
  assert.equal(padded, honest);
  assert.equal(countBuiltOn(forks, { maxDepth: 3, truncated: true })(forks[0]), null, 'a cut-short listing has no full count');
});
