-- G2A DESIGN_CHECK_ONLY. A single synthetic occurrence in an empty database.
CREATE TABLE basis (tenant int, occ int, source text, summary text);
CREATE TABLE enforcement (LIKE basis);
CREATE TABLE journal (tenant int, occ int, id int, source text, summary text, digest text);
CREATE TABLE item (journal_id int, id int, amount numeric);
CREATE TABLE slot (tenant int, occ int, id int, binding_id int, domain text, kind text,
                   target int, digest text, source text, ordinal int);
CREATE TABLE binding (tenant int, id int, slot_id int, kind text, target int, digest text);
CREATE TABLE receipt (tenant int, occ int, action text, version text, branch text,
                      journal_id int, line_ids int[], refs jsonb);

-- A test oracle for a single closed fixture. No new production kind, lock,
-- digest formula or grant. Check the final set even after subsequent DML.
CREATE FUNCTION check_vector() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT count(*) FROM basis) <> 1 OR (SELECT count(*) FROM enforcement) <> 1
     OR (SELECT count(*) FROM journal) <> 1 OR (SELECT count(*) FROM receipt) <> 1
     OR (SELECT count(*) FROM slot) <> 1 OR (SELECT count(*) FROM binding) <> 1
     OR NOT EXISTS (
       SELECT FROM journal j
       JOIN basis a USING (tenant,occ,source,summary)
       JOIN enforcement e USING (tenant,occ,source,summary)
       JOIN receipt r ON (r.tenant,r.occ,r.journal_id)=(j.tenant,j.occ,j.id)
       JOIN slot s ON (s.tenant,s.occ,s.target,s.source,s.digest)=(j.tenant,j.occ,j.id,j.source,j.digest)
       JOIN binding b ON (b.tenant,b.id,b.slot_id,b.kind,b.target,b.digest)=
                         (s.tenant,s.binding_id,s.id,s.kind,s.target,s.digest)
       WHERE (r.action,r.version,r.branch)=('PostJournal','0.15-e14-design','MANUAL')
         AND (s.kind,s.domain,s.ordinal)=('FIN_JOURNAL','FIN',1)
         AND r.refs=jsonb_build_array(jsonb_build_object('kind','ops.committed_effect_slot','id',s.id))
         -- One journal owns the entire fixture. Never filter or skip a NULL line.
         AND (SELECT count(*) BETWEEN 2 AND 1000
                     AND count(DISTINCT i.id)=count(*)
                     AND bool_and((i.journal_id=j.id AND i.amount<>0) IS TRUE)
                     AND sum(i.amount)=0
                     AND array_agg(i.id ORDER BY i.id)=r.line_ids
                FROM item i)
     ) THEN
    RAISE EXCEPTION 'vector_final_set' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER final_receipt AFTER INSERT OR UPDATE OR DELETE ON receipt
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_vector();
CREATE CONSTRAINT TRIGGER final_slot AFTER INSERT OR UPDATE OR DELETE ON slot
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_vector();
CREATE CONSTRAINT TRIGGER final_binding AFTER INSERT OR UPDATE OR DELETE ON binding
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_vector();
CREATE CONSTRAINT TRIGGER final_item AFTER INSERT OR UPDATE OR DELETE ON item
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_vector();
CREATE CONSTRAINT TRIGGER final_journal AFTER INSERT OR UPDATE OR DELETE ON journal
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_vector();
CREATE CONSTRAINT TRIGGER final_basis AFTER INSERT OR UPDATE OR DELETE ON basis
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_vector();
CREATE CONSTRAINT TRIGGER final_enforcement AFTER INSERT OR UPDATE OR DELETE ON enforcement
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_vector();
