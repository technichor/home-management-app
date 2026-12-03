// Fill a media catalog from the command line, for when the admin page would be slow going (docs/domains/media.md):
//
//   set -a; . ./.env.local; set +a          # DATABASE_URL (production!), TMDB_READ_TOKEN, OMDB_API_KEY
//   npm run media:catalog -- movies         # seed (or finish a seed in progress), then fetch critic scores
//   npm run media:catalog -- movies ratings # only the critic scores
//   npm run media:catalog -- movies imdb    # read IMDb's votes and top list, rank, add what's missing, then scores
//
// It runs the same batches as /admin/media, one after another, and stops at OMDb's daily limit; running it again
// carries on where it stopped.
import { createJiti } from "jiti";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const jiti = createJiti(import.meta.url, { alias: { "@": root } });
const { MEDIA_TYPES } = await jiti.import("@/lib/media/types");
const { seedCatalogBatch, backfillRatingsBatch, readImdb, addImdbBatch } = await jiti.import("@/lib/media/catalog");
const { prisma } = await jiti.import("@/lib/db");

const [slug, only] = process.argv.slice(2);
const def = MEDIA_TYPES.find((t) => t.slug === slug);
if (!def) {
  console.error(`Usage: npm run media:catalog -- <${MEDIA_TYPES.map((t) => t.slug).join("|")}> [ratings|imdb]`);
  process.exit(1);
}

try {
  if (only === "imdb") {
    const read = await readImdb(def);
    console.log(`Read IMDb: ${read.inCatalog} of its top list in the catalog, ${read.queued} to add, ${read.reranked} ranks changed.`);
    for (let r = { remaining: read.queued }; r.remaining > 0; ) {
      r = await addImdbBatch(def);
      console.log(`Added from IMDb: ${r.added} added, ${r.matched} already here, ${r.notFound} not found; ${r.remaining} left.`);
    }
  } else if (only !== "ratings") {
    for (;;) {
      const r = await seedCatalogBatch(def);
      if (r.done) {
        console.log(`Seed finished: ${r.removed} removed, ${r.retired} retired as no longer in the top list.`);
        break;
      }
      console.log(`Seeded up to page ${r.nextPage - 1} of ${r.lastPage} (${r.added} added, ${r.refreshed} refreshed).`);
    }
  }
  for (;;) {
    const r = await backfillRatingsBatch(def);
    console.log(`Critic scores: ${r.fetched} fetched, ${r.remaining} left.`);
    if (r.limitReached) {
      console.log("OMDb's daily limit is reached. Run this again tomorrow to carry on.");
      break;
    }
    if (r.remaining === 0) break;
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
