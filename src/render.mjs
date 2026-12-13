// Turns a report into FORKS.md (for job summaries and READMEs), index.html (for GitHub
// Pages) and badge.json (a shields.io endpoint).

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
    `${num(c.distros)} ${c.distros === 1 ? 'carries its' : 'carry their'} own changes`,
  ];
  if (c.mirrors) parts.push(`${num(c.mirrors)} only ${c.mirrors === 1 ? 'mirrors' : 'mirror'} upstream`);
  if (c.untouched) parts.push(`${num(c.untouched)} ${c.untouched === 1 ? 'was' : 'were'} never pushed to`);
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
    lines.push('No fork carries commits of its own yet.');
  } else {
    lines.push('| # | Fork | What it is | Ahead / behind | Last push | Stars | Downloads | Forks |');
    lines.push('|--:|---|---|--:|---|--:|--:|--:|');
    for (const d of r.distros.slice(0, top)) {
      const name = d.distro?.name ? `**${mdCell(d.distro.name)}**<br>` : '';
      const branch = otherBranch(d) ? ` (\`${mdCell(d.compare.branch)}\`)` : '';
      lines.push(
        `| ${d.rank} | ${name}[${d.fullName}](${d.url})${branch} | ${mdCell(truncate(pitch(d), 120))} | +${num(d.compare.ahead)} / −${num(d.compare.behind)} | ${ago(d.pushedAt, now)} | ${num(d.stars)} | ${d.downloads ? num(d.downloads) : '—'} | ${num(d.forks)} |`,
      );
    }
    if (r.distros.length > top) lines.push('', `…and ${num(r.distros.length - top)} more.`);
  }
  if (r.related.length) {
    lines.push('', '### Outside the fork network', '');
    for (const x of r.related) lines.push(`- [${x.fullName}](${x.url}) — ${mdCell(truncate(x.description || '', 120))}`);
  }
  const notes = caveats(r);
  if (notes.length) lines.push('', ...notes.map((n) => `> ${n}`));
  lines.push(
    '',
    `Want your fork listed with a name and a pitch? Add a \`DISTRO.md\` to it, or the \`${r.topic}\` topic.`,
    '',
  );
  return lines.join('\n');
}

export function renderBadge(r) {
  return { schemaVersion: 1, label: 'distros', message: String(r.counts.distros), color: 'blue' };
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

function row(d, now) {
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
  if (d.declared) badges.push('<span class="pill declared" title="Describes itself with DISTRO.md or the distro topic">declared</span>');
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
    <div title="Commits on this fork that upstream does not have, and upstream commits it has not taken"><dt>ahead / behind</dt><dd><span class="ahead">+${num(d.compare.ahead)}</span> <span class="behind">−${num(d.compare.behind)}</span></dd></div>
    <div><dt>last push</dt><dd>${ago(d.pushedAt, now)}</dd></div>
    <div><dt>stars</dt><dd>${num(d.stars)}</dd></div>
    <div><dt>downloads</dt><dd>${d.downloads ? num(d.downloads) : '—'}</dd></div>
    <div><dt>forks</dt><dd>${num(d.forks)}</dd></div>
    <div title="${esc(why)}"><dt>score</dt><dd>${d.score}</dd></div>
  </dl>
</li>`;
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
  .pill.declared { color: var(--accent); border-color: currentColor; }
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
${r.distros.map((d) => row(d, now)).join('\n')}
  </ol>
  <p class="empty" id="none" hidden>No fork matches that filter.</p>`
      : '<p class="empty">No fork carries commits of its own yet.</p>'
  }
  ${related}
  <details>
    <summary>How forks are ranked</summary>
    <p>A fork with no commits of its own only mirrors upstream, so it is not listed. Every other fork gets a score, shown on its card; hover it to see the parts.</p>
    <pre>score = (reach + work + declared) × activity × drift × (archived ? 0.5 : 1)

reach     3·log2(1 + release downloads) + 2·log2(1 + stars) + 3·log2(1 + forks)
work      log2(1 + commits ahead of upstream)
declared  2 if the fork has a DISTRO.md or the ${esc(r.topic)} topic
activity  1 if pushed in the last 30 days, halving every 180 days, at least 0.25
          (each release's downloads are weighed by its age the same way)
drift     1 when in step with upstream, down to 0.7 at 10,000 commits behind</pre>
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
  <footer>Generated by Offshoot. The data behind this page is in <a href="forks.json">forks.json</a>.</footer>
</main>
<script>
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
