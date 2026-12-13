// Walks a repository's fork network, compares the forks worth comparing against upstream,
// and builds the report that the renderers turn into pages.
//
// The walk is in two passes so it stays fast on networks with thousands of forks: a light
// listing of every fork, then full details only for forks that show signs of their own work.

import { certifyForks, recentRuleKeys } from './certify.mjs';
import { parseDistro } from './distro.mjs';
import { mapLimit } from './map-limit.mjs';
import { parsePolicy, POLICY_PATH } from './policy.mjs';
import { isDeclared, isTouched, prescore, RANKING_VERSION, scoreFork, status } from './score.mjs';

const LIST_FIELDS = `id nameWithOwner url stargazerCount forkCount createdAt pushedAt isArchived`;

const DETAIL_FIELDS = `
  ${LIST_FIELDS} description homepageUrl
  defaultBranchRef { name }
  repositoryTopics(first: 20) { nodes { topic { name } } }
  releases(first: 5, orderBy: { field: CREATED_AT, direction: DESC }) {
    totalCount
    nodes { tagName publishedAt url releaseAssets(first: 20) { nodes { downloadCount } } }
  }
  refs(refPrefix: "refs/heads/", first: 30) { nodes { name target { ... on Commit { committedDate } } } }
  distroFile: object(expression: "HEAD:DISTRO.md") { ... on Blob { text } }
`;

const ROOT_QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    ${DETAIL_FIELDS}
    forks { totalCount }
    policyFile: object(expression: "HEAD:${POLICY_PATH}") { ... on Blob { text } }
  }
}`;

const LIST_QUERY = `query($owner: String!, $name: String!, $first: Int!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    forks(first: $first, after: $cursor, orderBy: { field: STARGAZERS, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { ${LIST_FIELDS} }
    }
  }
}`;

const DETAIL_QUERY = `query($ids: [ID!]!) { nodes(ids: $ids) { ... on Repository { ${DETAIL_FIELDS} } } }`;

const DETAIL_BATCH = 40;
const CONCURRENCY = 4;
const COMPARE_CONCURRENCY = 6;
// When a fork's default branch only mirrors upstream, how many of its newest other
// branches to compare. Branches that hold a website build are never the fork's work.
const OTHER_BRANCHES = 3;
const SITE_BRANCHES = new Set(['gh-pages', 'pages', 'docs-site']);

const releaseDownloads = (r) => (r.releaseAssets?.nodes ?? []).reduce((s, a) => s + (a.downloadCount ?? 0), 0);

export function normalize(node) {
  const releases = node.releases?.nodes ?? [];
  const latest = releases[0];
  return {
    id: node.id,
    fullName: node.nameWithOwner,
    url: node.url,
    description: node.description || null,
    homepage: node.homepageUrl || null,
    stars: node.stargazerCount ?? 0,
    forks: node.forkCount ?? 0,
    createdAt: node.createdAt,
    pushedAt: node.pushedAt,
    archived: Boolean(node.isArchived),
    branch: node.defaultBranchRef?.name ?? null,
    branches: (node.refs?.nodes ?? [])
      .filter((r) => r?.target?.committedDate)
      .map((r) => ({ name: r.name, committedAt: r.target.committedDate })),
    topics: (node.repositoryTopics?.nodes ?? []).map((n) => n.topic.name),
    releases: node.releases?.totalCount ?? 0,
    latestRelease: latest ? { tag: latest.tagName, publishedAt: latest.publishedAt, url: latest.url } : null,
    downloads: releases.reduce((sum, r) => sum + releaseDownloads(r), 0),
    releaseDownloads: releases.map((r) => ({ publishedAt: r.publishedAt, downloads: releaseDownloads(r) })),
    distro: parseDistro(node.distroFile?.text),
  };
}

export function defaultTopic(fullName) {
  const name = fullName.split('/')[1] ?? fullName;
  return `${name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')}-distro`.slice(0, 50);
}

function split(fullName) {
  const [owner, name] = fullName.split('/');
  return { owner, name };
}

