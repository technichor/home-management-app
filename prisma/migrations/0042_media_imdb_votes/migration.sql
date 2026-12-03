-- IMDb votes rank the catalog (lib/media/imdb.ts); IMDb's top list adds movies TMDB's misses. Additive only.
ALTER TABLE "MediaItem" ADD COLUMN "imdbVotes" INTEGER;
ALTER TABLE "MediaItem" ADD COLUMN "imdbListedAt" TIMESTAMP(3);
ALTER TABLE "MediaCatalogState" ADD COLUMN "imdbTargetSize" INTEGER NOT NULL DEFAULT 3000;
ALTER TABLE "MediaCatalogState" ADD COLUMN "imdbReadAt" TIMESTAMP(3);
ALTER TABLE "MediaCatalogState" ADD COLUMN "imdbQueue" TEXT[];
