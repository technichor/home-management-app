-- CreateEnum
CREATE TYPE "MediaListOrder" AS ENUM ('RANKING', 'LIST');

-- AlterEnum
ALTER TYPE "ListKind" ADD VALUE 'MEDIA';

-- AlterTable
ALTER TABLE "List" ADD COLUMN     "mediaOrder" "MediaListOrder",
ADD COLUMN     "mediaType" "MediaType";

-- AlterTable
ALTER TABLE "ListItem" ADD COLUMN     "mediaItemId" TEXT;

-- CreateIndex
CREATE INDEX "ListItem_mediaItemId_idx" ON "ListItem"("mediaItemId");

-- CreateIndex
CREATE UNIQUE INDEX "ListItem_listId_mediaItemId_key" ON "ListItem"("listId", "mediaItemId");

-- AddForeignKey
ALTER TABLE "ListItem" ADD CONSTRAINT "ListItem_mediaItemId_fkey" FOREIGN KEY ("mediaItemId") REFERENCES "MediaItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

