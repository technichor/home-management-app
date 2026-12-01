-- Run after the code that knows NOT_SEEN is deployed (the code before it can't read that tier). Every old "Haven't
-- seen / not for me" (SKIP) becomes NOT_SEEN, out of the order; then the bands are regrouped again, in case anything
-- crossed tiers between 0039 and the deploy. Both steps can be run again safely.

UPDATE "MediaRankingEntry" SET "tier" = 'NOT_SEEN', "position" = NULL, "updatedAt" = now() WHERE "tier" = 'SKIP';

WITH ordered AS (
  SELECT "id",
         ROW_NUMBER() OVER (PARTITION BY "rankingId" ORDER BY CASE "tier" WHEN 'LOVE' THEN 0 WHEN 'LIKE' THEN 1 ELSE 2 END, "position" NULLS LAST, "createdAt", "id") - 1 AS pos,
         COUNT(*) OVER (PARTITION BY "rankingId") AS n
  FROM "MediaRankingEntry"
  WHERE "tier" IN ('LOVE', 'LIKE', 'OKAY')
)
UPDATE "MediaRankingEntry" AS e
SET "position" = o.pos, "rating" = 1500 + 24 * (o.n - 1 - o.pos), "updatedAt" = now()
FROM ordered AS o
WHERE e."id" = o."id" AND (e."position" IS DISTINCT FROM o.pos OR e."rating" <> 1500 + 24 * (o.n - 1 - o.pos));

UPDATE "MediaRanking" SET "version" = "version" + 1;
