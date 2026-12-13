// Turns a report into FORKS.md (for job summaries and READMEs), index.html (for GitHub
// Pages), badge.json (a shields.io endpoint for upstream) and, under a policy, a badge
// for every fork that was checked.

import { describeRules } from './policy.mjs';
import { forksBuiltOn } from './score.mjs';

const fmt = new Intl.NumberFormat('en-US');
const num = (n) => fmt.format(n ?? 0);

export function ago(iso, now) {
  const days = (now - Date.parse(iso)) / 86_400_000;
  if (Number.isNaN(days)) return 'never';
  if (days < 1) return 'today';
  if (days < 2) return 'yesterday';
  if (days < 14) return `${Math.floor(days)} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  if (days < 730) return `${Math.floor(days / 30.44)} months ago`;
  return `${Math.floor(days / 365.25)} years ago`;
}

const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
const truncate = (s, n) => (s && s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export const otherBranch = (d) => d.compare?.branch && d.compare.branch !== d.branch;

export function pitch(d) {
  return d.distro?.tagline || d.description || '';
}

function mdCell(s) {
  return String(s ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function summaryLine(r) {
  const c = r.counts;
  const parts = [
    `${plural(c.scanned, 'fork', 'forks')} scanned`,
    r.policy?.listing === 'certified'
      ? `${num(c.distros)} certified`
      : `${num(c.distros)} ${c.distros === 1 ? 'carries its' : 'carry their'} own changes`,
  ];
  if (c.mirrors) parts.push(`${num(c.mirrors)} only ${c.mirrors === 1 ? 'mirrors' : 'mirror'} upstream`);
  if (c.untouched) parts.push(`${num(c.untouched)} ${c.untouched === 1 ? 'was' : 'were'} never pushed to`);
  if (c.excluded) parts.push(`${num(c.excluded)} left out for breaking the rules`);
  return parts.join(' · ');
}

function caveats(r) {
  const c = r.counts;
  const notes = [];
  if (c.truncated) notes.push(`Stopped after ${num(c.scanned)} forks (max-forks); raise it to scan the rest.`);
  if (c.notCompared) notes.push(`${plural(c.notCompared, 'fork was', 'forks were')} not compared with upstream (max-compare). They ranked lowest on stars, downloads, forks and recent activity.`);
  if (r.unknown.length) notes.push(`${plural(r.unknown.length, 'fork', 'forks')} could not be compared with upstream, usually because ${r.unknown.length === 1 ? 'its' : 'their'} history was rewritten and no longer shares a commit with it.`);
  return notes;
}

export function renderMarkdown(r, { top = 25 } = {}) {
  const now = Date.parse(r.generatedAt);
  const lines = [
    `## Distros of [${r.repository}](${r.url})`,
    '',
    `${summaryLine(r)} · updated ${r.generatedAt.slice(0, 10)}`,
    '',
  ];
  if (!r.distros.length) {
    lines.push(r.policy?.listing === 'certified' ? 'No fork keeps to the rules yet.' : 'No fork carries commits of its own yet.');
  } else {
    lines.push('| # | Fork | What it is | Ahead / behind | Last push | Stars | Downloads | Forks worked on |');
    lines.push('|--:|---|---|--:|---|--:|--:|--:|');
    for (const d of r.distros.slice(0, top)) {
      const name = d.distro?.name ? `**${mdCell(d.distro.name)}**<br>` : '';
      const mark = d.certification?.certified ? ' ✓' : '';
      const branch = otherBranch(d) ? ` (\`${mdCell(d.compare.branch)}\`)` : '';
      lines.push(
        `| ${d.rank} | ${name}[${d.fullName}](${d.url})${branch}${mark} | ${mdCell(truncate(pitch(d), 120))} | +${num(d.compare.ahead)} / −${num(d.compare.behind)} | ${ago(d.pushedAt, now)} | ${num(d.stars)} | ${d.downloads ? num(d.downloads) : '—'} | ${num(forksBuiltOn(d))} |`,
      );
    }
    if (r.distros.length > top) lines.push('', `…and ${num(r.distros.length - top)} more.`);
  }
  if (r.related.length) {
    lines.push('', '### Outside the fork network', '');
    for (const x of r.related) lines.push(`- [${x.fullName}](${x.url}) — ${mdCell(truncate(x.description || '', 120))}`);
  }
  if (r.excluded?.length) {
    lines.push('', '### Left out for breaking the rules', '');
    for (const x of r.excluded.slice(0, top * 2)) lines.push(`- [${x.fullName}](${x.url}): ${mdCell(x.reasons.map((why) => why.text).join(' '))}`);
    if (r.excluded.length > top * 2) lines.push(`- …and ${num(r.excluded.length - top * 2)} more, in forks.json.`);
  }
  const notes = caveats(r);
  if (notes.length) lines.push('', ...notes.map((n) => `> ${n}`));
  lines.push(
    '',
    r.policy
      ? `Want your fork listed? Merge upstream, which brings the rules in \`.github/offshoot.json\` and the workflow that runs Offshoot${r.policy.rules.distroFile ? ', add a \`DISTRO.md\`' : ''}, then turn on Actions in your fork and run that workflow once.`
      : `Want your fork listed with a name and a pitch? Add a \`DISTRO.md\` to it, or the \`${r.topic}\` topic.`,
    '',
  );
  return lines.join('\n');
}

