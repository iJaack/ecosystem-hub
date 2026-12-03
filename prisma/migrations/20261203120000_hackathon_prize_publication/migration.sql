-- Existing announcements are read from Hackathon.resultsPublishedAt until the first results edit.
ALTER TABLE "hackathon_prizes" ADD COLUMN "publishedAt" TIMESTAMP(3);
