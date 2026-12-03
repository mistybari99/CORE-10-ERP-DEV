DO $test$
DECLARE seen uuid;
BEGIN
  SELECT ops.replay_receipt(pg_temp.fid(3),pg_temp.fid(1),pg_temp.fid(5),'FixtureOnly','core10.foundation.v1','source-1',repeat('b',64),pg_temp.fid(6)) INTO seen;
  IF seen IS DISTINCT FROM pg_temp.fid(7) THEN RAISE EXCEPTION 'exact retry lost original identity'; END IF;
  IF ops.replay_receipt(pg_temp.fid(4),pg_temp.fid(1),pg_temp.fid(5),'FixtureOnly','core10.foundation.v1','source-1',repeat('b',64),pg_temp.fid(6)) IS NOT NULL THEN
    RAISE EXCEPTION 'foreign tenant receipt read';
  END IF;
  BEGIN
    PERFORM ops.replay_receipt(pg_temp.fid(3),pg_temp.fid(1),pg_temp.fid(5),'FixtureOnly','core10.foundation.v1','source-1',repeat('a',64),pg_temp.fid(6));
    RAISE EXCEPTION 'changed payload reused old receipt';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  BEGIN
    PERFORM ops.replay_receipt(pg_temp.fid(3),pg_temp.fid(80),pg_temp.fid(5),'FixtureOnly','core10.foundation.v1','source-1',repeat('b',64),pg_temp.fid(6));
    RAISE EXCEPTION 'substituted actor read old receipt';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
