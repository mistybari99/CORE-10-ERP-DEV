-- 211 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): C-311 SetBusinessItemProfile is opened.
-- Sources: Center K-133 (Owner approval E-125) sections 2 to 7, K-130, K-147, K-148, K-150 (5), K-153, K-187, K-197 (3); H-20.3, H-21.5.
--
-- WHAT IT IS. What a business does with an item (buy, sell, keep, make; stock, asset or expense; by lot; its units) is written by one command. The
--   command is built and tested since 115, and was on hold until the engines that read it stood. They stand: stock and journal (116, 118), opening
--   (119), receipt (137), issue and waste (159), count (160), lots (166), recipes (196). Until now only the demo seed (153) could write such a row, so
--   no business could say "we make this ourselves", and without that no recipe is published.
-- WHAT IT CHANGES. One row of the registry of actions, from HELD to SUPPORTED, by the one function for it (112, K-130), with its line of history.
--   The command itself is the body of 196, checked by hash. No right is given here: a workspace gives it as every other right.
-- WHO HOLDS IT ON THE DEMO (K-197 (3)): the Owner. The option "demo members" names it since 162, so the right that is there begins to work. Nobody else.
-- WHAT STAYS REFUSED in the command, by name: stock <-> asset or expense, and keeping stock on or off, for an item that has a profile (CLASS_CHANGE_HELD);
--   one cost for the business <-> one per shop, and bulk <-> lots, once goods moved (COST_SCOPE_CHANGE_HELD, TRACKING_CHANGE_HELD); serial numbers;
--   another valuation than the moving average; an account of its own; a variant. Stock below zero stays refused by the engines whatever a profile says.
-- ORDER (K-148): where a business keeps one cost for all its shops, each read of a shop's value says "business average". Those reads are C10-CONNECT's;
--   this file goes with them or after them, never before.
-- Tests: tests/b03-itemprofile-postgres.mjs (IP-15), tests/b03-c168-postgres.mjs (C-06), tests/b05-recipe-postgres.mjs (a recipe of an item that the business says it
--   makes), tests/b04-eng-demo-members.test.mjs (the right of the Owner on the demo).

DO $check$ BEGIN
    IF to_regprocedure('iam._promote_grantable_action(text,text,text,text)') IS NULL OR to_regprocedure('api._makes_goods(uuid,uuid,timestamptz)') IS NULL
       OR to_regprocedure('api.approve_count_adjustment(text,uuid,jsonb,text)') IS NULL OR to_regprocedure('api._issue_lot_split(uuid,uuid,uuid,uuid,uuid,numeric,uuid,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '226 requires 112, 160, 166 and 196' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p WHERE p.oid=to_regprocedure('api.set_business_item_profile(text,uuid,jsonb,text)'))
         IS DISTINCT FROM '9c0baa9d25e8545262964d5f7fa8483df017f8274b3ac6b76797bbbdf2c94317' THEN
        RAISE EXCEPTION '211: api.set_business_item_profile is not the reviewed body of 196' USING ERRCODE='55000'; END IF;
END $check$;

SELECT iam._promote_grantable_action('SetBusinessItemProfile', 'set_business_item_profile', '115', '211');
