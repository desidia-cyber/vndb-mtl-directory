# VNDB MTL Directory (Auto-Updating Static Website + Optional Userscript)

VNDB excludes machine-translated (`mtl = true`) releases from language filters (`lang = en`, etc.) on both `https://vndb.org/v` and the Kana API, and provides no `mtl` filter.

This project provides a **free, self-updating static website hosted on GitHub Pages** so anyone can browse, search, and filter all AI / MTL visual novel translations on VNDB directly in their browser — **no browser extensions, no userscripts, no server to pay for, and zero VNDB API hammering**.

---

## How It Works

1. **Once per day (10:30 UTC)** — right after VNDB publishes its daily dump — GitHub Actions runs [`.github/workflows/deploy-pages.yml`](./.github/workflows/deploy-pages.yml).
2. [`scripts/build-site-data.mjs`](./scripts/build-site-data.mjs) downloads VNDB's official daily dump (`https://dl.vndb.org/dump/vndb-db-latest.tar.zst`) **once**, extracts all VNs with at least one `mtl = true` release (along with titles, ratings, vote counts, length, platforms, non-spoiler tags, cover image IDs, NSFW flags, human-translated languages, and MTL release links), and writes:
   - `site/data/catalog.json` — rich catalog for the website
   - `site/data/first.json` — first page of the default view, so results appear before the catalog finishes downloading
   - `site/data/tags.json` / `site/data/tag-desc.json` — tag tree, and tag descriptions (loaded last)
   - `site/data/mtl-index.json` — compact index compatible with the optional userscript
   - `site/data/script-context.json` — synopsis and cast of the VNs with a hosted script, for the LLM eval packets
3. [`scripts/build-eval-packets.mjs`](./scripts/build-eval-packets.mjs) writes a self-contained evaluation prompt for every hosted script (`site/scripts/<id>/eval.txt`) and every pair of scripts of one VN (`site/scripts/compare/`). The reader's **Copy for LLM** button copies that text: task and score scale, story and cast, checks of the whole script, and about 500 lines sampled evenly from start to end. AI model names are left out so they don't bias the judge.
4. [`scripts/optimize-site.mjs`](./scripts/optimize-site.mjs) minifies the JS/CSS (esbuild), inlines the CSS into the page, and stamps the service worker with the build version.
   - If a change breaks tabs still running the previous version (renamed files, new data formats), bump `RELOAD_EPOCH` in [`site/sw.js`](./site/sw.js). Open tabs then reload once on their own when the new version arrives, so visitors don't need to hard-refresh.
5. GitHub Actions deploys `site/` directly to **GitHub Pages** (`https://<your-username>.github.io/<repo-name>/`).
6. All searching, filtering, sorting, and pagination run **instantly in the user's browser** with **zero live requests to VNDB's API or `query.vndb.org`**.

## Website Features

