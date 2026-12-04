-- Test the newly installed independent invariants without disabling any real
-- writer hold or inserting fake authority. Actual native review writes still
-- need a genuine qualified source and operational producer.
DO $$ DECLARE entry record; BEGIN
    FOR entry IN SELECT * FROM (VALUES
      ('pol.action_request','stable_action_review_basis'),
      ('pol.approval_stage_assignment','stable_approval_stage_basis'),
      ('pol.review_intent_binding','immutable_review_intent'),
      ('pol.review_decision','immutable_review_decision'),
      ('pol.review_intent_consumption','immutable_review_consumption'),
      ('pol.review_decision','current_initial_review_membership')) AS entries(tab,trig)
    LOOP
      IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid=entry.tab::regclass
        AND tgname=entry.trig AND tgenabled='O') THEN
        RAISE EXCEPTION 'missing review integrity guard: %',entry.trig;
      END IF;
      IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid=entry.tab::regclass
        AND tgname='held_native_writer' AND tgenabled='O') THEN
        RAISE EXCEPTION 'premature review writer admission: %',entry.tab;
      END IF;
    END LOOP;
    IF has_function_privilege('b01_untrusted','pol.preserve_action_review_basis()','EXECUTE')
       OR has_function_privilege('b01_untrusted','pol.preserve_approval_stage_basis()','EXECUTE')
       OR has_function_privilege('b01_untrusted','pol.require_current_initial_review_membership()','EXECUTE') THEN
      RAISE EXCEPTION 'review integrity function exposed';
    END IF;
END $$;
-- Exercise the state-transition integrity functions on scratch TEMP tables
-- only. This is not a positive production review or a fixture authority seed.
CREATE TEMP TABLE review_request_guard_fixture (id integer, version bigint, state text, updated_at timestamptz, payload jsonb);
CREATE TRIGGER fixture_request_guard BEFORE UPDATE ON review_request_guard_fixture
    FOR EACH ROW EXECUTE FUNCTION pol.preserve_action_review_basis();
INSERT INTO review_request_guard_fixture VALUES(1,0,'SUBMITTED','2026-12-01T00:00:00Z','{"fixture":true}');
UPDATE review_request_guard_fixture SET version=1,updated_at='2026-12-01T00:01:00Z';
DO $$ BEGIN
    BEGIN UPDATE review_request_guard_fixture SET version=3; RAISE EXCEPTION 'request version jump accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE review_request_guard_fixture SET payload='{}',version=2; RAISE EXCEPTION 'request payload rewrite accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE review_request_guard_fixture SET updated_at='2026-11-30T00:00:00Z',version=2; RAISE EXCEPTION 'request time rollback accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    IF NOT EXISTS(SELECT FROM review_request_guard_fixture WHERE version=1 AND payload='{"fixture":true}') THEN
      RAISE EXCEPTION 'failed update changed request';
    END IF;
END $$;
CREATE TEMP TABLE review_stage_guard_fixture (id integer, required_reviewer_count bigint, state text, policy_id integer);
CREATE TRIGGER fixture_stage_guard BEFORE UPDATE ON review_stage_guard_fixture
    FOR EACH ROW EXECUTE FUNCTION pol.preserve_approval_stage_basis();
INSERT INTO review_stage_guard_fixture VALUES(1,2,'PENDING',4);
UPDATE review_stage_guard_fixture SET state='APPROVED';
DO $$ BEGIN
    BEGIN UPDATE review_stage_guard_fixture SET required_reviewer_count=1; RAISE EXCEPTION 'stage quorum rewritten';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE review_stage_guard_fixture SET policy_id=5; RAISE EXCEPTION 'stage policy retargeted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    IF NOT EXISTS(SELECT FROM review_stage_guard_fixture WHERE required_reviewer_count=2 AND policy_id=4 AND state='APPROVED') THEN
      RAISE EXCEPTION 'failed update changed stage';
    END IF;
END $$;
DROP TABLE review_request_guard_fixture,review_stage_guard_fixture;
