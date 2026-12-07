-- Additive: box office and original language rank the catalog with IMDb votes.
ALTER TABLE "MediaItem" ADD COLUMN "boxOffice" DOUBLE PRECISION;
ALTER TABLE "MediaItem" ADD COLUMN "originalLanguage" TEXT;
ALTER TABLE "MediaItem" ADD COLUMN "boxOfficeFetchedAt" TIMESTAMP(3);
