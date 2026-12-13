// Checks each fork that carries its own changes against the upstream's Offshoot policy.
// Everything checked is public, so anyone can repeat the check: the files on the branch
// the fork's work is on, its license, its workflows, and its workflow runs.

import { parseDistro } from './distro.mjs';
import { mapLimit } from './map-limit.mjs';
import { ACTION_REPO, findOffshootUses, parsePolicy, POLICY_PATH, refVersion, rulesKey, satisfies } from './policy.mjs';

const BATCH = 15;
const DAY = 86_400_000;
const lit = (s) => JSON.stringify(s);

function filesQuery(batch) {
  const repos = batch.map((f, i) => {
    const [owner, name] = f.fullName.split('/');
    const at = (path) => lit(`${f.compare.branch}:${path}`);
    return `r${i}: repository(owner: ${lit(owner)}, name: ${lit(name)}) {
      licenseInfo { spdxId }
      policyFile: object(expression: ${at(POLICY_PATH)}) { ... on Blob { text } }
      distroFile: object(expression: ${at('DISTRO.md')}) { ... on Blob { text } }
      workflows: object(expression: ${at('.github/workflows')}) { ... on Tree { entries { name object { ... on Blob { text } } } } }
    }`;
  });
  return `query { ${repos.join('\n')} }`;
}

// Offshoot's release tags by commit, so a fork can pin a release by its full commit id.
async function releaseCommits(gh, actionRepo) {
  const map = new Map();
  try {
    for (let page = 1; page <= 10; page++) {
      const tags = await gh.rest(`/repos/${actionRepo}/tags?per_page=100&page=${page}`);
      for (const t of tags) if (/^v\d+\.\d+\.\d+/.test(t.name)) map.set(t.commit.sha.toLowerCase(), t.name.replace(/^v/, ''));
      if (tags.length < 100) break;
    }
  } catch {
    // Without the tags, only pins by tag name can be checked.
  }
  return map;
}

// How many of a workflow's recent runs to look through for one where Offshoot succeeded.
const RUNS_CHECKED = 5;

// When an allowed Offshoot last succeeded in this workflow. A run counts when the workflow
// file at that run's commit has an allowed Offshoot step, and that step succeeded: a step
// that was skipped doesn't count, and the rest of the run may fail, such as a deploy to
// Pages in a fork that has no Pages site.
async function lastAllowedRun(gh, fullName, file, since, allowedSteps) {
  try {
    const query = `status=completed&per_page=${RUNS_CHECKED}&created=${encodeURIComponent(`>=${since.slice(0, 10)}`)}`;
    const r = await gh.rest(`/repos/${fullName}/actions/workflows/${encodeURIComponent(file)}/runs?${query}`);
    const texts = new Map();
    for (const run of r.workflow_runs ?? []) {
      if (!texts.has(run.head_sha)) {
        const blob = await gh.rest(`/repos/${fullName}/contents/.github/workflows/${encodeURIComponent(file)}?ref=${run.head_sha}`).catch(() => null);
        texts.set(run.head_sha, Buffer.from(blob?.content ?? '', 'base64').toString('utf8'));
      }
      const names = new Set(allowedSteps(file, texts.get(run.head_sha)).map((u) => u.name));
      if (!names.size) continue;
      const { jobs = [] } = await gh.rest(`/repos/${fullName}/actions/runs/${run.id}/jobs?per_page=100`);
      for (const job of jobs) {
        if (job.steps?.some((step) => names.has(step.name) && step.conclusion === 'success')) return job.completed_at ?? run.updated_at;
      }
    }
  } catch {
    // Unreadable runs count as no run.
  }
  return null;
}

// The rules upstream has used lately. A fork that hasn't merged a change to them yet still
// keeps the rules for as long as it has to run Offshoot again (runWithinDays, or 30 days),
// so changing the rules doesn't drop every fork at once.
export async function recentRuleKeys(gh, repository, policy, now) {
  const keys = new Set([rulesKey(policy.rules)]);
  const since = now - (policy.rules.runWithinDays ?? 30) * DAY;
  try {
    const commits = await gh.rest(`/repos/${repository}/commits?path=${encodeURIComponent(POLICY_PATH)}&per_page=10`);
    for (const c of commits) {
      try {
        const blob = await gh.rest(`/repos/${repository}/contents/${POLICY_PATH}?ref=${c.sha}`);
        const old = parsePolicy(Buffer.from(blob.content ?? '', 'base64').toString('utf8'));
        if (old) keys.add(rulesKey(old.rules));
      } catch {
        // A version that was deleted or invalid accepts nothing.
      }
      // The newest version from before the window was still in force when it began.
      if (Date.parse(c.commit?.committer?.date) < since) break;
    }
  } catch {
    // Without the history, only the current rules count.
  }
  return keys;
}

const reason = (code, short, text) => ({ code, short, text });

