BEGIN;

-- AlterTable
ALTER TABLE "grant_applications" ADD COLUMN     "reviewBatchStart" TIMESTAMP(3);

-- Prisma stores these timestamps as UTC. The earliest submission event is the
-- historical source, since the current submittedAt can reflect a newer version.
WITH first_submissions AS (
    SELECT "targetId", "projectId", MIN("createdAt") AS submitted
    FROM "project_activities"
    WHERE "program" = 'grants' AND "event" = 'submitted' AND "targetId" IS NOT NULL
    GROUP BY "targetId", "projectId"
)
UPDATE "grant_applications" AS application
SET "reviewBatchStart" = date_trunc('quarter', first_submissions.submitted)
FROM first_submissions
WHERE application."id" = first_submissions."targetId"
  AND application."projectId" = first_submissions."projectId"
  AND application."status" <> 'DRAFT'
  AND application."submittedAt" IS NOT NULL;

-- A rolling deploy can leave the old application code serving after this
-- migration. Capture the first submission in the same write in both versions.
CREATE FUNCTION set_grant_review_batch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."status" = 'SUBMITTED' AND NEW."submittedAt" IS NOT NULL
       AND (TG_OP = 'INSERT' OR OLD."submittedAt" IS NULL) THEN
        NEW."reviewBatchStart" := date_trunc('quarter', NEW."submittedAt");
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER set_grant_review_batch
BEFORE INSERT OR UPDATE OF "submittedAt" ON "grant_applications"
FOR EACH ROW EXECUTE FUNCTION set_grant_review_batch();

-- CreateIndex
CREATE INDEX "grant_applications_reviewBatchStart_submittedAt_idx" ON "grant_applications"("reviewBatchStart" DESC, "submittedAt" DESC);

COMMIT;
