// Raises the version in package.json, the one place it lives, and the pins in the docs. Pushing the change to main
// is what releases it: once CI passes, auto-release tags the commit and publishes it.
//   node scripts/bump.mjs patch|minor|major|X.Y.Z

import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../package.json', import.meta.url);
const text = readFileSync(file, 'utf8');
const pkg = JSON.parse(text);
const [major, minor, patch] = pkg.version.split(/[.-]/).map(Number);
const arg = process.argv[2];

const next = {
  patch: `${major}.${minor}.${patch + 1}`,
  minor: `${major}.${minor + 1}.0`,
  major: `${major + 1}.0.0`,
}[arg] ?? arg;

if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(next ?? '')) {
  console.error('Usage: node scripts/bump.mjs patch|minor|major|X.Y.Z');
  process.exit(1);
}
writeFileSync(file, text.replace(`"version": "${pkg.version}"`, `"version": "${next}"`));

// The README and the example pin the release people should copy; keep them on this one.
for (const doc of ['../README.md', '../examples/distros.yml']) {
  const url = new URL(doc, import.meta.url);
  const before = readFileSync(url, 'utf8');
  writeFileSync(url, before.replace(/Azazel-Labs\/Offshoot@v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?/g, `Azazel-Labs/Offshoot@v${next}`));
}
console.log(`${pkg.version} -> ${next}. Commit and push to main to release v${next}.`);
