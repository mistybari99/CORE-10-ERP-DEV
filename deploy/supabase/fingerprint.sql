-- Read-only catalog fingerprint of the CORE 10 schemas (structure, functions, triggers, policies, RLS, ACLs, owners). No data.
WITH s AS (SELECT oid,nspname FROM pg_namespace WHERE nspname IN ('foundation','api','aud','iam','int','ops','org','pol','pro','sas','sim','rpt','mdm','fin','inv','pur','pay','tre','com','mfg'))
SELECT
 (SELECT md5(coalesce(string_agg(x,'|' ORDER BY x),'')) FROM (SELECT s.nspname||'.'||c.relname||'.'||a.attname||':'||format_type(a.atttypid,a.atttypmod)||a.attnotnull||coalesce(pg_get_expr(d.adbin,d.adrelid),'') x FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN s ON s.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attnum>0 AND NOT a.attisdropped AND c.relkind IN ('r','p','v')) q) cols,
 (SELECT md5(coalesce(string_agg(x,'|' ORDER BY x),'')) FROM (SELECT conrelid::regclass||':'||conname||':'||pg_get_constraintdef(co.oid) x FROM pg_constraint co JOIN s ON s.oid=co.connamespace) q) cons,
 (SELECT md5(coalesce(string_agg(pg_get_indexdef(indexrelid),'|' ORDER BY pg_get_indexdef(indexrelid)),'')) FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid JOIN s ON s.oid=c.relnamespace) idx,
 (SELECT md5(coalesce(string_agg(pg_get_functiondef(p.oid),'|' ORDER BY p.oid::regprocedure::text),'')) FROM pg_proc p JOIN s ON s.oid=p.pronamespace WHERE p.prokind IN ('f','p')) fns,
 (SELECT count(*) FROM pg_proc p JOIN s ON s.oid=p.pronamespace) nfns,
 (SELECT md5(coalesce(string_agg(x,'|' ORDER BY x),'')) FROM (SELECT tgrelid::regclass||':'||pg_get_triggerdef(t.oid) x FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN s ON s.oid=c.relnamespace WHERE NOT tgisinternal) q) trg,
 (SELECT md5(coalesce(string_agg(x,'|' ORDER BY x),'')) FROM (SELECT schemaname||'.'||tablename||':'||policyname||':'||cmd||':'||coalesce(qual,'')||':'||coalesce(with_check,'')||':'||roles::text x FROM pg_policies WHERE schemaname IN (SELECT nspname FROM s)) q) pol,
 (SELECT string_agg(s.nspname||'.'||c.relname||'='||c.relrowsecurity||c.relforcerowsecurity,',' ORDER BY s.nspname||'.'||c.relname) FROM pg_class c JOIN s ON s.oid=c.relnamespace WHERE c.relkind='r') rls,
 (SELECT string_agg(x,';' ORDER BY x) FROM (SELECT s.nspname||'.'||c.relname||'='||coalesce(c.relacl::text,'-') x FROM pg_class c JOIN s ON s.oid=c.relnamespace WHERE c.relkind IN ('r','v','S')) q) tacl,
 (SELECT string_agg(nspname||'='||coalesce(n.nspacl::text,'-')||'/'||pg_get_userbyid(n.nspowner),';' ORDER BY nspname) FROM pg_namespace n WHERE n.oid IN (SELECT oid FROM s)) nacl,
 (SELECT string_agg(DISTINCT pg_get_userbyid(c.relowner),',') FROM pg_class c JOIN s ON s.oid=c.relnamespace) owners;
