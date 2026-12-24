# Movie Library — Requirements for Claude Code

Nov 20, 2026 · @Corey Becker

The plan is two tools joined by two CSV files. **Domata** gets a general **Media** module any household can use, with Movies as its first category (TV next; music or other formats possibly later). For movies it offers a curated catalog of the top 3,000+, a personal pairwise ranking, personal lists such as "My top 100," and a household "we own this" status. A separate **personal tool**, for Corey only, handles everything that depends on his own accounts and hardware: reading the digital lockers and Jellyfin, checking prices daily and sending deal alerts. Domata's ranking export feeds the personal tool; the personal tool writes an ownership file that Domata imports.

**For Claude Code:** the Domata repo gets this Overview plus Domata: Media module, saved as `docs/domains/media.md`. The personal tool's repo gets this Overview plus Personal deal tool, saved as `docs/requirements.md`. Both build to the file formats below exactly. Where a tab says **Decide**, stop and ask Corey.

## How the two tools fit

&#91;embedded content: hand-off between Domata and the personal tool\]

Domata exports your ranking; the personal tool uses it to decide what to watch prices for. The personal tool writes an ownership file; importing it into Domata keeps "we own this" accurate. Both hand-offs are manual file moves for now.

## File formats

All the files are UTF-8 CSV with a header row, commas and standard quoting (RFC 4180). Column names are fixed. Extra columns are ignored; a missing required column rejects the file with a clear message. Movies are matched by `tmdb_id`, then `imdb_id`. `title` and `year` are there for people reading the file and for the import preview, never for matching.

