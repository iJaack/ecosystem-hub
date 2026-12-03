-- AlterTable
ALTER TABLE "hackathons" ADD COLUMN     "optionalProjectFields" TEXT[] DEFAULT ARRAY['videoUrl']::TEXT[];
