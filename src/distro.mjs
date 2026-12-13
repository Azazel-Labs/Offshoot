// DISTRO.md is how a fork describes itself: a name, a one-line pitch, who it is for and
// how it follows upstream. Front matter is optional; without it the first heading is the
// name and the first paragraph is the pitch.
//
//   ---
//   name: Hoard for Photographers
//   tagline: Hoard with RAW previews and a darkroom-style viewer.
//   for: Photographers with large RAW libraries
//   tracks: Upstream main, merged weekly
//   ---

const FIELDS = { name: 'name', tagline: 'tagline', pitch: 'tagline', for: 'audience', audience: 'audience', tracks: 'tracks' };

function unquote(value) {
  const m = value.match(/^(['"])(.*)\1$/);
  return m ? m[2] : value;
}

function plain(markdown) {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseDistro(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  let body = text.replace(/^﻿/, '');
  const meta = {};

  const front = body.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (front) {
    for (const line of front[1].split(/\r?\n/)) {
      const kv = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/);
      const key = kv && FIELDS[kv[1].toLowerCase()];
      if (key && kv[2].trim()) meta[key] = unquote(kv[2].trim());
    }
    body = body.slice(front[0].length);
  }

  let heading = null;
  let paragraph = null;
  for (const block of body.split(/\r?\n\s*\r?\n/)) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    const h = trimmed.match(/^#{1,6}\s+(.+)$/m);
    if (h && trimmed.startsWith('#')) {
      heading ??= plain(h[1]);
      continue;
    }
    if (/^(<!--|```|\||[-*+] |>)/.test(trimmed)) continue;
    const text = plain(trimmed);
    if (!text) continue;
    paragraph = text;
    break;
  }

  return {
    name: meta.name ?? heading ?? null,
    tagline: meta.tagline ?? paragraph ?? null,
    audience: meta.audience ?? null,
    tracks: meta.tracks ?? null,
  };
}
