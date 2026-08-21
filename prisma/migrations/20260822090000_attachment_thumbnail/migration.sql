-- A small square copy of an image attachment, made in the browser at upload
-- time. Nullable: every row that predates this column, and every DOCUMENT,
-- has no thumbnail and falls back to the full-size file.
ALTER TABLE "Attachment" ADD COLUMN "thumbPath" TEXT;

-- Unique for the same reason "path" is: two rows pointing at one file on disk
-- makes deleting either of them unsafe.
CREATE UNIQUE INDEX "Attachment_thumbPath_key" ON "Attachment"("thumbPath");