export async function certifyForks(gh, forks, { policy, network, now, log, actionRepo = ACTION_REPO, acceptedRules }) {
  const { rules } = policy;
  const accepted = acceptedRules ?? new Set([rulesKey(rules)]);
  const tagCommits = rules.offshoot ? await releaseCommits(gh, actionRepo) : new Map();

  const batches = [];
  for (let i = 0; i < forks.length; i += BATCH) batches.push(forks.slice(i, i + BATCH));
  let done = 0;
  await mapLimit(batches, 3, async (batch) => {
    const data = await gh.graphql(filesQuery(batch));
    await Promise.all(
      batch.map(async (fork, i) => {
        const repo = data[`r${i}`] ?? {};
        const reasons = [];
        const offshoot = {};

        let forkPolicy = null;
        try {
          forkPolicy = parsePolicy(repo.policyFile?.text);
        } catch (err) {
          reasons.push(reason('policy-invalid', 'rules broken', `Its ${POLICY_PATH} is not valid: ${err.message.replace(`${POLICY_PATH}: `, '')}`));
        }
        if (!repo.policyFile?.text) reasons.push(reason('policy-missing', 'no rules file', `It has no ${POLICY_PATH}; merging upstream brings it in.`));
        else if (forkPolicy && !accepted.has(rulesKey(forkPolicy.rules))) reasons.push(reason('policy-changed', 'rules changed', `It changed the rules in ${POLICY_PATH}.`));

        const distro = parseDistro(repo.distroFile?.text);
        if (distro) fork.distro = distro;
        if (rules.distroFile && !(distro?.name || distro?.tagline)) {
          reasons.push(reason('distro-missing', 'no DISTRO.md', 'It has no DISTRO.md naming and describing it.'));
        }

        const license = repo.licenseInfo?.spdxId ?? null;
        if (rules.licenses && !rules.licenses.includes(license)) {
          const what = license && license !== 'NOASSERTION' ? `Its license, ${license},` : 'GitHub cannot tell its license, which';
          reasons.push(reason('license', 'license', `${what} is not ${rules.licenses.join(' or ')}.`));
        }

        if (rules.maxBehind !== null && fork.compare.behind > rules.maxBehind) {
          reasons.push(reason('behind', 'too far behind', `It is ${fork.compare.behind} commits behind upstream; the most allowed is ${rules.maxBehind}.`));
        }

        if (rules.offshoot) {
          const workflows = (repo.workflows?.entries ?? [])
            .filter((e) => /\.ya?ml$/i.test(e.name))
            .map((e) => ({ file: e.name, text: e.object?.text }));
          const uses = findOffshootUses(workflows, actionRepo).map((u) => ({ ...u, version: refVersion(u.ref, tagCommits) }));
          const allowed = uses.filter((u) => u.version && satisfies(u.version, rules.offshoot));
          if (!uses.length) {
            reasons.push(reason('offshoot-missing', 'no Offshoot', `It does not run ${actionRepo}.`));
          } else if (!allowed.length) {
            const u = uses[0];
            reasons.push(
              u.version
                ? reason('offshoot-version', `Offshoot ${u.version}`, `It runs Offshoot ${u.version}, outside the allowed ${rules.offshoot}.`)
                : reason('offshoot-unpinned', 'Offshoot unpinned', `It runs Offshoot from @${u.ref}, which is not a release; pin a release tag such as @v${rules.offshoot.match(/\d+\.\d+\.\d+/)?.[0] ?? '0.1.0'}.`),
            );
          } else {
            offshoot.version = allowed[0].version;
            offshoot.file = allowed[0].file;
            if (rules.runWithinDays) {
              const allowedSteps = (file, text) =>
                findOffshootUses([{ file, text }], actionRepo).filter((u) => {
                  const v = refVersion(u.ref, tagCommits);
                  return v && satisfies(v, rules.offshoot);
                });
              const since = new Date(now - rules.runWithinDays * DAY).toISOString();
              const files = [...new Set(allowed.map((u) => u.file))];
              const runs = await Promise.all(files.map((file) => lastAllowedRun(gh, fork.fullName, file, since, allowedSteps)));
              const last = runs.filter(Boolean).sort().at(-1) ?? null;
              offshoot.lastRun = last;
              if (!last || now - Date.parse(last) > rules.runWithinDays * DAY) {
                reasons.push(reason('offshoot-stale', 'no recent run', `Its Offshoot workflow has not run an allowed Offshoot successfully in the last ${rules.runWithinDays} days. Actions are off in new forks until the owner turns them on, and GitHub pauses scheduled runs in a repository with no activity for 60 days.`));
              }
            }
          }
        }

        fork.license = license;
        fork.certification = { certified: reasons.length === 0, reasons, offshoot };
      }),
    );
    done += batch.length;
    log(`Checked ${done} of ${forks.length} forks against the policy.`);
  });

  if (rules.excludeDescendants) {
    const failed = new Set(forks.filter((f) => !f.certification.certified).map((f) => f.fullName));
    for (const fork of forks) {
      for (let p = fork.parent; p && network.has(p); p = network.get(p)) {
        if (failed.has(p)) {
          fork.certification.reasons.push(reason('parent', 'parent excluded', `It was forked from ${p}, which breaks the rules.`));
          fork.certification.certified = false;
          break;
        }
      }
    }
  }
}