**1. Ranking export (Domata → personal tool).** "Export my ranking" on Domata's Media → Movies → Rank page. One row per movie in the person's active ranking (Love it, Like it, It's fine), in rank order. File name: `domata-movies-ranking-YYYY-MM-DD.csv` (each media category exports its own file). Exporting a media list uses the same columns, with `rank` = position in that list.

| Column | Example | Notes |
| --- | --- | --- |
| `rank` | 1 | 1 = favorite |
| `tmdb_id` | 949 | Required |
| `imdb_id` | tt0113277 |  |
| `title` | Heat |  |
| `year` | 1995 |  |
| `tier` | LOVE | LOVE / LIKE / OKAY |
| `rating` | 1612.4 | Elo rating |
| `comparisons` | 14 |  |
| `household_status` | OWNED | OWNED / NOT\_OWNED, from Domata's ownership |
| `owned_on` | DISC;MOVIES\_ANYWHERE | Where the household owns it, semicolon-separated (values below); blank when not owned |
| `best_format` | BLURAY | UHD\_BLURAY / BLURAY / DVD / DIGITAL; blank when not owned |
| `rt_critic_score` | 88 | Blank when unknown |

**3. Library export (Domata → personal tool, 2026-12-23).** **Export** on any of the views (My favorites, My collection, My wish list, All movies, and Edit media → Catalog): every movie the view shows, all pages, with its search, filters and sort. My favorites unfiltered is every movie the person has ranked, owned or not, in rank order. File name: `domata-movies-<view>-YYYY-MM-DD.csv` (`favorites`, `collection`, `wishlist`, `all`). It starts with format 1's twelve columns, so anything reading format 1 reads it too, except that `rank`, `rating` and `comparisons` are blank for a movie that isn't ranked, and `tier` is any answer (LOVE / LIKE / OKAY / NOT\_FOR\_ME / NOT\_SEEN; blank if not sorted yet). Then:

| Column | Example | Notes |
| --- | --- | --- |
| `wanted` | true | The person marked Want it |
| `on_wish_list` | false | Not owned, and wanted or loved or liked |
| `metascore` | 76 | Blank when unknown |
| `imdb_rating` | 8.3 |  |
| `imdb_votes` | 750000 |  |
| `box_office_usd` | 187436818 | Worldwide, as TMDB has it (not adjusted for inflation); blank when unknown |
| `original_language` | en | ISO 639-1 |
| `popularity_rank` | 120 | The catalog's rank (votes and box office) |
| `genres` | Crime;Drama | Semicolon-separated |
| `runtime_min` | 170 |  |

**2. Ownership import (personal tool → Domata).** Written by the personal tool's `export-domata` command; imported on Domata's Media → Movies → Import/Export page. One row per movie the household owns, plus optional rows marking a movie not owned.

| Column | Example | Notes |
| --- | --- | --- |
| `media_type` | MOVIE | Optional; defaults to MOVIE. Must match the category the file is imported into. Leaves room for TV and other types later |
| `tmdb_id` | 949 | Required unless `imdb_id` is given |
| `imdb_id` | tt0113277 |  |
| `title` | Heat | For people; not used to match |
| `year` | 1995 |  |
| `status` | OWNED | OWNED / NOT\_OWNED |
| `owned_on` | DISC;MOVIES\_ANYWHERE | Semicolon-separated: DISC, MOVIES\_ANYWHERE, FANDANGO\_AT\_HOME, APPLE\_TV, GOOGLE\_TV, PRIME\_VIDEO, OTHER. Blank when NOT\_OWNED |
| `best_format` | UHD\_BLURAY | The best disc format when `owned_on` includes DISC (UHD\_BLURAY / BLURAY / DVD), otherwise DIGITAL; blank when NOT\_OWNED |

Physical vs. digital is never a separate column: it follows from `owned_on` (DISC = physical; anything else = digital).

**How Domata applies an ownership import**

- A preview comes first: counts of newly owned, format changes, now not owned, unchanged, not in the catalog, and invalid rows. Nothing changes until the person confirms.
- Only movies in the file change, unless the person ticks "Treat movies missing from this file as not owned" (off by default).
- Rows for movies that aren't in the catalog are skipped and offered as a download, so a superuser can add those movies.
- Every change records `source = IMPORT` and who imported it. Re-importing the same file changes nothing.

## Decisions so far

- Domata gets a **Media** module at the top of its nav. Movies is the first category; TV comes next, and music or other formats may follow. The data model and pages use a media type throughout, so a new category is a registry entry, not a redesign.
- Domata holds only what any household can use: media catalogs, personal rankings, personal lists and household ownership. Nothing in Domata depends on one family's accounts or hardware.
- Everything tied to Corey's accounts and hardware lives in a personal tool that runs at home: digital lockers, Jellyfin, price checks, deal alerts and the budget. Its interface is commands, a daily email and a generated HTML report.
- The two exchange CSV files by hand. A direct sync isn't planned: the storefronts have no easy APIs, so the files are the long-term hand-off.
- The movie catalog is a curated top 3,000+ (growing over time). Users can't add items; superusers can.
- Rankings are personal and private, one per person per category. Lists (subsets such as "My top 100 favorites") are personal and can be shared like other Domata lists; the full ranking itself is never shared.
- Ownership is per household, editable by hand or by CSV import. It records whether the household owns an item, where (disc and/or which digital platforms) and the best format; physical vs. digital follows from where.
- The movie ranking question is "Which do you like more?" The starting order comes from critic scores (Rotten Tomatoes first). TV will be ranked as whole series, in its own ranking.
- The Media module is opt-in per person and off by default.
- Every MKV in Jellyfin comes from a disc the household owns.
- Amazon is covered by a free, manual watch on the top 20; no paid API.
- Every Domata list gets CSV export, not only media lists.

- **Decided while building (2026-11-25, confirmed by Corey):**
  - ~~Tiers seed the order only.~~ **Replaced 2026-12-01 (after early user testing): tiers are bands.** Every Love it is above every Like it, above every It's fine. Moving a movie into another section of the board changes its tier; Fine-tune's comparisons re-sort within each tier and never move a movie across tiers. "Rebuild from scores" puts each tier back in critic-score order.
  - **A triaged movie is placed at once, at the bottom of its tier.** Each Love / Like / It's fine answer (a first answer, or a change from another tier) puts the movie after the last movie of that tier, so the ranking is usable from the first answer and new arrivals are together where they're easy to find and drag into place. *Changed 2026-12-02 (user testing):* it used to go between the two neighbours whose critic scores bracketed it, which scattered new Love its through a tier already put in order. Its rating is never above the tier's last movie's, so Fine-tune leaves it at the bottom until it's compared. "Rebuild from scores" still orders each tier by critic score.
  - **Nav:** Media sits after Lists (Home, To-do, Lists, Media, …), and only for people who have turned it on.
  - **Cadence:** the stages ship one after another without stopping, except for questions or blockers.

## Open questions

None right now. Claude Code should still stop and ask wherever a tab says **Decide**.

## Build status

- **Stage 1, Foundation (2026-11-25):** the `Media*` models (migration 0036), the type registry (`lib/media/types.ts`, MOVIE only), the opt-in card on Account and the welcome page, the Media nav entry (opt-in only), `/media/movies` with its four sections as placeholders, `CompareClient` moved to `components/`, and CSV export for every kind of list (`/lists/[id]/export`, on the list page, the shopping list and To-do).
- **Stage 2, Movie catalog (2026-11-25):** `/admin/media` (superusers; 404 for anyone else): seed or refresh from TMDB in batches of 100 (it records the page it reached in `MediaCatalogState` and resumes there; at the end it removes what dropped out of the top list, or retires it if anyone has ranked or owns it), the catalog size, OMDb critic scores in batches of 40 until the daily limit (resumes from the items not yet asked about), add by TMDB id (kept even outside the top list), find and retire or restore. The same jobs run from the command line with `npm run media:catalog -- movies` (see `scripts/media-catalog.mjs`). `referenceScore` is stored on `MediaItem` (kept in step with the scores whenever they change) so the catalog can sort and filter by it. The **Catalog** screen: posters or a table, title search, decade and critic-score filters, sort by most voted / best reviewed / title (all in the address), paging, and an item's details in a drawer; the TMDB credit is under every Media page. Code: `lib/media/catalog.ts` (jobs), `catalogSources.ts` (the registry's catalog source → TMDB), `tmdb.ts`, `omdb.ts`, `catalogQuery.ts`. The browser tests use a stand-in TMDB/OMDb (`scripts/fakeMedia.mjs`). Filters for my tier and ownership, sort by my rank, and the drawer's tier, ownership and lists come with stages 3 to 5.
- **Stage 3, Ranking (2026-11-25):** under Media → Movies → Rank: **Sort** (triage, one movie at a time, most voted first; Love it 1, Like it 2, It's fine 3, Haven't seen 0; saved per answer; Undo; a filter to revisit any tier, with counts), **Compare** (`CompareClient`, now in `components/`, with the registry's question, poster cards, keys ← → ↓ S, "Haven't seen this one" which skips without a comparison, and focus modes All / Top 150 / Least compared), **My ranking** (a virtualized list, `@tanstack/react-virtual`, with drag and drop when no filter is on, tier and decade filters, jump to rank, a Top N view with its export, and "Rebuild order from tiers"), and **Export my ranking** (format 1, `/media/[type]/rank/export`, `?top=N` for Top N). Logic: `lib/media/ranking.ts` (placement, seed order, Model B comparisons and drags; positions and ratings are written in one SQL statement, numbers sent as text because Prisma types a number array from its first element), `rankingViews.ts`, `csv.ts`. Decided: a triaged movie is placed at once (no separate seeding step), and tiers only seed the order.
- **Stage 4, Household ownership (2026-11-25):** an ownership control on every catalog card and row and in the details drawer (one tap marks it owned and opens where: platforms, and a disc's format; "Not owned" undoes it; a not-owned row is kept for its history), badges on triage, compare and My ranking, and the filters (owned, not owned, upgrades = owned without a 4K disc, where owned, best format) in the catalog and My ranking. The catalog also gained My tier (including "Not sorted yet") and a My rank sort (only what's in the person's ranking, in its order). The details drawer shows the person's tier and rank and who last changed the ownership, and how. **Import/Export**: the ownership import (format 2) with a preview first (newly owned, changed, now not owned, unchanged, not in catalog, invalid rows by row and column; "Treat movies missing from this file as not owned", off by default), the not-in-catalog rows as a download, apply (recomputed from the file and the database at that moment; only changes are written, with source IMPORT and who; re-importing the same file changes nothing), the household ownership export (format 2) and the import history. Code: `lib/media/ownership.ts`, `ownershipImport.ts`, `csv.ts` (`parseOwnershipCSV`, `ownershipToCSV`).
- **Ranking board (2026-12-01, from early user testing):** five triage answers (Not for me and Haven't seen split; keys 1, 2, 3, 4, 0), tiers as bands, the board as the main Rank screen (`/media/[type]/rank`; triage moved to `/rank/sort`, `/rank/list` redirects to the board), Fine-tune behind a button with Top 150 first. Migrations: 0039 adds NOT_FOR_ME, NOT_SEEN and `MediaRanking.version` and regroups every ranking into bands (keeping order within each tier); 0040 (run after the deploy, since the code before it can't read NOT_SEEN) turns every SKIP into NOT_SEEN; 0041, in the release after, drops SKIP (all three applied to production 2026-12-01). Code: `lib/media/tiers.ts`, `lib/media/board.ts`, `moveRankingEntries` / `restoreRankingEntries` in `ranking.ts`, `rank/BoardClient.tsx`. `e2e/media-migration.e2e.ts` runs 0039-0041 on a database of their own.
- **Stage 5, Media lists (2026-11-25):** migration 0038 adds `ListKind.MEDIA`, `List.mediaType`, `List.mediaOrder` (RANKING / LIST) and `ListItem.mediaItemId` (unique per list; a catalog item on a list can't be deleted, so a seed retires it). Media lists are Lists (`SHAREABLE_KINDS` includes MEDIA): sharing, public links, rename, archive and delete are Lists' own. They start **personal** (not shared with the household), following the owner's ranking. Items come only from the catalog: "Add to list" on catalog cards, rows and the details drawer (which also names the lists an item is on), the list page's catalog search, "Save as list" on My ranking's Top N (a snapshot in its own order, named "My top N (Mon YYYY)"), and an import by `tmdb_id` (append-only, unknown ids reported). Lists' text add, check-off, text edit and text import refuse media lists, and dragging or pairwise refuse a list that follows the ranking. **Follow my ranking** orders live by the owner's ranking (unranked items after, in the order added) and shows nothing else of it; switching to **Own order** keeps the order shown, then drag or pairwise as any list. The public page and exports use the list's order; a media list exports in format 1 (rank = place in the list; tier, rating and comparisons are the exporter's own, ownership their household's). Media lists show in Media → My lists and in the Lists index with the category's icon. Code: `lib/media/lists.ts`, `app/(app)/media/listActions.ts`, `app/(app)/lists/[id]/MediaListClient.tsx`, `components/MediaAddToList.tsx`.
- **Not built yet:** stage 6 (TV) and later categories.

## Sources

- Domata repo ([technichor/home-management-app](https://github.com/technichor/home-management-app)): `CLAUDE.md`, `docs/HANDOFF.md`, `docs/domains/lists.md`, `prisma/schema.prisma`, `lib/elo.ts`, `lib/todo.ts`, and `docs/elo-pairwise-ranking-reuse-brief.md`
- [TMDB API FAQ: free for non-commercial use with attribution](https://developer.themoviedb.org/docs/faq)
- [OMDb API: ratings incl. Rotten Tomatoes, 1,000 requests/day free](https://jentic.com/apis/omdbapi.com/omdbapi)
- [Fandango At Home Catalog extension](https://www.chromeboard.com/extension/fandango-at-home-catalog-bnlpiockcfehbfbdcegahemgmjfkdopc)
- [Jellyfin webhook plugin issues (ItemAdded)](https://issues.ecosyste.ms/hosts/GitHub/repositories/jellyfin%2Fjellyfin-plugin-webhook/issues)
- [Amazon Creators API eligibility](https://affiliate-program.amazon.com/creatorsapi/docs/?tag=sekin0c-20) and [access rules](https://affiliate-program.amazon.com/creatorsapi/docs/en-us/concepts/api-rates)
- [Keepa API pricing](https://revenuegeeks.com/software/keepa/api)
- [B&N Criterion 50% sale timing](https://slickdeals.net/f/18763741-semi-annual-criterion-collection-50-off-sale-at-barnes-noble-now-live)

# Domata: Media module

## Scope and rules

Add a **Media** module to Domata's top-level nav. **Movies** is its first category; TV shows come next, and music or other formats may follow. Every category shares the same building blocks: a curated catalog, a personal pairwise ranking, personal lists, and household ownership with CSV import and export. The first release is optimized for movies, but code should use a media type wherever it would otherwise hard-code "movie." Domata itself never connects to storefronts, Jellyfin or retailers.

- **Categories come from a type registry** (`lib/media/types.ts`). Each media type (MOVIE now; SERIES and ALBUM later) defines its label and icon, catalog source and external id (TMDB for movies and TV), the platforms it can be owned on, its formats, its ranking question and how its starting order is seeded. Pages, imports and exports read the registry instead of special-casing movies. A category appears in Media only once the registry enables it.
- **Opt-in, off by default.** A card on the Account page turns Media on for that person, with every enabled category. Turning it on shows a one-screen welcome with "Start ranking movies." Only people who have opted in see the Media nav entry, its pages and its data. Turning it off hides it again and keeps their data.
- **Domata's rules apply:** follow `CLAUDE.md` and `docs/HANDOFF.md`. That means 100% unit-test coverage, lint and `tsc` clean, `next build` and e2e passing before pushing to `main` (pushes auto-deploy). Work in stages, verify, and update `HANDOFF.md` when each phase ships.
- **Reuse in place:** `lib/elo.ts`; `CompareClient` (move it from `app/(app)/lists/[id]/compare/` to `components/`, since Lists, To-do and Media will share it); the Model B helpers `ratingsInOrder` and `RANK_GAP` in `lib/todo.ts`; Lists' sharing, public links and pairwise mode; `lib/csv.ts` and the existing import UI conventions.
- **Layout:** pages under `app/(app)/media/[type]/` (`/media/movies/...` for now; `/media` opens the first category), logic in `lib/media/`, Prisma models prefixed `Media`.
- **Not in Domata:** detecting ownership from outside services, prices, deals and budgets. Those belong to the personal tool.
- **TV next:** a SERIES type in the same tables, with its own ranking of whole series.

## Catalog

Each category has a catalog: rows in one shared `MediaItem` table, the same for every household, with nothing personal in them. Superusers curate it; everyone else can only rank, list and mark ownership. For movies:

- **Seeding:** from a new `/admin/media` page (superusers only, same 404 protection as the rest of `/admin`), choosing a category. For movies it pulls TMDB Discover sorted by vote count, top N (3,000 to start, raised later). Re-running adds new items and refreshes metadata. It never deletes an item that anyone has ranked, listed or marked owned; it sets `retiredAt` instead. It never removes or retires an item in IMDb's top list (below).
- **IMDb votes rank the catalog (2026-12-03, from user testing).** TMDB's vote counts come from a small, young, international audience, so they're a poor guide to what a US household has seen: Old School (2003) was #2,581 by TMDB votes and is about #1,000 by IMDb's. "Read IMDb and rank" on the admin page (or `npm run media:catalog -- movies imdb`) reads [IMDb's public data files](https://developer.imdb.com/non-commercial-datasets/) (free for personal, non-commercial use; `title.ratings` for vote counts, `title.basics` for type and year; about 15 to 40 seconds, so the admin page allows its actions 300): every item gets its IMDb vote count (`imdbVotes`, the last one read), IMDb's top N movies, TV movies included (High School Musical, A Charlie Brown Christmas; 10,000 since 2026-12-07; `imdbTargetSize`) are marked (`imdbListedAt`) and the ones the catalog lacks are queued (`MediaCatalogState.imdbQueue`), then "Add the N waiting" looks each up on TMDB by IMDb id and adds it, in batches of 50. **`catalogRank`** is then the rank by `catalogScore` (`lib/media/catalogScore.ts`), then TMDB votes for items IMDb has no count for (`rankCatalog`, after every seed, IMDb read, box office pass and add by id). IMDb's list itself is still chosen by votes alone (IMDb's files have no box office).
- **The catalog score: IMDb votes and box office (2026-12-07, from user testing).** Votes undercount movies people went to see but don't rate, such as sequels: D3: The Mighty Ducks has 31k votes. Tested against the 5,485 movies the owner had sorted (1,394 seen): by IMDb votes alone, 90% of the seen ones came within the first 3,275 and 95% within 4,080; box office alone was worse (3,347 / 4,180); the combined score gets there by about 2,970 / 3,500. It is the geometric mean of IMDb votes (recent releases boosted because their votes are still coming in: this year's × 2.5, last year's × 1.5, the year before's × 1.15) and worldwide box office in thousands of dollars, brought to today's dollars at 3% a year for at most 30 years (a century of compounding put a 1915 film at #973); with no box office figure (about 10% of movies, often small releases), votes × √0.3; films not originally in English × 0.2 (the owner had seen 1% of them, against 29% of English-language ones). A model fitted to the owner's own sorting did only a little better (2,812 / 3,471) and the catalog order is shared, so it wasn't used. Box office (`boxOffice`) and original language (`originalLanguage`) come from TMDB's details: with a seed's or an add's details, or "Fetch box office" on the admin page / `npm run media:catalog -- movies boxoffice` (also run by the `imdb` and seed modes), 100 at a time; this year's and last year's releases are asked again once their figure is 30 days old (`boxOfficeFetchedAt`). Sort new, "Most voted", the drawer's #rank and the critic-score backfill all go by it. Code: `lib/media/imdb.ts`, `readImdb` / `addImdbBatch` / `rankCatalog` in `catalog.ts`. The browser tests' stand-in serves IMDb files too.
- **Critic scores:** from OMDb by IMDb id (Rotten Tomatoes critic score, Metascore, IMDb rating). OMDb's [free key allows 1,000 requests a day](https://jentic.com/apis/omdbapi.com/omdbapi), so a 3,000-movie backfill takes about three days. The job records progress and resumes where it stopped. Run it in small batches from the admin page, or as `npm run media:catalog -- movies` locally, to stay within serverless time limits.
- **Adding one item:** a superuser can add a movie by TMDB id, for example from the "not in catalog" download an ownership import produces.
- **Attribution:** TMDB's key is [free for non-commercial use with attribution](https://developer.themoviedb.org/docs/faq). Show the TMDB credit on the Media About panel. This fits as long as Domata earns no money.

## Data model

| Model | Key fields | Scope | Notes |
| --- | --- | --- | --- |
| `MediaItem` | `type` (MOVIE; later SERIES, ALBUM…), `tmdbId?` (unique with `type`), `imdbId?`, `title`, `year`, `posterPath`, `catalogRank` (by IMDb votes, see Catalog), `retiredAt?`; movie/TV fields: `runtimeMin?`, `genres`, `tmdbVoteCount?`, `tmdbVoteAverage?`, `imdbVotes?`, `imdbListedAt?`, `boxOffice?`, `originalLanguage?`, `boxOfficeFetchedAt?`, `rtCriticScore?`, `metascore?`, `imdbRating?`, `ratingsFetchedAt?` | Shared | The catalog. Shared columns plus nullable type-specific ones; a future type adds its own (e.g. a MusicBrainz id for albums) without touching existing ones. Users never create rows. |
| `MediaUserSettings` | `userId` (unique), `enabledAt?` | User | Null `enabledAt` = opted out (the default). |
| `MediaRanking` | `userId`, `mediaType`, unique together | User | One per person per type. Private; never shared or merged. |
| `MediaRankingEntry` | `rankingId`, `itemId`, `position?`, `rating` (default 1500), `comparisonCount` (default 0), `tier` (LOVE / LIKE / OKAY / NOT_FOR_ME / NOT_SEEN / UNSORTED) | User | The item's type must match the ranking's. Only LOVE, LIKE and OKAY entries have a position (0..n-1, in tier bands) and take part in comparing and re-sorting. Created lazily on first triage. `MediaRanking.version` is bumped by every change to the order. |
| `MediaWant` | `userId`, `itemId` (unique together), `createdAt` | Person | Marked Want it: on the person's wish list while the household doesn't own it. Counts as a reference, so the catalog retires such an item rather than removing it. |
| `MediaOwnership` | `householdId`, `itemId` (unique together), `status` (OWNED / NOT\_OWNED), `ownedOn` (array of `MediaPlatform`), `bestFormat?` (`MediaFormat`), `source` (MANUAL / IMPORT), `updatedByUserId`, `updatedAt` | Household | No row = not owned. `MediaPlatform` and `MediaFormat` are shared enums; the registry says which values each type allows. Movies: DISC, MOVIES\_ANYWHERE, FANDANGO\_AT\_HOME, APPLE\_TV, GOOGLE\_TV, PRIME\_VIDEO, OTHER; formats UHD\_BLURAY, BLURAY, DVD, DIGITAL. Physical vs. digital is derived from `ownedOn`. |
| `MediaOwnershipImport` | `householdId`, `mediaType`, `byUserId`, `fileName`, counts (owned, changed, not owned, unchanged, not in catalog, invalid), `createdAt` | Household | Import history. |
| `List` + `ListItem` (existing) | New `ListKind.MEDIA`; new `List.mediaType`; new `ListItem.mediaItemId?` (required on MEDIA lists, unique per list, type must match the list's); new `List.mediaOrder` (RANKING / LIST) | Per list | Media lists reuse Lists' sharing rules. |

`referenceScore` (derived, 0–100) seeds each ranking's starting order. For movies it's the first available of RT critic score, Metascore, IMDb rating × 10, TMDB average × 10. Other types define their own seed in the registry.

## Personal ranking

Each person ranks movies by one question, **"Which do you like more?"**, using Domata's existing pairwise ranking with Model B (drag and compare both work at any time), as `docs/elo-pairwise-ranking-reuse-brief.md` describes. Don't change the Elo constants. Rankings are private and never merged; ownership badges come from the household.

**1. Triage first.** Pairwise comparisons alone can't sort 3,000 movies in reasonable time. Triage shows one movie at a time (poster, title, year, critic score, ownership badge), most-voted first, and saves after every answer. It has "Undo last" and a filter to revisit any tier.

| Button | Key | Tier |
| --- | --- | --- |
| Love it | 1 | LOVE |
| Like it | 2 | LIKE |
| It's fine | 3 | OKAY |
| Not for me | 4 | NOT_FOR_ME (not ranked) |
| Haven't seen it | 0 | NOT_SEEN (not ranked) |

**2. Critic-score starting order.** When triage first finishes, or on "Rebuild order from tiers," order the active set by tier and then by `referenceScore`, and write positions and `ratingsInOrder(n)`. A movie triaged later goes inside its tier between the two neighbors whose scores bracket it, with a rating halfway between theirs. Comparisons then move the order away from the critics toward the person's own taste.

**3. The ranking board (the main Rank screen, 2026-12-01).** One virtualized list in position order, split into collapsible sections (Love it, Like it, It's fine) with rank numbers running on across them; compact rows (poster thumbnail, rank, title, year, critic score, ownership badge), 20+ in sight on a laptop. A newly triaged movie enters at the bottom of its tier; after that only the person's moves change its place. Every move shows at once, is saved straight away and can be undone from the toast:
- drag by the handle, with auto-scroll; a drop in another section changes the tier; a drop on a collapsed header puts it at the top of that tier;
- Move to #, and with movies picked: ↑/↓ one place, Shift+↑/↓ ten, Home/End, a typed rank then Enter;
- a row menu: top or bottom of its tier, up or down ten, another tier (Not for me and Haven't seen take it off the board);
- Shift-click / Ctrl-click to pick several and move them as a block, in their order;
- search to jump to (and light up) a movie; a Top N view (100 by default) with Export and "Save as list"; decade and ownership filters (moving is off while filtered).

The server action is `moveRankingEntriesAction(slug, entryIds, toIndex, tier, expectedVersion)`: in one transaction it refuses a stale version ("Your ranking changed in another window. Reload and try again."), checks the slot is in that tier's band, sets the tier, and writes only the rows whose position, tier or rating changed (ratings rewritten with `ratingsInOrder`). Undo is `restoreRankingEntriesAction`. The browser never sends the whole list; it saves moves one at a time, in order, and a refused one puts back the last saved order. The move logic is shared by browser and server (`lib/media/board.ts`), so keys, Move to # and drags agree.

**4. Fine-tune (optional).** `CompareClient` with "Which do you like more?", reached only from the board's Fine-tune button. Cards show poster, title, year, critic score and the household ownership badge. Keyboard: ← = A, → = B, ↓ = About equal, S = Skip. "Haven't seen this one" marks the movie NOT_SEEN without recording a comparison. **Focus modes**: *Top 150* (by rank, the default), *Least compared*, *All*. Each answer re-sorts within each tier.

**Rough effort** (an estimate, not a requirement): about 3–5 comparisons per active movie gives a usable order. With \~500 active movies that's \~1,000–1,250 answers, roughly 70–85 minutes in short sessions. The critic-score seed makes even an unfinished ranking a reasonable order.

**Tests:** the brief's section 7, plus triage saves per answer; seeding orders by tier, then score; a newly triaged movie lands at the bottom of its tier, whatever its score; NOT_FOR_ME, NOT_SEEN and UNSORTED entries are never compared or re-sorted; "Haven't seen" records no comparison; focus modes only draw from their subset; one user can't read or change another's ranking.

## Media lists

There are two ways to make a subset such as "My top 100":

1. **Top N view (live).** A view of the person's ranking, always current. Exportable. Needs no stored list.
2. **Saved media lists.** A new `ListKind.MEDIA` in Domata Lists, holding one media type per list (`List.mediaType`), e.g. "My top 100 (Nov 2026)," "Christmas movies," "Kids' movie night."

Media list rules:

- Items are always catalog items of the list's type. Add them by searching the catalog, from any item's "Add to list" menu, or with "Save top N as list" (a snapshot). There's no free-text add, and the text-based CSV import doesn't apply.
- Items show poster, year and the household ownership badges. The check-off box isn't used.
- **Order** (`List.mediaOrder`): *Follow my ranking* (default, live from the owner's ranking of that type) or *Own order*, using Lists' existing manual drag or pairwise mode.
- **Sharing:** media lists can be shared with all of Lists' existing options (household, specific people, public link). This is how someone shares "My top 100 favorite movies." The full ranking is never shared, only lists made from it. A shared list shows its items in the list's order; viewers don't see the owner's tiers, ratings or the rest of their ranking.
- Media lists appear under Media → Movies → My lists, and in the Lists index with the category's icon.

## Household ownership

Ownership belongs to the household: every opted-in member sees and edits the same status. It's set by hand or by CSV import; Domata never detects it on its own.

- **By hand:** every movie card and row has an ownership control. One tap marks it owned; then pick where it's owned (Disc, Movies Anywhere, Fandango At Home, Apple TV, Google TV, Prime Video, Other; several allowed) and, for a disc, its format (4K UHD, Blu-ray, DVD). Another tap marks it not owned.
- **Display:** small badges for where it's owned (e.g. "4K disc · Movies Anywhere"). Physical vs. digital is shown from those, never entered separately.
- **By import:** the ownership file described in the Overview, with a preview and confirm step. Exporting household ownership uses the same columns, for backups and round trips.
- **History:** each movie shows who last changed its status and whether by hand or by import. The Import page lists recent imports with their counts.
- **Filters** everywhere: owned, not owned, where owned (disc / any digital / a specific platform), best format, plus an **Upgrades** filter (owned, but no 4K UHD disc).
- Leaving a household takes none of its ownership along; ownership stays with the household.

## Import and export

| What | Where | Format | Rules |
| --- | --- | --- | --- |
| Export my ranking | Media → Movies → Rank | Overview format 1 | Active ranking only, in rank order |
| Export a view | Export on My favorites, My collection, My wish list, All movies (and Edit media → Catalog) | Format 3 | Everything the view shows, with its search, filters and sort; all pages |
| Export a media list | List menu | Overview format 1, `rank` = list position |  |
| Export household ownership | Media → Movies → Import/Export | Overview format 2 | All OWNED rows of that type |
| Import household ownership | Media → Movies → Import/Export | Overview format 2 | Preview first; only listed items change unless "treat missing as not owned" is ticked |
| Import into a media list | List menu | `tmdb_id` (plus optional `title`, `year`) | Append-only, like other lists; unknown ids reported, nothing else changes |
| **Export any list** (all kinds) | List menu | `text, quantity, notes, url, checked, position` | New for every Domata list; it was a nice-to-have in `docs/domains/lists.md` and is now required. Standard-list import stays append-only. |

Use `lib/csv.ts` and the existing row-level error convention. Date-stamp exported file names. Add e2e round-trip tests: export, import into a fresh household, compare.

## Screens

Media is one entry in Domata's top nav, at `/media`. Inside it, a category switcher (hidden while Movies is the only category) leads to each category's sub-nav. **Since 2026-12-16 (from user testing) the main sub-nav is for looking:** **My favorites · My collection · My wish list · All movies · My lists**, opening on My favorites (`/media/movies/favorites`). An **Edit media** button switches it to the sections for changing things, **Catalog · Rank · Import/Export** (e.g. `/media/movies/catalog`), with **Done editing** to come back. It must work well on a phone.

**Browsing (the views, `lib/media/browse.ts`).** My favorites is what the person has ranked (Love it, Like it, It's fine). My collection is what the household owns. My wish list is what the household doesn't own that the person loves, likes or has marked **Want it** (`MediaWant`, private to the person; kept when the household comes to own the item, which only drops it from the list, so it comes back if they stop owning it). All movies is the whole catalog. Every view has the same search, sort and filters, kept in the address. Search and sort sit on the page; the other filters (my tier, owned, where owned, best format, decade, critic score) are in a **Filters** side pane, with a count on its button. Search looks through every movie, whichever view it starts from (it goes to All movies). The default sort is **My rank**: the person's ranked items first, in their order, then the rest by catalog rank. A poster shows my #rank and a small owned badge with the best format ("4K", "Blu-ray", "Digital"; the full where is in its tooltip and the details). Edit media → Catalog is All movies with a compact ownership button and a list button on every card. An item opens its details in a side pane, where the person changes their tier (placing it in their ranking, as triage does), Want it, and the household's ownership; each change refreshes the page, so the views stay true, while the open details keep what they show. It must work well on a phone. Use Ant Design and Domata's page patterns, and keep dotted antd components (`Typography.Title`, `Form.Item`) out of server components.

| Screen | Must-haves |
| --- | --- |
| My favorites, My collection, My wish list, All movies | Poster grid and table views; search; sort (my rank by default, most popular, best reviewed, title); Export (format 3, the view as shown); a Filters pane (my tier, owned / not owned, where owned, best format, decade, critic score); my rank and an owned badge on each poster; open details |
| Edit media → Catalog | The whole catalog as above, with a compact ownership control and Add to list on every item |
| Item details (drawer) | Poster, year, runtime, genres, language (if not English), critic scores, popularity (#rank, IMDb votes, box office), my tier (changeable) and rank, Want it with why it is or isn't on my wish list, household ownership with last change, lists it's in, TMDB and IMDb links |
| Rank | My ranking (the board, with Fine-tune, Top N and export), Sort new (triage) |
| My lists | Media lists of this category: create, open, order mode, share, import, export |
| Import/Export | Ownership import with preview, exports, import history |
| Account page | The Media opt-in card |
| `/admin/media` (superusers) | Per category: catalog seed and size, ratings backfill progress, add by TMDB id, retire an item |

## Build plan

1. **Foundation.** `Media*` models and migration with media-type columns, the type registry (MOVIE only), opt-in card, the top-level Media nav entry, `/media/movies` skeleton, `CompareClient` moved to `components/`, and CSV export for every list kind.
   - Accept: Lists and To-do tests still pass; Media is invisible until a person opts in; an exported list re-imports cleanly; outside movie-specific catalog code, only the registry names MOVIE.
2. **Movie catalog.** `/admin/media`, TMDB seed, OMDb backfill with resume, add by TMDB id, retire.
   - Accept: 3,000 movies with posters; ratings fill in over a few days without timeouts; non-superusers get the normal 404.
3. **Ranking.** Triage, critic-score seed, Compare, My ranking, Top N view, ranking export.
   - Accept: brief tests pass in the new location; the export matches Overview format 1 exactly; two users' rankings stay independent.
4. **Household ownership.** Ownership control, filters, ownership import with preview, export, history.
   - Accept: a sample file applies exactly as previewed; re-importing it changes nothing; another household sees none of it (e2e); not-in-catalog rows download.
5. **Media lists.** `ListKind.MEDIA`, add from the catalog, Follow my ranking / Own order, pairwise, sharing, import and export.
   - Accept: free text can't be added; an item of another type can't be added; a Follow-my-ranking list reorders when the ranking changes; list export matches format 1.
6. **TV (next).** A SERIES type in the registry, a TMDB TV catalog, TV platforms and formats, and a separate ranking of whole series.
   - Accept: Movies and TV filter and rank separately everywhere; no schema change beyond any new enum values.
7. **Later:** music and other formats, each as a new registry type.