// Pass 1: list every fork, level by level, with only the fields needed to pick candidates.
export async function listNetwork(gh, root, { maxForks, maxDepth, log }) {
  const forks = [];
  const seen = new Set([root]);
  let truncated = false;
  let level = [root];

  for (let depth = 0; depth < maxDepth && level.length && !truncated; depth++) {
    const nextLevel = [];
    await mapLimit(level, CONCURRENCY, async (parent) => {
      let cursor = null;
      do {
        if (forks.length >= maxForks) {
          truncated = true;
          return;
        }
        const data = await gh.graphql(LIST_QUERY, { ...split(parent), first: 100, cursor });
        const conn = data.repository?.forks;
        if (!conn) return;
        for (const node of conn.nodes) {
          if (!node || seen.has(node.nameWithOwner) || forks.length >= maxForks) continue;
          seen.add(node.nameWithOwner);
          forks.push({ id: node.id, fullName: node.nameWithOwner, url: node.url, stars: node.stargazerCount, forks: node.forkCount, createdAt: node.createdAt, pushedAt: node.pushedAt, archived: node.isArchived, parent, depth: depth + 1 });
          if (node.forkCount > 0) nextLevel.push(node.nameWithOwner);
        }
        cursor = conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null;
        log(`Listed ${forks.length} forks.`);
      } while (cursor);
    });
    level = nextLevel;
  }
  return { forks, truncated };
}

// Pass 2: fetch releases, branches, topics and DISTRO.md for the forks that need them.
export async function fetchDetails(gh, forks, { log }) {
  const batches = [];
  for (let i = 0; i < forks.length; i += DETAIL_BATCH) batches.push(forks.slice(i, i + DETAIL_BATCH));
  let done = 0;
  const byId = new Map();
  await mapLimit(batches, CONCURRENCY, async (batch) => {
    const data = await gh.graphql(DETAIL_QUERY, { ids: batch.map((f) => f.id) });
    for (const node of data.nodes) if (node?.id) byId.set(node.id, normalize(node));
    done += batch.length;
    log(`Read details for ${done} of ${forks.length} forks.`);
  });
  return forks.map((f) => (byId.has(f.id) ? { ...byId.get(f.id), parent: f.parent, depth: f.depth } : null)).filter(Boolean);
}

async function compareOne(gh, root, rootBranch, fork, branch) {
  const { owner, name } = split(fork.fullName);
  try {
    const c = await gh.rest(
      `/repos/${root}/compare/${encodeURIComponent(rootBranch)}...${owner}:${name}:${encodeURIComponent(branch)}?per_page=1`,
    );
    return { ahead: c.ahead_by, behind: c.behind_by, status: c.status, branch };
  } catch (err) {
    if (err.status === 404) return { error: 'It shares no history with upstream.', branch };
    return { error: err.message, branch };
  }
}

// A fork worth a second look when its default branch only mirrors upstream: people use it,
// so its own work is probably on another branch.
function notable(fork, topic) {
  return fork.stars >= 5 || fork.forks >= 2 || fork.downloads > 0 || isDeclared(fork, topic);
}

export async function compareForks(gh, root, rootBranch, forks, { topic, log }) {
  let done = 0;
  await mapLimit(forks, COMPARE_CONCURRENCY, async (fork) => {
    fork.compare = fork.branch
      ? await compareOne(gh, root, rootBranch, fork, fork.branch)
      : { error: 'It has no default branch.' };

    if (fork.compare.ahead === 0 && notable(fork, topic)) {
      const newest = fork.branches
        .filter((b) => b.name !== fork.branch && !SITE_BRANCHES.has(b.name))
        .filter((b) => Date.parse(b.committedAt) > Date.parse(fork.createdAt))
        .sort((a, b) => Date.parse(b.committedAt) - Date.parse(a.committedAt))
        .slice(0, OTHER_BRANCHES);
      for (const b of newest) {
        const other = await compareOne(gh, root, rootBranch, fork, b.name);
        if (other.ahead > (fork.compare.ahead ?? 0)) fork.compare = other;
      }
    }
    done += 1;
    if (done % 50 === 0 || done === forks.length) log(`Compared ${done} of ${forks.length} forks with upstream.`);
  });
}

// How many forks of each fork were pushed to. Making an empty fork costs nothing, so only
// these count toward a fork's rank. A fork's own forks were all listed unless it is at the
// deepest level followed or the listing stopped early; then there is no count, and GitHub's
// number of forks stands in.
export function countBuiltOn(forks, { maxDepth, truncated }) {
  const worked = new Map();
  for (const f of forks) if (isTouched(f)) worked.set(f.parent, (worked.get(f.parent) ?? 0) + 1);
  return (fork) => (!truncated && fork.depth < maxDepth ? (worked.get(fork.fullName) ?? 0) : null);
}

// Repositories with the distro topic. Those outside the fork network, such as a fork that
// was detached from its upstream, are listed but cannot be compared.
async function searchTopic(gh, topic) {
  try {
    const q = encodeURIComponent(`topic:${topic} fork:true`);
    const res = await gh.rest(`/search/repositories?q=${q}&sort=stars&per_page=100`);
    return res.items;
  } catch {
    return [];
  }
}

