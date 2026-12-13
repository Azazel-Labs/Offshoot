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

## Why forks

Supply chain attacks are inevitable. What makes them so dangerous is that open source is
grown as a monoculture crop. A few hero trees, projects that everything else grows under,
carry the whole field: one compromised maintainer, build script or release, and everything
downstream takes the same hit at once, the way one blight takes a field of a single crop.

If forking were the primary way software grows, and pull requests came second, it would be
normal for a fork to outshine its upstream, or to be the favorite of one community while
another prefers something else. The ecosystem would shift toward a healthier diversity:
many related versions of each project, tended by different people, trading changes with
each other all the time. Just as much sharing, a lot fewer hero trees, and a poisoned
release reaches one branch of the family instead of all of it.

Diversity only helps if people can find the forks worth using and trust what they find.
Offshoot shows which forks people actually use, and lets an upstream certify the ones that
keep to its rules, so a look-alike fork made to spread malware can't get the upstream's
badge, and anyone can check a fork in one click. Trading has to be easy: every fork on the
page links to the changes it has that upstream doesn't, ready to try or take, and to the
upstream changes it hasn't taken, because a fix has to travel through the family too.

Offshoot must not become a hero tree itself. It has no dependencies, it only reads, and
the example workflow runs it in a job of its own with a read-only token, apart from the
job that deploys.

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
6. **Certifies forks**, if the upstream has a policy: it checks every fork against the
   upstream's rules, leaves out the ones that break them, and publishes a badge for each fork
   that only the upstream's run can award. See [Certified forks](#certified-forks).

Nothing is committed back to your repository. The page is published to GitHub Pages.

## Use it in your project

Copy [`examples/distros.yml`](examples/distros.yml) into your repository's
`.github/workflows/`, set Settings → Pages → Source to **GitHub Actions**, and run it once
from the Actions tab. It then runs weekly.

Then link it from your README:

```markdown
[![Distros](https://img.shields.io/endpoint?url=https://OWNER.github.io/REPO/badge.json)](https://OWNER.github.io/REPO/)
```

### A site you already publish

A Pages deploy replaces the whole site, so the distros have to go out with it. Keep
Offshoot in a workflow of its own that saves its output as an artifact, and have your Pages
workflow put the newest one into a folder of the site:

```yaml
# .github/workflows/distros.yml
on:
  schedule: [{ cron: '17 6 * * 1' }]
  workflow_dispatch:
permissions:
  contents: read
jobs:
  list:
    runs-on: ubuntu-latest
    steps:
      - uses: Azazel-Labs/Offshoot@v0.3.0
        with: { output-dir: distros }
      - uses: actions/upload-artifact@v7
        with: { name: distros, path: distros, retention-days: 90 }
```

