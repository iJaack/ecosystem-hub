BEGIN;
DO $fixture$
DECLARE
  hit text;
  created timestamp;
BEGIN
  IF current_database() <> 'pr46_fixture' OR current_user <> 'pr46_fixture' THEN
    RAISE EXCEPTION 'Unexpected database or role';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'hackathon_projects'
       AND indexname = 'hackathon_projects_projectId_idx' AND indexdef LIKE '%USING btree ("projectId")') THEN
    RAISE EXCEPTION 'Draft project lookup index missing';
  END IF;
  INSERT INTO users (id,name,email,"updatedAt") VALUES ('u','Fixture','fixture@example.invalid',CURRENT_TIMESTAMP);
  INSERT INTO events (id,"lumaEventId","lumaUrl",slug,name,"startAt",timezone,"updatedAt")
    VALUES ('e','fixture-event','https://example.invalid/event','fixture-event','Fixture event',CURRENT_TIMESTAMP,'UTC',CURRENT_TIMESTAMP);
  INSERT INTO hackathons (id,"eventId","updatedAt") VALUES ('h','e',CURRENT_TIMESTAMP);
  INSERT INTO projects (id,slug,"ownerId","updatedAt") VALUES ('p','fixture-project','u',CURRENT_TIMESTAMP);
  INSERT INTO hackathon_projects ("hackathonId","projectId") VALUES ('h','p') RETURNING "createdAt" INTO STRICT created;
  IF created IS DISTINCT FROM CURRENT_TIMESTAMP::timestamp(3) THEN RAISE EXCEPTION 'Draft timestamp default did not apply'; END IF;
  BEGIN
    INSERT INTO hackathon_projects ("hackathonId","projectId") VALUES ('h','p');
    RAISE EXCEPTION 'Duplicate share accepted';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS hit = CONSTRAINT_NAME;
    IF hit <> 'hackathon_projects_pkey' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO hackathon_projects ("hackathonId","projectId") VALUES ('missing','p');
    RAISE EXCEPTION 'Missing hackathon accepted';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS hit = CONSTRAINT_NAME;
    IF hit <> 'hackathon_projects_hackathonId_fkey' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO hackathon_projects ("hackathonId","projectId") VALUES ('h','missing');
    RAISE EXCEPTION 'Missing project accepted';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS hit = CONSTRAINT_NAME;
    IF hit <> 'hackathon_projects_projectId_fkey' THEN RAISE; END IF;
  END;
  IF EXISTS (SELECT FROM hackathon_submissions) THEN RAISE EXCEPTION 'Share created a submission'; END IF;
  DELETE FROM projects WHERE id='p';
  IF EXISTS (SELECT FROM hackathon_projects) OR NOT EXISTS (SELECT FROM hackathons WHERE id='h') THEN
    RAISE EXCEPTION 'Project delete did not cascade only to the share';
  END IF;
  INSERT INTO projects (id,slug,"ownerId","updatedAt") VALUES ('p','fixture-project','u',CURRENT_TIMESTAMP);
  INSERT INTO hackathon_projects ("hackathonId","projectId") VALUES ('h','p');
  DELETE FROM hackathons WHERE id='h';
  IF EXISTS (SELECT FROM hackathon_projects) OR NOT EXISTS (SELECT FROM projects WHERE id='p') THEN
    RAISE EXCEPTION 'Hackathon delete did not cascade only to the share';
  END IF;
END
$fixture$;
ROLLBACK;