export async function buildReport(gh, options) {
  const { repository, maxForks, maxDepth, maxCompare, log } = options;
  const now = options.now ?? Date.now();

  const rootData = await gh.graphql(ROOT_QUERY, split(repository));
  if (!rootData.repository) throw new Error(`Could not find the repository ${repository}.`);
  const root = normalize(rootData.repository);
  const topic = options.topic || defaultTopic(root.fullName);
  const policy = parsePolicy(options.policyText ?? rootData.repository.policyFile?.text);
  if (policy) log(`${root.fullName} has an Offshoot policy; ${policy.listing === 'certified' ? 'only certified forks will be listed' : 'every fork will be listed, certified or not'}.`);
  log(`${root.fullName} has ${rootData.repository.forks.totalCount} direct forks; listing the fork network.`);

  const { forks, truncated } = await listNetwork(gh, root.fullName, { maxForks, maxDepth, log });
  const tagged = await searchTopic(gh, topic);
  const taggedNames = new Set(tagged.map((r) => r.full_name));

  const touched = forks.filter((f) => isTouched(f) || f.stars > 0 || f.forks > 0 || taggedNames.has(f.fullName));
  log(`${touched.length} of ${forks.length} forks were pushed to, starred or forked; reading their details.`);
  const candidates = await fetchDetails(gh, touched, { log });
  const builtOn = countBuiltOn(forks, { maxDepth, truncated });
  for (const f of candidates) f.builtOn = builtOn(f);
  for (const f of candidates) if (f.description === root.description) f.description = null;

  candidates.sort((a, b) => Number(isDeclared(b, topic)) - Number(isDeclared(a, topic)) || prescore(b, now) - prescore(a, now));
  const toCompare = root.branch ? candidates.slice(0, maxCompare) : [];
  log(`Comparing ${toCompare.length} forks with upstream.`);
  await compareForks(gh, root.fullName, root.branch, toCompare, { topic, log });

  const distros = [];
  const unknown = [];
  let mirrors = 0;
  for (const fork of toCompare) {
    if (fork.compare.error) unknown.push({ fullName: fork.fullName, url: fork.url, reason: fork.compare.error });
    else if (fork.compare.ahead === 0) mirrors += 1;
    else {
      const { branches, id, ...rest } = fork;
      distros.push({ ...rest, declared: isDeclared(fork, topic), status: status(fork, now), ...scoreFork(fork, now, topic) });
    }
  }

  let excluded = [];
  let listed = distros;
  if (policy) {
    const network = new Map(forks.map((f) => [f.fullName, f.parent]));
    // Rules given as an input have no history; the repository's own file does.
    const acceptedRules = options.policyText ? undefined : await recentRuleKeys(gh, root.fullName, policy, now);
    await certifyForks(gh, distros, { policy, network, now, log, actionRepo: options.actionRepo, acceptedRules });
    // The check reads DISTRO.md from the branch the fork's work is on, which can change
    // whether it counts as declared, so score again.
    for (const d of distros) Object.assign(d, { declared: isDeclared(d, topic), ...scoreFork(d, now, topic) });
    if (policy.listing === 'certified') {
      listed = distros.filter((d) => d.certification.certified);
      excluded = distros
        .filter((d) => !d.certification.certified)
        .map((d) => ({ fullName: d.fullName, url: d.url, reasons: d.certification.reasons }));
    }
  }
  listed.sort((a, b) => b.score - a.score || b.stars - a.stars);
  listed.forEach((d, i) => (d.rank = i + 1));

  const inNetwork = new Set([root.fullName, ...forks.map((f) => f.fullName)]);
  const related = tagged
    .filter((r) => !inNetwork.has(r.full_name))
    .map((r) => ({ fullName: r.full_name, url: r.html_url, description: r.description || null, stars: r.stargazers_count, pushedAt: r.pushed_at }));

  return {
    repository: root.fullName,
    url: root.url,
    description: root.description,
    branch: root.branch,
    topic,
    generatedAt: new Date(now).toISOString(),
    rankingVersion: RANKING_VERSION,
    offshootVersion: options.version ?? null,
    policy,
    counts: {
      directForks: rootData.repository.forks.totalCount,
      scanned: forks.length,
      truncated,
      untouched: forks.length - touched.length,
      candidates: candidates.length,
      compared: toCompare.length,
      notCompared: candidates.length - toCompare.length,
      mirrors,
      distros: listed.length,
      excluded: excluded.length,
    },
    distros: listed,
    excluded,
    unknown,
    related,
  };
}
