import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { test } from "./helpers";

// Migrations 0039 (five tiers, the version, tiers as bands), 0040 (SKIP to NOT_SEEN) and 0041 (SKIP dropped), run against a database of
// their own on the test server: every migration before them, then rankings as they were in production (an old SKIP
// answer, tiers crossed by comparisons), then each migration in turn.

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const migrationDirs = readdirSync(MIGRATIONS).filter((d) => /^\d{4}_/.test(d)).sort();

/** A migration's statements, one at a time (none of them has a semicolon inside it). */
const statements = (dir: string) =>
  readFileSync(join(MIGRATIONS, dir, "migration.sql"), "utf8")
    .split(/;\s*$/m)
    .map((s) => s.trim())
    .filter((s) => s.replace(/^--.*$/gm, "").trim());

async function apply(db: PrismaClient, dir: string) {
  for (const sql of statements(dir)) await db.$executeRawUnsafe(sql);
}

type Row = { id: string; tier: string; position: number | null; rating: number };
const entries = (db: PrismaClient, rankingId: string) =>
  db.$queryRawUnsafe<Row[]>(`SELECT "id", "tier"::text AS tier, "position", "rating" FROM "MediaRankingEntry" WHERE "rankingId" = $1 ORDER BY "position" NULLS LAST, "id"`, rankingId);

test("migrations 0039-0041: tiers become bands, every SKIP becomes NOT_SEEN, then SKIP is gone", async () => {
  const url = new URL(process.env.DATABASE_URL as string);
  const name = `migration_check_${Date.now()}`;
  const admin = new PrismaClient();
  await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
  url.pathname = `/${name}`;
  const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    const upTo = migrationDirs.indexOf("0039_media_tiers");
    expect(upTo).toBeGreaterThan(0);
    for (const dir of migrationDirs.slice(0, upTo)) await apply(db, dir);

    // Two rankings (their users and movies aren't needed here, so foreign keys are off while they're added).
    // r1: positions as comparisons left them (a Like it above a Love it, an It's fine between), two old SKIPs, one
    // Unsorted. r2: nothing but SKIPs.
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
      await tx.$executeRawUnsafe(`INSERT INTO "MediaRanking" ("id", "userId", "mediaType", "updatedAt") VALUES ('r1', 'u1', 'MOVIE', now()), ('r2', 'u2', 'MOVIE', now())`);
      const rows: [string, string, string, number | null, number][] = [
        ["like-a", "r1", "LIKE", 0, 1700],
        ["love-b", "r1", "LOVE", 1, 1650],
        ["okay-c", "r1", "OKAY", 2, 1600],
        ["love-d", "r1", "LOVE", 3, 1550],
        ["like-e", "r1", "LIKE", 4, 1500],
        ["skip-f", "r1", "SKIP", null, 1500],
        ["skip-g", "r1", "SKIP", null, 1500],
        ["unsorted-h", "r1", "UNSORTED", null, 1500],
        ["skip-i", "r2", "SKIP", null, 1500],
      ];
      for (const [id, rankingId, tier, position, rating] of rows) {
        await tx.$executeRawUnsafe(
          `INSERT INTO "MediaRankingEntry" ("id", "rankingId", "itemId", "tier", "position", "rating", "updatedAt") VALUES ($1, $2, $3, $4::"MediaTier", $5, $6, now())`,
          id,
          rankingId,
          `item-${id}`,
          tier,
          position,
          rating
        );
      }
    });

    // 0039: the new tiers exist; each ranking's active entries are regrouped Love, Like, Fine, keeping their order within
    // a tier, at positions 0..n-1 (unique, no gaps) with ratings to match; SKIP is left for 0040; versions start at 0.
    await apply(db, "0039_media_tiers");
    const tiers = await db.$queryRawUnsafe<{ t: string }[]>(`SELECT unnest(enum_range(NULL::"MediaTier"))::text AS t`);
    expect(tiers.map((t) => t.t)).toEqual(expect.arrayContaining(["NOT_FOR_ME", "NOT_SEEN"]));
    expect(await entries(db, "r1")).toEqual([
      { id: "love-b", tier: "LOVE", position: 0, rating: 1596 },
      { id: "love-d", tier: "LOVE", position: 1, rating: 1572 },
      { id: "like-a", tier: "LIKE", position: 2, rating: 1548 },
      { id: "like-e", tier: "LIKE", position: 3, rating: 1524 },
      { id: "okay-c", tier: "OKAY", position: 4, rating: 1500 },
      { id: "skip-f", tier: "SKIP", position: null, rating: 1500 },
      { id: "skip-g", tier: "SKIP", position: null, rating: 1500 },
      { id: "unsorted-h", tier: "UNSORTED", position: null, rating: 1500 },
    ]);
    expect(await db.$queryRawUnsafe(`SELECT "id", "version" FROM "MediaRanking" ORDER BY "id"`)).toEqual([
      { id: "r1", version: 0 },
      { id: "r2", version: 0 },
    ]);

    // 0040: every SKIP, in every ranking, is NOT_SEEN with no position; the bands are untouched; versions bumped.
    await apply(db, "0040_media_not_seen");
    const converted = async () => {
      expect(await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "MediaRankingEntry" WHERE "tier"::text = 'SKIP'`)).toEqual([{ n: 0 }]);
      expect(await entries(db, "r2")).toEqual([{ id: "skip-i", tier: "NOT_SEEN", position: null, rating: 1500 }]);
      const r1 = await entries(db, "r1");
      expect(r1.map((e) => [e.id, e.tier, e.position])).toEqual([
        ["love-b", "LOVE", 0],
        ["love-d", "LOVE", 1],
        ["like-a", "LIKE", 2],
        ["like-e", "LIKE", 3],
        ["okay-c", "OKAY", 4],
        ["skip-f", "NOT_SEEN", null],
        ["skip-g", "NOT_SEEN", null],
        ["unsorted-h", "UNSORTED", null],
      ]);
    };
    await converted();
    expect(await db.$queryRawUnsafe(`SELECT "version" FROM "MediaRanking" ORDER BY "id"`)).toEqual([{ version: 1 }, { version: 1 }]);

    // Run again (safe to repeat): nothing changes but the version.
    await apply(db, "0040_media_not_seen");
    await converted();

    // 0041: SKIP is no longer a tier; every entry is as it was, and a new entry still starts Unsorted. The statements
    // prepared before it on this connection that read entries (as the app's do) still work. (A statement naming the type
    // but no table isn't re-planned, so the check of the type's values is new SQL, not the one above.)
    await apply(db, "0041_media_drop_skip");
    const after = await db.$queryRawUnsafe<{ t: string }[]>(`SELECT e::text AS t FROM unnest(enum_range(NULL::"MediaTier")) AS e`);
    expect(after.map((t) => t.t)).toEqual(["LOVE", "LIKE", "OKAY", "NOT_FOR_ME", "NOT_SEEN", "UNSORTED"]);
    await converted();
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
      await tx.$executeRawUnsafe(`INSERT INTO "MediaRankingEntry" ("id", "rankingId", "itemId", "updatedAt") VALUES ('unsorted-j', 'r2', 'item-j', now())`);
    });
    expect((await entries(db, "r2")).map((e) => [e.id, e.tier])).toEqual([
      ["skip-i", "NOT_SEEN"],
      ["unsorted-j", "UNSORTED"],
    ]);
  } finally {
    await db.$disconnect();
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.$disconnect();
  }
});
