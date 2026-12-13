// How a fork is ranked. Every part is returned alongside the score so the ranking can be
// explained on the page and checked by anyone.
//
//   score = (reach + work + declared) × activity × drift × (archived ? 0.5 : 1)
//
//   reach     3·log2(1 + release downloads) + 2·log2(1 + stars) + 3·log2(1 + forks built on it)
//             Each release's downloads are weighed by its age on the activity curve.
//             Downloads and the fork's own forks are people using and building on it;
//             stars are attention, so they weigh less. Only forks of it that were pushed
//             to count, because empty forks, like stars, can be bought.
//   work      log2(1 + commits ahead of upstream). A fork with no commits of its own
//             is a mirror, not a distro, and is not ranked at all.
//   declared  2 when the fork describes itself in DISTRO.md or carries the distro topic.
//   activity  1 when pushed in the last 30 days, then halves every 180 days, never
//             below 0.25.
//   drift     1 when in step with upstream, down to 0.7 at 10,000 commits behind.

export const RANKING_VERSION = 2;
const DAY = 86_400_000;
const log2 = (n) => Math.log2(1 + Math.max(0, n || 0));
const round = (n, places = 2) => Math.round(n * 10 ** places) / 10 ** places;

export function daysSince(iso, now) {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? Infinity : Math.max(0, (now - t) / DAY);
}

export function activity(pushedAt, now) {
  const days = daysSince(pushedAt, now);
  if (!Number.isFinite(days)) return 0.25;
  return 0.25 + 0.75 * 0.5 ** (Math.max(0, days - 30) / 180);
}

// Downloads of each release, weighed by the release's age on the same curve as activity,
// so a release people are fetching now counts for more than one from years ago.
export function currentDownloads(fork, now) {
  if (!fork.releaseDownloads) return fork.downloads ?? 0;
  return fork.releaseDownloads.reduce((sum, r) => sum + r.downloads * activity(r.publishedAt, now), 0);
}

// The forks of this fork that someone pushed to. Where those weren't counted, such as at
// the deepest level of forks listed, GitHub's count of all its forks stands in.
export const forksBuiltOn = (fork) => fork.builtOn ?? fork.forks;

export function reach(fork, now = Date.now()) {
  return 3 * log2(currentDownloads(fork, now)) + 2 * log2(fork.stars) + 3 * log2(forksBuiltOn(fork));
}

export function isDeclared(fork, topic) {
  return Boolean(fork.distro) || (fork.topics ?? []).includes(topic);
}

export function scoreFork(fork, now, topic) {
  const ahead = fork.compare?.ahead ?? 0;
  const behind = fork.compare?.behind ?? 0;
  const parts = {
    reach: reach(fork, now),
    work: log2(ahead),
    declared: isDeclared(fork, topic) ? 2 : 0,
    activity: activity(fork.pushedAt, now),
    drift: 1 - 0.3 * Math.min(1, Math.log10(1 + behind) / 4),
  };
  const score =
    (parts.reach + parts.work + parts.declared) * parts.activity * parts.drift * (fork.archived ? 0.5 : 1);
  return {
    score: round(score, 1),
    parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, round(v)])),
  };
}

// A cheap estimate used before comparing, to decide which forks are worth a compare call.
export function prescore(fork, now) {
  return (reach(fork, now) + (fork.distro ? 2 : 0) + 1) * activity(fork.pushedAt, now);
}

export function status(fork, now) {
  if (fork.archived) return 'archived';
  const days = daysSince(fork.pushedAt, now);
  if (days <= 90) return 'active';
  if (days <= 365) return 'quiet';
  return 'dormant';
}

// A fork whose last push is no later than its creation has never been pushed to.
export function isTouched(fork) {
  return Date.parse(fork.pushedAt) - Date.parse(fork.createdAt) > 60_000;
}
