import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultTopic } from '../src/crawl.mjs';
import { parseDistro } from '../src/distro.mjs';
import { ago, renderHtml, renderMarkdown } from '../src/render.mjs';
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
