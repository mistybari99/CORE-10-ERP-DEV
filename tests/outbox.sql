DO $test$
BEGIN
  BEGIN
    UPDATE int.outbox SET payload=jsonb_set(payload,'{event_id}','null');
    RAISE EXCEPTION 'null payload event escaped binding';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE int.outbox SET payload=jsonb_set(payload,'{subject_ref}',to_jsonb(pg_temp.fid(90)));
    RAISE EXCEPTION 'payload subject disagrees with row';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO ops.occurrence
      SELECT pg_temp.fid(90),tenant_id,version,created_at,updated_at,origin_namespace,'other',payload_hash,
             actor_id,occurred_at,submitted_at,state,policy_version_id FROM ops.occurrence LIMIT 1;
    UPDATE ops.command_receipt SET occurrence_id=pg_temp.fid(90) WHERE id=pg_temp.fid(7);
    RAISE EXCEPTION 'outbox accepted receipt under a different occurrence';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $test$;
