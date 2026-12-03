-- AlterTable
ALTER TABLE "hackathon_prizes" ADD COLUMN     "eligibilityHint" TEXT,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'placement',
ADD COLUMN     "sponsor" TEXT;

-- AlterTable
ALTER TABLE "hackathon_submissions" ADD COLUMN     "sponsorPrizeIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