- **Instant search**: Search by English/romanized title, original title (Japanese/Chinese/etc.), aliases, VN ID (`v1278`), or MTL release name.
- **Language selector**: Defaults to English (`en`), with every MTL language on VNDB and live VN counts.
- **MTL-Only filter**: Isolate VNs whose *only* translation in that language is MTL (no complete human translation exists yet; partial human TLs don't count, since they may never be finished).
- **Released only by default**: Announced MTL releases with a future or TBA date are hidden, so they don't crowd the top of the list. Turn off **Already released only** to see them.
- **Recently added to VNDB**: a compact panel of the newest entries by the day they were added to VNDB, so releases added long after they came out don't get lost in the date-sorted list (those have their release date highlighted).
- **Rich filters**: Release type (complete / patch / standalone / fan / official translation), VN length, platform, minimum Bayesian rating, minimum vote count, and interactive tag include/exclude (`-TagName`).
- **Grid & Table views**, **NSFW cover blur** (on by default, click any cover to reveal), and **shareable URL filters**.
- **Fast on slow connections (even 2G)**: the first page of results comes from a ~13 KB snapshot (`data/first.json`) and shows in a few seconds, while the full catalog streams in behind it with a progress readout. Covers use VNDB's 256px thumbnails, tag descriptions load last, and a service worker makes repeat visits instant and lets the site work offline.

---

## Host It Free on GitHub Pages (2-Minute Setup)

1. **Create a public GitHub repository** (e.g. `vndb-mtl-directory`) and push this project to the `main` branch.
2. In your GitHub repo, go to **Settings → Pages**:
   - Under **Build and deployment → Source**, select **GitHub Actions**.
3. Go to the **Actions** tab, select **Build & Deploy VNDB MTL Website to GitHub Pages**, and click **Run workflow** to trigger the first build immediately.
4. After ~1–2 minutes, your site will be live at:
   ```
   https://<your-username>.github.io/<repo-name>/
   ```
   From then on, it updates **automatically every day at 10:30 UTC** for free.

---

## Local Development / Testing

If you have `curl`, `tar`, and `zstd` installed (e.g., WSL, macOS, Linux, or Windows with zstd):

```bash
node scripts/build-site-data.mjs --out-dir site/data
npx serve site
```

---

## Adding a JP ⇄ EN Script (side-by-side reader)

VNs with a script get a **JP ⇄ EN script** button on their card, and the **Has JP ⇄ EN script** toggle under the filters lists them all.
The reader shows Japanese and English line by line, with chapter and scene navigation, search within a scene or across the whole script, and links to individual lines.

To add a script, export it as an `.xlsx` workbook with one sheet per chapter. Each sheet needs a `Japanese` column and an `English…` column. These columns are optional: `Speaker (JP)` / `Speaker JP` / `Speaker (EN)` / `Speaker EN` / `Speaker tag`, `File` / `Script` (scene), `Section` / `Label`, `Kind` / `Type`, `Notes`. The header can sit a few rows down (below a title). Ruby markup (`≪漢字／かんじ≫`) is reduced to the base text, `literal` rows (UI/engine strings) are skipped, speaker names written inside the line (`幸仁「…」`) move to the speaker column, and a Japanese fragment whose note says "See English on row N" is merged into row N. Then run:

```bash
pip install openpyxl
python scripts/import-script-xlsx.py "My VN script.xlsx" --vid v12345 --id my-vn --title "My VN" --release r123456
git add site/scripts && git commit -m "Add My VN script" && git push
```

The importer writes `site/scripts/<id>/` (an outline plus the scenes in ~96 KB chunk files, so the reader downloads only the scene being read) and registers the script in `site/scripts/index.json`. Running it again with the same `--id` replaces that script; `--from-json` re-chunks an already imported script without the workbook.

Scripts already published elsewhere are linked rather than hosted. For example, the [MAO Translations](https://mao-tls.github.io/) titles (Umineko, Tsukihime, Fate/stay night, WHITE ALBUM 2, …) are listed in `site/scripts/index.json` with a `url` pointing to MAO's own side-by-side script page. Their cards show the same **JP ⇄ EN script** pill, labelled with the site it opens (e.g. "· MAO Translations ↗"), and it opens that site in a new tab. To add one, append an entry like this:

```json
{ "id": "mao-tsukihime", "vid": "v7", "title": "Tsukihime", "releases": ["r162896"], "url": "https://mao-tls.github.io/tsukihime/script/", "source": "MAO Translations" }
```

`releases` names the VNDB release(s) whose English the script uses; that release's row on the card gets a **Script** marker, so it's clear which translation the comparison is for. A VN can have several scripts (each gets its own pill).

---

## Optional: VNDB.org Userscript

If you also want MTL search directly inside `https://vndb.org/v`, [`vndb-mtl-search.user.js`](./vndb-mtl-search.user.js) is included in this repository. Once your GitHub Pages site is live, you can point the userscript's **Index & Sync → Option 2** URL to:

```
https://<your-username>.github.io/<repo-name>/data/mtl-index.json
```