Then run the Pages workflow when it finishes (`on: workflow_run: workflows: [distros]`), and
in it download the newest `distros` artifact into the site before uploading it. This keeps
the list from depending on how your site is built, and it runs in a fork as it is, which is
what certification asks of forks. [Hoard](https://github.com/Azazel-Labs/Hoard/tree/main/.github/workflows)
works this way: `distros.yml` lists, and `pages.yml` deploys.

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
| `policy` | `.github/offshoot.json` | A policy file to use instead of the repository's own. |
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

## Certified forks

An upstream can set rules for the forks it lists by adding `.github/offshoot.json`:

```json
{
  "rules": {
    "offshoot": ">=0.1.0 <1.0.0",
    "runWithinDays": 30,
    "distroFile": true,
    "licenses": ["MIT-0"],
    "maxBehind": null,
    "excludeDescendants": false
  },
  "listing": "certified"
}
```

Every fork receives the file with the code. A fork is **certified** when, on the branch its
work is on:

| Rule | The fork |
|---|---|
| always | keeps the same rules in `.github/offshoot.json`, so it passes them on to its own forks. Rules the upstream used in the last `runWithinDays` days (or 30) still count, so forks have time to merge a change |
| `distroFile` | has a `DISTRO.md` naming and describing it |
| `licenses` | has one of these licenses, as GitHub detects it (`null` for any) |
| `offshoot` | runs `Azazel-Labs/Offshoot` pinned to a release in this range, by tag (`@v0.1.0`) or by that release's full commit. A branch such as `@main` doesn't count, because it can change under the fork. From 0.3.1 on, Offshoot's releases are immutable: no one, us included, can move a tag or change a release once it is published, so a tag always runs the code it ran when you pinned it |
| `runWithinDays` | has had a run of that workflow in this many days where the Offshoot step succeeded, so it really lists its own forks by the same rules. A skipped step doesn't count; the rest of the run may fail, such as a deploy in a fork without Pages |
| `maxBehind` | is no more than this many commits behind upstream (`null` for no limit) |
| `excludeDescendants` | was not forked from a fork that breaks the rules (off by default: only the fork that breaks a rule is left out, not the forks made from it) |

With `"listing": "certified"`, only certified forks are listed and ranked; the rest are
left out of the page and `FORKS.md`, and listed with their reasons in `forks.json` and the
job summary. With `"listing": "all"`, every fork is listed and the certified ones are
marked.

### Badges

Each run writes a [shields.io endpoint](https://shields.io/badges/endpoint-badge) for every
fork it checked, at `badges/<owner>/<repo>.json` in the upstream's site. A fork puts it in
its README:

```markdown
[![Hoard distro](https://img.shields.io/endpoint?url=https://azazel-labs.github.io/Hoard/distros/badges/OWNER/REPO.json)](https://azazel-labs.github.io/Hoard/distros/)
```

It shows `certified · #3` while the fork keeps to the rules, and the broken rule, such as
`not listed · license`, from the first run that finds one. The badge lives in the upstream's
site and is written by the upstream's run, so a fork can't change what it says. A fork
could still paint a look-alike image, so the real badge links to the upstream's page with
the fork filled in: one click checks it again, against the upstream's latest run. The page
has the same box for anyone to check a fork and copy its badge.

A fork that runs Offshoot gets the same powers over its own forks. The upstream checks
that it does, and the fork's page, ranked by the same rules, lists its own forks.

To get a fork certified, its owner merges upstream, which brings the rules and the workflow
that runs Offshoot, adds a `DISTRO.md`, turns on Actions in the fork's Actions tab (they
are off in new forks) and runs the workflow once. GitHub pauses scheduled workflows in a
public repository with no activity for 60 days, so a fork that stops changing loses its
badge `runWithinDays` later, until it runs again.

## How forks are ranked

```
score = (reach + work + declared) × activity × drift × (archived ? 0.5 : 1)

reach     3·log2(1 + release downloads) + 2·log2(1 + stars) + 3·log2(1 + forks pushed to)
work      log2(1 + commits ahead of upstream)
declared  2 if the fork has a DISTRO.md or the distro topic
activity  1 if pushed in the last 30 days, halving every 180 days, at least 0.25
          (each release's downloads are weighed by its age the same way)
drift     1 when in step with upstream, down to 0.7 at 10,000 commits behind
```

Release downloads and a fork's own forks count most, because they are people using it and
building on it. Only forks of it that someone pushed to count: an empty fork costs nothing
to make, and both empty forks and stars can be bought. Stars are attention, so they count
less. (At the deepest level of forks listed, `max-depth`, a fork's own forks aren't listed,
so GitHub's count of them stands in.) Everything is on a log scale so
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
- Certification reads what is public: a fork's files, workflows and the result of its
  runs. It shows the fork is set up to keep to the rules, not that every page it publishes
  was made by an untouched Offshoot.
- Stars and forks can be bought. Only forks that were pushed to count, and everything is on
  a log scale, but on a network without a policy a fork with bought stars, or forks someone
  scripted pushes to, can still rank higher than it should. A policy with `"listing": "certified"` lists only forks that keep the rules.
- A fork whose history was rewritten shares no commit with upstream and can't be compared.
  The page says how many there were.
