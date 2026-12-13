// An upstream's Offshoot policy: the rules a fork must keep to be certified and listed.
// It lives in the upstream repository at .github/offshoot.json, so every fork receives it
// with the code, and a fork that keeps it unchanged passes the same rules on to its own
// forks.
//
//   {
//     "rules": {
//       "offshoot": ">=0.1.0 <1.0.0",
//       "runWithinDays": 30,
//       "distroFile": true,
//       "licenses": ["MIT-0"],
//       "maxBehind": null,
//       "excludeDescendants": false
//     },
//     "listing": "certified"
//   }

export const POLICY_PATH = '.github/offshoot.json';
export const ACTION_REPO = 'Azazel-Labs/Offshoot';

const DEFAULT_RULES = {
  offshoot: null,
  runWithinDays: 30,
  distroFile: true,
  licenses: null,
  maxBehind: null,
  excludeDescendants: false,
};

const fail = (msg) => {
  throw new Error(`${POLICY_PATH}: ${msg}`);
};

export function parsePolicy(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    fail(`isn't valid JSON (${err.message}).`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('must be a JSON object.');
  const given = raw.rules ?? {};
  if (typeof given !== 'object' || Array.isArray(given)) fail('"rules" must be an object.');
  for (const key of Object.keys(given)) if (!(key in DEFAULT_RULES)) fail(`"rules" has an unknown rule, "${key}". Known rules: ${Object.keys(DEFAULT_RULES).join(', ')}.`);

  const rules = { ...DEFAULT_RULES, ...given };
  if (rules.offshoot !== null) {
    if (typeof rules.offshoot !== 'string') fail('"offshoot" must be a version range such as ">=0.1.0 <1.0.0", or null.');
    parseRange(rules.offshoot);
  }
  if (rules.runWithinDays !== null && !(Number.isInteger(rules.runWithinDays) && rules.runWithinDays > 0)) fail('"runWithinDays" must be a whole number of days, or null.');
  if (typeof rules.distroFile !== 'boolean') fail('"distroFile" must be true or false.');
  if (rules.licenses !== null && !(Array.isArray(rules.licenses) && rules.licenses.every((l) => typeof l === 'string'))) fail('"licenses" must be a list of SPDX ids such as ["MIT-0"], or null for any.');
  if (rules.maxBehind !== null && !(Number.isInteger(rules.maxBehind) && rules.maxBehind >= 0)) fail('"maxBehind" must be a whole number of commits, or null.');
  if (typeof rules.excludeDescendants !== 'boolean') fail('"excludeDescendants" must be true or false.');

  const listing = raw.listing ?? 'certified';
  if (listing !== 'certified' && listing !== 'all') fail('"listing" must be "certified" or "all".');
  return { rules, listing };
}

// The rules in one canonical form, so a fork's copy can be checked against upstream's
// whatever its key order or whitespace.
export function rulesKey(rules) {
  return JSON.stringify(Object.keys(DEFAULT_RULES).map((k) => [k, rules[k] ?? DEFAULT_RULES[k]]));
}

// Plain-language descriptions of the rules, for the page.
export function describeRules(rules) {
  const out = ['Keeps this repository\'s Offshoot rules in .github/offshoot.json unchanged.'];
  if (rules.distroFile) out.push('Describes itself in a DISTRO.md with a name and a pitch.');
  if (rules.licenses) out.push(`Is licensed under ${rules.licenses.join(' or ')}.`);
  if (rules.offshoot) {
    const within = rules.runWithinDays ? `, and has run it successfully in the last ${rules.runWithinDays} days` : '';
    out.push(`Runs Offshoot pinned to a release in ${rules.offshoot}${within}, so it lists its own forks by the same rules.`);
  }
  if (rules.maxBehind !== null) out.push(`Is no more than ${rules.maxBehind} commits behind upstream.`);
  if (rules.excludeDescendants) out.push('Was not forked from a fork that breaks these rules.');
  return out;
}

// --- Versions -------------------------------------------------------------------------

export function parseVersion(v) {
  const m = String(v).trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  return m ? { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ?? null } : null;
}

export function compareVersions(a, b) {
  for (const k of ['major', 'minor', 'patch']) if (a[k] !== b[k]) return a[k] - b[k];
  if (a.pre === b.pre) return 0;
  if (a.pre === null) return 1;
  if (b.pre === null) return -1;
  return a.pre < b.pre ? -1 : 1;
}

export function parseRange(range) {
  const parts = range.trim().split(/\s+/);
  return parts.map((p) => {
    const m = p.match(/^(>=|<=|>|<|=)?(.+)$/);
    const version = m && parseVersion(m[2]);
    if (!version) fail(`"${p}" in the offshoot range isn't a comparison such as >=0.1.0.`);
    return { op: m[1] ?? '=', version };
  });
}

export function satisfies(version, range) {
  const v = typeof version === 'string' ? parseVersion(version) : version;
  if (!v) return false;
  return parseRange(range).every(({ op, version: w }) => {
    const c = compareVersions(v, w);
    return { '>=': c >= 0, '<=': c <= 0, '>': c > 0, '<': c < 0, '=': c === 0 }[op];
  });
}

// --- Finding Offshoot in a fork's workflows --------------------------------------------

// Every `uses: Azazel-Labs/Offshoot@<ref>` step in the given workflow files, with the name
// GitHub shows for it in a run: its own name, or "Run Azazel-Labs/Offshoot@<ref>".
export function findOffshootUses(workflows, actionRepo = ACTION_REPO) {
  const repo = actionRepo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const usesRe = new RegExp(`^(\\s*)(-\\s+)?uses:\\s*['"]?(${repo}@([^\\s'"#]+))`, 'i');
  const found = [];
  for (const { file, text } of workflows) {
    const lines = (text ?? '').split(/\r?\n/);
    lines.forEach((line, i) => {
      const m = line.match(usesRe);
      if (!m) return;
      // The column the step's keys start at, and the line its dash is on.
      const col = m[1].length + (m[2]?.length ?? 0);
      const keyAt = (l) => {
        const d = l.match(/^(\s*)-\s+/);
        if (d && d[0].length === col) return { key: l.slice(col), dash: true };
        return l.match(/^\s*/)[0].length === col ? { key: l.slice(col), dash: false } : null;
      };
      let start = i;
      while (start >= 0 && !keyAt(lines[start])?.dash) {
        const l = lines[start];
        if (l.trim() && !l.trim().startsWith('#') && l.match(/^\s*/)[0].length < col) break;
        start--;
      }
      if (start < 0 || !keyAt(lines[start])?.dash) start = i;
      let name = null;
      for (let j = start; j < lines.length; j++) {
        const l = lines[j];
        if (j > start && l.trim() && !l.trim().startsWith('#') && (l.match(/^\s*/)[0].length < col || keyAt(l)?.dash)) break;
        const n = keyAt(l)?.key.match(/^name:\s*(.*?)\s*(?:\s#.*)?$/);
        if (n) name = n[1].replace(/^(['"])(.*)\1$/, '$2');
      }
      found.push({ file, ref: m[4], name: name || `Run ${m[3]}` });
    });
  }
  return found;
}

// The release a ref names: a vX.Y.Z tag, or the full commit of one. A branch such as
// @main can change under the fork at any time, so it never counts.
export function refVersion(ref, tagCommits) {
  if (/^v?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(ref)) return parseVersion(ref) ? ref.replace(/^v/, '') : null;
  if (/^[0-9a-f]{40}$/i.test(ref)) return tagCommits.get(ref.toLowerCase()) ?? null;
  return null;
}
