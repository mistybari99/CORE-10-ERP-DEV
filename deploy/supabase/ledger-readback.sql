-- CORE 10 Protected DEV ledger read-back (H-21.7, card U5): the hosted migration ledger, one row per applied migration (sequence, file name,
-- the sha256 recorded when it was applied). Writes nothing: run ONLY with deploy/supabase/readonly-query.mjs, which refuses any unit not
-- wrapped BEGIN READ ONLY ... ROLLBACK. The db-apply workflow's generic batch 'next' reads it before the apply (the rollback point and the
-- N it renders from: deploy/supabase/render_increment.py next) and after it (render_increment.py verify). File names and their digests
-- only: the same public facts as the migrations directory of the reviewed commit.
BEGIN READ ONLY;
SELECT sequence, name, sha256 FROM foundation.migration ORDER BY sequence;
ROLLBACK;
