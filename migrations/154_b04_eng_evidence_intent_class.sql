-- 154 (B04-ENG-EVIDENCE-CLASS, number provisional, H-21.33). Center K-177 (1): the first step of every paper is not optional work.
-- 058 registered OpenEvidenceIntent as OPTIONAL. OPTIONAL work is admitted only while a resource policy, a recorded mode and a fresh measurement of
-- the deployment say so (046). A deployment without any of them therefore holds the first step of the opening sheet, the delivery note, the method
-- and the bank paper, while the paper itself (RegisterOpeningSourceEvidence, RegisterGoodsReceiptEvidence) is MANDATORY and is admitted.
-- This migration moves that one registry row to MANDATORY, the class every other action of the registry with a measured class already has.
--   Changed:   sas.action_work_class, one row: its class and its rationale. handler and handler_migration (058) stay.
--   Unchanged: the 046 effect table (MANDATORY is still held when the newest measurement says UNAVAILABLE and warned under CRITICAL), every
--              check of api.open_evidence_intent (synthetic context, kind, authority, target, expiry, idempotency), every accounting and stock check,
--              every other row, every grant.
--   The registry stays insert-only: its guard is lifted for this one statement inside this transaction and is proved to be back, as 112 does for the
--   grant registry. Nothing is left behind that could do it again.
-- Proof: tests/b04-eng-evidence-class-postgres.mjs (key ek); tests/b03-s1-postgres.mjs S1-00 and S1-13 follow with their successor entry.

DO $$
DECLARE n integer; before_rows text; after_rows text;
BEGIN
    IF to_regclass('sas.action_work_class') IS NULL OR to_regprocedure('sas.resource_admission(text)') IS NULL
       OR to_regprocedure('api.open_evidence_intent(text,uuid,jsonb,text)') IS NULL THEN
        RAISE EXCEPTION '154 requires 054 and 058' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_trigger t WHERE t.tgrelid='sas.action_work_class'::regclass AND t.tgname='preserve_registry' AND t.tgenabled='O') THEN
        RAISE EXCEPTION 'action_work_class_guard_not_enabled' USING ERRCODE='55000'; END IF;
    IF NOT EXISTS (SELECT FROM sas.action_work_class w WHERE w.action_key='OpenEvidenceIntent' AND w.work_class='OPTIONAL'
                   AND w.handlers='{open_evidence_intent}'::text[] AND w.handler_migration='058') THEN
        RAISE EXCEPTION '154 requires the 058 row of OpenEvidenceIntent as 058 wrote it' USING ERRCODE='55000'; END IF;
    SELECT md5(coalesce(string_agg(w::text, E'\n' ORDER BY w.action_key), '')) INTO before_rows FROM sas.action_work_class w WHERE w.action_key<>'OpenEvidenceIntent';
    ALTER TABLE sas.action_work_class DISABLE TRIGGER preserve_registry;
    UPDATE sas.action_work_class SET work_class='MANDATORY',
           rationale='B03 S1: C/301 evidence intent, the first step of every paper; OPTIONAL in 058, MANDATORY since K-177 (1)'
     WHERE action_key='OpenEvidenceIntent' AND work_class='OPTIONAL' AND handler_migration='058';
    GET DIAGNOSTICS n = ROW_COUNT;
    ALTER TABLE sas.action_work_class ENABLE TRIGGER preserve_registry;
    IF n <> 1 THEN RAISE EXCEPTION 'action_work_class_change_count: expected 1, changed %', n USING ERRCODE='55000'; END IF;
    SELECT md5(coalesce(string_agg(w::text, E'\n' ORDER BY w.action_key), '')) INTO after_rows FROM sas.action_work_class w WHERE w.action_key<>'OpenEvidenceIntent';
    IF after_rows IS DISTINCT FROM before_rows
       OR NOT EXISTS (SELECT FROM pg_catalog.pg_trigger t WHERE t.tgrelid='sas.action_work_class'::regclass AND t.tgname='preserve_registry' AND t.tgenabled='O') THEN
        RAISE EXCEPTION '154 changed more than its row, or the registry guard is not back' USING ERRCODE='55000'; END IF;
END $$;
