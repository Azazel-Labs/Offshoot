# Offshoot

Open source is moving from pull requests to forks. People take a project and make the app
they want, the way Linux distributions take the same kernel and tools and make something
different for different people. The upstream project becomes a base, and its forks
become the products people actually choose between.

GitHub already records the most important part of this: every fork stays linked to the
project it came from. But the forks are hard to see. The fork list is buried under
Insights, shows only direct forks, and can't tell a fork with a year of work in it from
one that someone clicked and forgot. Search hides forks entirely.

Offshoot is a GitHub Action that finds the forks of a repository that carry changes of
their own, ranks them, and publishes them as a page, so anyone arriving at the project can
find the fork made for them.

## What it does

1. **Lists the whole fork network**, forks of forks included.
2. **Drops forks that were never pushed to**, which in a popular project is most of them.
3. **Compares each remaining fork with upstream** to count the commits it has that upstream
   doesn't (ahead) and the upstream commits it hasn't taken (behind). A fork with nothing
   ahead only mirrors upstream and is not listed. When a fork people use keeps its own work
   on a branch other than its default, that branch is compared instead.
4. **Ranks the rest** by how many people use and build on them, and how recently they were
   worked on.
5. **Writes** `index.html` (a page for GitHub Pages), `FORKS.md` (also added to the job
   summary), `forks.json` (all the data) and `badge.json` (a
   [shields.io endpoint](https://shields.io/badges/endpoint-badge) showing how many
   distros there are).

Nothing is committed back to your repository. The page is published to GitHub Pages.

## Use it in your project

Copy [`examples/distros.yml`](examples/distros.yml) into your repository's
`.github/workflows/`, set Settings → Pages → Source to **GitHub Actions**, and run it once
from the Actions tab. It then runs weekly.

If your repository already publishes a Pages site, add the step to that workflow instead
and write into a folder of the site:

```yaml
- uses: Azazel-Labs/Offshoot@v0.1.0
  with:
    output-dir: site/distros
```

Then link it from your README:

```markdown
[![Distros](https://img.shields.io/endpoint?url=https://OWNER.github.io/REPO/badge.json)](https://OWNER.github.io/REPO/)
```

### Inputs

| Input | Default | |
|---|---|---|
| `repository` | the current repository | The upstream to scan, as `owner/name`. |
| `token` | the workflow token | It can read any public fork network. |
| `output-dir` | `offshoot-site` | Where to write the files. |
| `topic` | `<name>-distro` | The topic forks add to declare themselves distros. |
| `max-forks` | `10000` | Stop listing after this many forks. |
| `max-depth` | `3` | How many levels of forks of forks to follow. |
| `max-compare` | `500` | Compare at most this many forks with upstream, most promising first. |
| `top` | `25` | How many forks to list in `FORKS.md` and the job summary. |

The workflow token allows 1,000 REST requests an hour, and each compare is one. On a
network with more active forks than `max-compare`, the page says how many were left out.

## Make your fork a distro

Add a `DISTRO.md` to the root of your fork's default branch, so the page shows a name and a
pitch instead of a repository path:

```markdown
---
name: Hoard for Photographers
tagline: Hoard with RAW previews and a darkroom-style viewer.
for: Photographers with large RAW libraries
tracks: Merges upstream main weekly
---

Anything else you want people to know.
```

Or add the upstream's distro topic (such as `hoard-distro`) to your fork. Either one marks
the fork as **declared** and adds to its score. A repository with the topic is still
listed if it is later detached from the fork network, under "Outside the fork network".

## How forks are ranked

```
score = (reach + work + declared) × activity × drift × (archived ? 0.5 : 1)

reach     3·log2(1 + release downloads) + 2·log2(1 + stars) + 3·log2(1 + forks)
work      log2(1 + commits ahead of upstream)
declared  2 if the fork has a DISTRO.md or the distro topic
activity  1 if pushed in the last 30 days, halving every 180 days, at least 0.25
          (each release's downloads are weighed by its age the same way)
drift     1 when in step with upstream, down to 0.7 at 10,000 commits behind
```

Release downloads and a fork's own forks count most, because they are people using it and
building on it. Stars are attention, so they count less. Everything is on a log scale so
one huge number can't swamp the rest. Each part of every score is in `forks.json` and in
the tooltip on the page.

## Run it locally

Node 22 or later, no dependencies. It uses `GITHUB_TOKEN`, `GH_TOKEN`, or your
`gh auth login` session.

```sh
node src/main.mjs --repository Klipper3d/klipper --out offshoot-site
```

Every input above also works as a flag, such as `--max-compare 1000`.

## Limits

- Only public fork networks, or private ones the token can read.
- Ahead and behind compare one branch per fork: the default, or for forks people use, the
  most recently updated branch when the default only mirrors upstream.
- A fork whose history was rewritten shares no commit with upstream and can't be compared.
  The page says how many there were.
