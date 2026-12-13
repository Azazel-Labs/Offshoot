// Writes a report's files into a folder: the page, the table, the data and the badges.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderBadge, renderForkBadges, renderHtml, renderMarkdown } from './render.mjs';

export const VERSION = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8'),
).version;

export function writeSite(report, out, { top = 25 } = {}) {
  const markdown = renderMarkdown(report, { top });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'forks.json'), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(out, 'FORKS.md'), markdown);
  writeFileSync(join(out, 'index.html'), renderHtml(report));
  writeFileSync(join(out, 'badge.json'), `${JSON.stringify(renderBadge(report))}\n`);
  for (const { path, badge } of renderForkBadges(report)) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), `${JSON.stringify(badge)}\n`);
  }
  return markdown;
}