export function renderBadge(r) {
  return { schemaVersion: 1, label: 'distros', message: String(r.counts.distros), color: 'blue' };
}

// A badge for each fork that was checked, at badges/<owner>/<repo>.json. Upstream's run
// writes them after checking the fork itself. A fork could paint a look-alike image, but
// the real badge links to upstream's page, which checks the fork in front of the reader.
export function renderForkBadges(r) {
  const label = `${r.repository.split('/')[1]} distro`;
  const badge = (fullName, message, color) => ({
    path: `badges/${fullName.toLowerCase()}.json`,
    badge: { schemaVersion: 1, label, message, color },
  });
  const listed = r.distros.map((d) => {
    if (!r.policy) return badge(d.fullName, `#${d.rank} of ${num(r.distros.length)}`, 'blue');
    if (d.certification?.certified) return badge(d.fullName, `certified · #${d.rank}`, 'brightgreen');
    return badge(d.fullName, `#${d.rank} · ${d.certification.reasons[0].short}`, 'yellow');
  });
  const excluded = (r.excluded ?? []).map((x) => badge(x.fullName, `not listed · ${x.reasons[0].short}`, 'lightgrey'));
  return [...listed, ...excluded];
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

// GitHub's compare views for a fork: the commits it has that upstream doesn't, to try or
// take them, and the upstream commits it hasn't taken.
export function compareLinks(r, d) {
  const [owner, name] = d.fullName.split('/');
  const [upOwner, upName] = r.repository.split('/');
  const b = (branch) => encodeURI(branch ?? '');
  return {
    ahead: `https://github.com/${r.repository}/compare/${b(r.branch)}...${owner}:${name}:${b(d.compare.branch)}`,
    behind: `https://github.com/${d.fullName}/compare/${b(d.compare.branch)}...${upOwner}:${upName}:${b(r.branch)}`,
  };
}

function forksTitle(d) {
  if (d.builtOn == null) return `${plural(d.forks, 'fork', 'forks')} in all`;
  return `${plural(d.forks, 'fork', 'forks')} in all; ${num(d.builtOn)} ${d.builtOn === 1 ? 'was' : 'were'} pushed to, and only those count`;
}

function row(r, d, now) {
  const title = d.distro?.name
    ? `<span class="title">${esc(d.distro.name)}</span><a class="repo" href="${esc(d.url)}">${esc(d.fullName)}</a>`
    : `<a class="title" href="${esc(d.url)}">${esc(d.fullName)}</a>`;
  const facts = [];
  if (d.distro?.audience) facts.push(`For ${esc(d.distro.audience)}`);
  if (d.distro?.tracks) facts.push(`Tracks: ${esc(d.distro.tracks)}`);
  if (otherBranch(d)) facts.push(`Its own work is on the <code>${esc(d.compare.branch)}</code> branch`);
  if (d.depth > 1) facts.push(`Fork of <a href="https://github.com/${esc(d.parent)}">${esc(d.parent)}</a>`);
  if (d.latestRelease) facts.push(`Latest release <a href="${esc(d.latestRelease.url)}">${esc(d.latestRelease.tag)}</a>, ${ago(d.latestRelease.publishedAt, now)}`);
  const badges = [`<span class="pill ${d.status}">${d.status}</span>`];
  if (d.certification?.certified) badges.push(`<span class="pill certified" title="Keeps to upstream's Offshoot rules${d.certification.offshoot.version ? ` and runs Offshoot ${esc(d.certification.offshoot.version)}` : ''}">certified</span>`);
  else if (d.certification) badges.push(`<span class="pill" title="${esc(d.certification.reasons.map((why) => why.text).join(' '))}">${esc(d.certification.reasons[0].short)}</span>`);
  else if (d.declared) badges.push('<span class="pill declared" title="Describes itself with DISTRO.md or the distro topic">declared</span>');
  const links = compareLinks(r, d);
  const why = Object.entries(d.parts).map(([k, v]) => `${k} ${v}`).join(', ');
  const search = [d.fullName, d.distro?.name, pitch(d), d.distro?.audience, ...(d.topics ?? [])].join(' ').toLowerCase();

  return `<li class="fork" data-search="${esc(search)}">
  <div class="rank">${d.rank}</div>
  <div class="body">
    <div class="head">${title}${badges.join('')}</div>
    ${pitch(d) ? `<p class="pitch">${esc(pitch(d))}</p>` : ''}
    ${facts.length ? `<p class="facts">${facts.join(' · ')}</p>` : ''}
  </div>
  <dl class="stats">
    <div><dt>ahead / behind</dt><dd><a class="ahead" href="${esc(links.ahead)}" title="The commits this fork has that upstream doesn't, to try or take">+${num(d.compare.ahead)}</a> <a class="behind" href="${esc(links.behind)}" title="The upstream commits this fork hasn't taken">−${num(d.compare.behind)}</a></dd></div>
    <div><dt>last push</dt><dd>${ago(d.pushedAt, now)}</dd></div>
    <div><dt>stars</dt><dd>${num(d.stars)}</dd></div>
    <div><dt>downloads</dt><dd>${d.downloads ? num(d.downloads) : '—'}</dd></div>
    <div title="${esc(forksTitle(d))}"><dt>forks</dt><dd>${num(forksBuiltOn(d))}</dd></div>
    <div title="${esc(why)}"><dt>score</dt><dd>${d.score}</dd></div>
  </dl>
</li>`;
}

// Looks a fork up in forks.json and shows its verdict and badge. Opening the page with
// ?repo=owner/name checks that fork straight away, which is where a fork's badge links.
const CHECK_SCRIPT = String.raw`
  const check = document.getElementById('check');
  if (check) {
    const verdict = document.getElementById('verdict');
    const page = location.origin + location.pathname;
    const para = (s) => { const p = document.createElement('p'); p.textContent = s; return p; };
    let data;
    async function run() {
      const name = check.elements.repo.value.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '').toLowerCase();
      if (!/^[\w.-]+\/[\w.-]+$/.test(name)) return verdict.replaceChildren(para('Enter a fork as owner/name.'));
      verdict.replaceChildren(para('Looking it up…'));
      try { data ??= await (await fetch('forks.json')).json(); } catch { return verdict.replaceChildren(para('Could not load forks.json.')); }
      const listed = data.distros.find((d) => d.fullName.toLowerCase() === name);
      const left = (data.excluded ?? []).find((d) => d.fullName.toLowerCase() === name);
      const reasons = (c) => c.reasons.map((r) => r.text).join(' ');
      const shown = (listed ?? left)?.fullName ?? name;
      let msg;
      if (listed && listed.certification?.certified) msg = shown + ' keeps to the rules and is ranked #' + listed.rank + '.';
      else if (listed && listed.certification) msg = shown + ' is ranked #' + listed.rank + ' but is not certified: ' + reasons(listed.certification);
      else if (listed) msg = shown + ' is ranked #' + listed.rank + '.';
      else if (left) msg = shown + ' is not listed: ' + reasons(left) + ' It will be from the first run that finds this fixed.';
      else return verdict.replaceChildren(para(name + ' was not checked. It is not a fork of ' + data.repository + ', carries no commits of its own, or ranked too low to be compared on this run.'));
      const badge = 'https://img.shields.io/endpoint?url=' + encodeURIComponent(new URL('badges/' + name + '.json', page).href);
      const img = document.createElement('img');
      img.alt = data.repository.split('/')[1] + ' distro badge';
      img.src = badge;
      const pre = document.createElement('pre');
      pre.textContent = '[![' + img.alt.replace(/ badge$/, '') + '](' + badge + ')](' + page + '?repo=' + name + '#check)';
      verdict.replaceChildren(para(msg), img, para("The badge for the fork's README, which links back here:"), pre);
    }
    check.addEventListener('submit', (e) => { e.preventDefault(); history.replaceState(null, '', '?repo=' + encodeURIComponent(check.elements.repo.value.trim()) + '#check'); run(); });
    const asked = new URLSearchParams(location.search).get('repo');
    if (asked) { check.elements.repo.value = asked; run(); }
  }
`;

function rulesSection(r) {
  const rules = describeRules(r.policy.rules).map((x) => `<li>${esc(x)}</li>`).join('');
  const listing =
    r.policy.listing === 'certified'
      ? `Only forks that keep to them are listed above${r.counts.excluded ? `; ${plural(r.counts.excluded, 'fork that carries changes of its own was', 'forks that carry changes of their own were')} left out` : ''}.`
      : 'Every fork with changes of its own is listed above; the ones that keep to them are marked certified.';
  return `<section>
    <h2>Rules for certified forks</h2>
    <p class="muted">${esc(r.repository)} certifies the forks that keep to these rules. ${esc(listing)}</p>
    <ul class="plain">${rules}</ul>
    <p class="muted">To get your fork listed, merge upstream into it, which brings these rules and the workflow that runs Offshoot${r.policy.rules.distroFile ? ', add a <code>DISTRO.md</code> (below)' : ''}, then turn on Actions in your fork's Actions tab, which are off in new forks, and run that workflow once. The next run here certifies it.</p>
    <p class="muted">Each run checks every fork afresh and publishes a badge for it. A fork that breaks a rule loses its badge and its place until a later run finds it fixed. A badge links back to this page, which checks the fork again in front of whoever clicked it. Check a fork, or get its badge:</p>
    <form class="check" id="check" action=""><input type="search" name="repo" placeholder="owner/name" aria-label="Fork to check" autocomplete="off"><button>Check</button></form>
    <div id="verdict" aria-live="polite"></div>
  </section>`;
}

export function renderHtml(r) {
  const now = Date.parse(r.generatedAt);
  const notes = caveats(r);
  const related = r.related.length
    ? `<section><h2>Outside the fork network</h2><p class="muted">These carry the <code>${esc(r.topic)}</code> topic but are not forks of ${esc(r.repository)} on GitHub, so they cannot be compared with it.</p><ul class="plain">${r.related
        .map((x) => `<li><a href="${esc(x.url)}">${esc(x.fullName)}</a> — ${esc(x.description || '')}</li>`)
        .join('')}</ul></section>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Distros of ${esc(r.repository)}</title>
<meta name="description" content="The forks of ${esc(r.repository)} that carry their own changes, ranked.">
<style>
  :root { --bg: #fbfaf8; --fg: #1d1c1a; --muted: #6b675f; --line: #e6e2da; --card: #fff; --accent: #2f6f5e; --ahead: #1f7a4d; --behind: #a14a2f; }
  @media (prefers-color-scheme: dark) { :root { --bg: #151413; --fg: #ece8e1; --muted: #a29d93; --line: #2c2a27; --card: #1c1b19; --accent: #7cc4ad; --ahead: #6fd3a0; --behind: #e79a7f; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 1040px; margin: 0 auto; padding: 48px 24px 64px; }
  a { color: var(--accent); text-decoration: none; } a:hover { text-decoration: underline; }
  h1 { font-size: 30px; line-height: 1.2; margin: 0 0 8px; letter-spacing: -0.01em; }
  h2 { font-size: 18px; margin: 40px 0 8px; }
  .lede { color: var(--muted); margin: 0 0 4px; max-width: 70ch; }
  .muted { color: var(--muted); }
  .summary { color: var(--muted); font-size: 14px; margin: 12px 0 24px; }
  .notes { border-left: 3px solid var(--line); padding: 2px 12px; color: var(--muted); font-size: 14px; margin: 0 0 24px; }
  .notes p { margin: 4px 0; }
  input[type=search] { width: 100%; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--card); color: var(--fg); font: inherit; margin-bottom: 16px; }
  ol.forks { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
  .fork { display: grid; grid-template-columns: 36px 1fr auto; gap: 16px; align-items: start; background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 16px; }
  .rank { font-variant-numeric: tabular-nums; font-weight: 600; color: var(--muted); font-size: 18px; text-align: right; }
  .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; }
  .title { font-weight: 600; font-size: 16px; }
  span.title { color: var(--fg); }
  .repo { font-size: 13px; }
  .pitch { margin: 4px 0 0; }
  .facts { margin: 4px 0 0; color: var(--muted); font-size: 13px; }
  .pill { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; padding: 1px 7px; border-radius: 99px; border: 1px solid var(--line); color: var(--muted); }
  .pill.active { color: var(--ahead); border-color: currentColor; }
  .pill.declared, .pill.certified { color: var(--accent); border-color: currentColor; }
  .pill.certified::before { content: "✓ "; }
  .check { display: flex; gap: 8px; margin: 8px 0; } .check input { margin: 0; flex: 1; }
  .check button { font: inherit; padding: 8px 14px; border-radius: 8px; border: 1px solid var(--line); background: var(--card); color: var(--fg); cursor: pointer; }
  #verdict p { margin: 8px 0 4px; }
  .stats { display: grid; grid-template-columns: repeat(3, auto); gap: 6px 18px; margin: 0; font-variant-numeric: tabular-nums; }
  .stats div { text-align: right; }
  dt { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
  dd { margin: 0; font-size: 14px; white-space: nowrap; }
  .ahead { color: var(--ahead); } .behind { color: var(--behind); }
  .empty { color: var(--muted); padding: 24px 0; }
  details { margin-top: 40px; border-top: 1px solid var(--line); padding-top: 16px; }
  summary { cursor: pointer; font-weight: 600; }
  code, pre { font-family: ui-monospace, "Cascadia Code", Menlo, monospace; font-size: 13px; }
  pre { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 12px; overflow-x: auto; }
  ul.plain { padding-left: 18px; }
  footer { margin-top: 40px; color: var(--muted); font-size: 13px; }
  @media (max-width: 720px) { .fork { grid-template-columns: 28px 1fr; } .stats { grid-column: 2; grid-template-columns: repeat(3, auto); justify-content: start; } .stats div { text-align: left; } }
</style>
</head>
<body>
<main>
  <h1>Distros of <a href="${esc(r.url)}">${esc(r.repository)}</a></h1>
  <p class="lede">Forks that carry changes of their own, ranked by how many people use and build on them and how recently they were worked on. Pick the one made for you, or start your own.</p>
  <p class="summary">${esc(summaryLine(r))} · updated ${esc(r.generatedAt.slice(0, 10))}</p>
  ${notes.length ? `<div class="notes">${notes.map((n) => `<p>${esc(n)}</p>`).join('')}</div>` : ''}
  ${
    r.distros.length
      ? `<input type="search" id="filter" placeholder="Filter ${num(r.distros.length)} forks by name, pitch or topic" aria-label="Filter forks">
  <ol class="forks" id="forks">
${r.distros.map((d) => row(r, d, now)).join('\n')}
  </ol>
  <p class="empty" id="none" hidden>No fork matches that filter.</p>`
      : `<p class="empty">${r.policy?.listing === 'certified' ? 'No fork keeps to the rules yet.' : 'No fork carries commits of its own yet.'}</p>`
  }
  ${r.policy ? rulesSection(r) : ''}
  ${related}
  <details>
    <summary>How forks are ranked</summary>
    <p>A fork with no commits of its own only mirrors upstream, so it is not listed. Every other fork gets a score, shown on its card; hover it to see the parts.</p>
    <pre>score = (reach + work + declared) × activity × drift × (archived ? 0.5 : 1)

reach     3·log2(1 + release downloads) + 2·log2(1 + stars) + 3·log2(1 + forks pushed to)
work      log2(1 + commits ahead of upstream)
declared  2 if the fork has a DISTRO.md or the ${esc(r.topic)} topic
activity  1 if pushed in the last 30 days, halving every 180 days, at least 0.25
          (each release's downloads are weighed by its age the same way)
drift     1 when in step with upstream, down to 0.7 at 10,000 commits behind</pre>
    <p class="muted">Only forks of a fork that someone pushed to count toward its rank, because empty forks, like stars, can be bought.</p>
    <p class="muted">Ahead and behind compare each fork's default branch with upstream's <code>${esc(r.branch ?? '')}</code>. When the default branch only mirrors upstream but people use the fork, its most recently updated branch is compared instead.</p>
  </details>
  <details>
    <summary>List your fork with a name and a pitch</summary>
    <p>Add a <code>DISTRO.md</code> to the root of your fork's default branch, or the <code>${esc(r.topic)}</code> topic to your fork. A repository with the topic is listed here even after it is detached from the fork network.</p>
    <pre>---
name: ${esc(r.repository.split('/')[1])} for Photographers
tagline: One sentence on what makes this fork different.
for: Who it is made for
tracks: How it follows upstream, such as "merges main weekly"
---

Anything else you want people to know.</pre>
  </details>
  <footer>Generated by Offshoot${r.offshootVersion ? ` ${esc(r.offshootVersion)}` : ''}. The data behind this page is in <a href="forks.json">forks.json</a>.</footer>
</main>
<script>
${r.policy ? CHECK_SCRIPT : ''}
  const input = document.getElementById('filter');
  if (input) {
    const items = [...document.querySelectorAll('#forks .fork')];
    const none = document.getElementById('none');
    input.addEventListener('input', () => {
      const q = input.value.trim().toLowerCase();
      let shown = 0;
      for (const li of items) { const hit = !q || li.dataset.search.includes(q); li.hidden = !hit; shown += hit; }
      none.hidden = shown > 0;
    });
  }
</script>
</body>
</html>
`;
}
