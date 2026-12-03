-- CreateTable
CREATE TABLE "hackathon_projects" (
    "hackathonId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hackathon_projects_pkey" PRIMARY KEY ("hackathonId","projectId")
);

-- CreateIndex
CREATE INDEX "hackathon_projects_projectId_idx" ON "hackathon_projects"("projectId");

-- AddForeignKey
ALTER TABLE "hackathon_projects" ADD CONSTRAINT "hackathon_projects_hackathonId_fkey" FOREIGN KEY ("hackathonId") REFERENCES "hackathons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hackathon_projects" ADD CONSTRAINT "hackathon_projects_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
