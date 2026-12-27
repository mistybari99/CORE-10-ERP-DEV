// B04 pre-build slice S3 (migration 069, provisional): FIN open items and their allocations (receipt key b04_s3_postgres). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database. NOT admitted (b04/README.md). Sources: R02 fin.open_item, fin.open_item_allocation; C/49
// RecognizeReceivable, C/201 AllocateOpenItem, C/262 ReverseTenderAllocation; b04/reports/SLICE_PLAN.md S3; b04/DECISIONS.md D-17, D-18.
//   O-01  structure: FORCE RLS, append-only, no client or PUBLIC privilege, FKs indexed and validated. Both tables are produced by private
//         writers only: fin.open_item since 143 (card #178 W2) by api._post_supplier_invoice_match (payables) and since 144 (card #179 W3)
//         by api._w3_advance_item (supplier advances); fin.open_item_allocation since 144 by the two payment writers. No *_unadmitted CHECK,
//         c10_definer INSERT only (no UPDATE / DELETE / TRUNCATE), the one c10_definer_insert policy, the enabled BEFORE INSERT ROW producer
//         guard a_guard_b04_producer (D-30). One open item per journal line; amounts > 0; one allocation per (tenant, occurrence, slot) (G5);
//         every allocation names its tender (K-145); no stored balance (outstanding is derived from allocations); the allocation check takes
//         the per-open-item advisory lock (D-18).
//   O-02  the writers of both tables are exactly those: owned by c10_definer, pinned search_path, no app / reader / PUBLIC EXECUTE, no K-1
//         and no K-5 row.
//   O-03  RecognizeReceivable HELD 55000 before authority with the exact re-entry; unbound 42501;
//         malformed 23514; K-1 rows MONETARY HELD (069); no K-5 row.
//   O-04  history and direct writes refused (app role 42501; UPDATE / DELETE / TRUNCATE refused; the owner's direct INSERT into fin.open_item
//         or fin.open_item_allocation is refused 55000 by the producer guard).
//   O-05  hold_lifted_preview (acceptance:false; D-14): in ONE rolled-back transaction with ONLY the producer guards of the two open-item
//         tables and of pay.tender disabled (the holds of this slice since 143 / 144, and the tender an allocation must name)
//         (since 113 the balanced journal is posted by the private engine api._post_native_journal, business and site on every line), it names the REAL PostJournal policy version (B02 pipeline) and its open item
//         names a REAL party (the B03 RegisterParty writer). Second item on one line, entity or currency other than the line's (D-17), zero
//         amount, unknown or cross-tenant party / line, duplicate slot, over-allocation, over-reversal, reversal of a reversal, reversal of
//         another item's allocation, self reference, cross-tenant allocation: all refused; a reversal frees its amount; outstanding derived.
//         Nothing survives the rollback.
//         149: a bill is an item on a credit line; an item on a debit line is a supplier's advance: used by another tender, as money, without a bill,
//         a journal or the same amount, or taken back: refused by name.
//   O-06  NOT_RUN with re-entry: the recognition writer (certified basis) and the public reversal (the PAY line delegation) need their HELD sources;
//         AllocateOpenItem (149) is proven by tests/b04-pay-bank-command-postgres.mjs.
// Usage: node tests/b04-s3-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,one,refusal,UNBOUND,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const H=await harness('b04s3',['clerk','other']);
const {admin,w,P,S,key,as,unbound,census,delta,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const TABLES=['fin.open_item','fin.open_item_allocation'];
// 143 (card #178 W2, migration 143 provisional): fin.open_item is produced by the private posting writer of MatchSupplierInvoice (payable open
// items only; its behaviour is tests/b04-pur-invoice-post-postgres.mjs, receipt key b04_pip_postgres).
// 144 (card #179 W3): fin.open_item_allocation is produced by the private payment writers, which also write the supplier advance open items
// (tests/b04-pay-supplier-payment-postgres.mjs, receipt key b04_psp_postgres).
const WRITERS={'fin.open_item':['_post_supplier_invoice_match','_w3_advance_item','commit_order','record_cash_tender','record_operating_expense'],'fin.open_item_allocation':['_post_advance_use','_post_payment_effects','_reverse_supplier_payment_allocation','_use_customer_advance','recognize_supplier_credit_note','record_cash_tender','record_verified_refund','reverse_supplier_credit_note']};
// B05 (177, 178, 181, 191): the counter sale, cash from a customer and cash given back are public commands that write their own open items and
// allocations (tests/b05-*-postgres.mjs), so do a supplier's credit note and its way back (269 and 270, tests/b04-eng-supplier-credit-postgres.mjs, tests/b04-eng-supplier-credit-back-postgres.mjs), and so does a running cost that is still owed (167, tests/b04-pay-expense-postgres.mjs); 190: the private writer behind AllocateOpenItem for a customer's advance.
const COMMANDS={commit_order:'CommitOrder',record_cash_tender:'RecordCashTender',record_operating_expense:'RecordOperatingExpense',recognize_supplier_credit_note:'RecognizeSupplierCreditNote',record_verified_refund:'RecordVerifiedRefund',reverse_supplier_credit_note:'ReverseSupplierCreditNote'};
// 248: ReverseTenderAllocation is built (tests/b04-pay-reverse-allocation-postgres.mjs, b04_pra_postgres). 149: AllocateOpenItem is built; its private writer uses a supplier's advance for a bill (tests/b04-pay-bank-command-postgres.mjs, b04_pbc_postgres).
const HELPERS=['_post_advance_use','_post_payment_effects','_use_customer_advance','_w3_advance_item'];
const PRODUCED=Object.fromEntries(Object.entries(WRITERS).map(([t,f])=>[t,f.map(n=>'api.'+n).join(' and ')]));
const GUARDED='55000:HELD: fin.open_item is produced only by its B04 S3 writer (D-30)',GUARDED_ALLOCATION='55000:HELD: fin.open_item_allocation is produced only by its B04 S3 writer (D-30)';
const R={
  recognize:'55000:HELD: RECOGNITION_BASIS_NOT_ADMITTED: RecognizeReceivable derives its amount from a certified recognition basis and no certified basis registry is admitted (PROJECT_BILLING is a later package); the open item names a journal line and no journal producer is admitted; re-entry B04 admission: the Q-2(i) native journal route (MC04 combined ruling 2026-12-11) and an admitted recognition basis kind (C024: server-derived amount)',
};
const CMDS=[['recognize_receivable','RecognizeReceivable','recognize']];

const worlds=await setup({a:[...ROUTE_MEMBERS,'clerk'],b:['other']},{beforePin:async o=>({route:await H.routePolicy(o.a,'PostJournal')})});
const A=worlds.a,B=worlds.b,POLICY=worlds.extra.route.policyVersionId;
for(const [,a] of CMDS)await A.grant('clerk',a);
await A.grant('clerk','RegisterParty');await B.grant('other','RegisterParty');
const entity=async T=>{const E=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '30 days')`;return E;};
const EA=await entity(A.T),EA2=await entity(A.T),EB=await entity(B.T);

await test('O-01',async(o,ok)=>{
  for(const t of TABLES){const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity AS rls,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype&1)=0 AND (g.tgtype&56)=56 AND g.tgfoid='iam.reject_identity_retarget'::regproc) AS append_only,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT') AS client,
      EXISTS(SELECT FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee=0) AS public_acl,
      has_table_privilege('c10_definer',c.oid,'INSERT') AS definer_insert,has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') AS definer_write,
      (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname='fin' AND p.tablename=c.relname AND p.cmd<>'SELECT') AS write_policies,
      (SELECT string_agg(p.policyname||':'||p.cmd||':'||p.roles::text,',' ORDER BY p.policyname) FROM pg_policies p WHERE p.schemaname='fin' AND p.tablename=c.relname AND p.cmd<>'SELECT') AS write_policy_names,
      (SELECT string_agg(g.tgname||':'||g.tgtype||':'||g.tgenabled::text||':'||g.tgfoid::regproc::text,',' ORDER BY g.tgname) FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname='a_guard_b04_producer' AND NOT g.tgisinternal) AS producer_guard
    FROM pg_class c WHERE c.oid=to_regclass(${t})`;
    o[t]=x;const n=t.split('.')[1];const [u]=await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t}) AND conname=${n+'_unadmitted'}`;
    if(PRODUCED[t]){
      // 143 (card #178 W2): the hold of a produced table is the producer guard, not the CHECK (D-30, the lib-b04-storage T-01 shape)
      ok(x&&x.rls&&x.append_only&&!x.client&&!x.public_acl&&x.definer_insert&&!x.definer_write&&x.write_policy_names==='c10_definer_insert:INSERT:{c10_definer}'
        &&x.producer_guard==='a_guard_b04_producer:7:O:pay.guard_w3_payment_writer_insert',
        t+': FORCE RLS, append-only, no client / PUBLIC write; c10_definer INSERT only, one insert policy, behind the enabled BEFORE INSERT ROW producer guard (D-30, '+PRODUCED[t]+')');
      ok(!u,t+': no '+n+'_unadmitted (produced by '+PRODUCED[t]+')');continue;}
    ok(x&&x.rls&&x.append_only&&!x.client&&!x.public_acl&&!x.definer_insert&&!x.definer_write&&x.write_policies===0&&!x.producer_guard,t+': FORCE RLS, append-only, no client / PUBLIC / definer write');
    ok(u?.d==='CHECK (false)',t+': '+n+'_unadmitted CHECK (false)');}
  const cons=async t=>(await admin`SELECT conname||' '||pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t}) ORDER BY 1`).map(r=>r.d);
  const oi=await cons('fin.open_item');o.open_item=oi;
  for(const c of ['open_item_amount_positive CHECK ((original_amount > (0)::numeric))','open_item_one_per_line UNIQUE (tenant_id, journal_line_id)',
    'open_item_tenant_id_journal_line_id_fkey FOREIGN KEY (tenant_id, journal_line_id) REFERENCES fin.journal_line(tenant_id, id) ON DELETE RESTRICT',
    'open_item_tenant_id_party_id_fkey FOREIGN KEY (tenant_id, party_id) REFERENCES mdm.party(tenant_id, id) ON DELETE RESTRICT',
    'open_item_tenant_id_entity_id_fkey FOREIGN KEY (tenant_id, entity_id) REFERENCES org.legal_entity(tenant_id, id) ON DELETE RESTRICT'])ok(oi.includes(c),'open_item: '+c);
  const al=await cons('fin.open_item_allocation');o.open_item_allocation=al;
  for(const c of ['open_item_allocation_amount_positive CHECK ((amount > (0)::numeric))','open_item_allocation_not_self CHECK ((original_allocation_id <> id))',
    'open_item_allocation_slot_unique UNIQUE (tenant_id, occurrence_id, allocation_slot)',
    'open_item_allocation_tenant_id_open_item_id_fkey FOREIGN KEY (tenant_id, open_item_id) REFERENCES fin.open_item(tenant_id, id) ON DELETE RESTRICT',
    'open_item_allocation_tender_id_fkey FOREIGN KEY (tenant_id, tender_id) REFERENCES pay.tender(tenant_id, id) ON DELETE RESTRICT',
    'open_item_allocation_supplier_credit_id_fkey FOREIGN KEY (tenant_id, supplier_credit_id) REFERENCES pur.supplier_credit_note(tenant_id, id) ON DELETE RESTRICT','open_item_allocation_one_basis CHECK ((num_nonnulls(tender_id, supplier_credit_id) = 1))',
    'open_item_allocation_tenant_id_occurrence_id_fkey FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT',
    'open_item_allocation_tenant_id_original_allocation_id_fkey FOREIGN KEY (tenant_id, original_allocation_id) REFERENCES fin.open_item_allocation(tenant_id, id) ON DELETE RESTRICT'])
    ok(al.includes(c),'open_item_allocation: '+c);
  o.open_item_columns=(await admin`SELECT string_agg(attname,',' ORDER BY attnum) s FROM pg_attribute WHERE attrelid='fin.open_item'::regclass AND attnum>0 AND NOT attisdropped`)[0].s;
  ok(o.open_item_columns==='id,tenant_id,version,created_at,updated_at,entity_id,party_id,journal_line_id,due_date,original_amount,currency,state','open_item: Master columns only, no stored balance');
  o.fk_state=(await admin`SELECT count(*)::int n, count(*) FILTER (WHERE NOT convalidated)::int unvalidated FROM pg_constraint WHERE conrelid IN ('fin.open_item'::regclass,'fin.open_item_allocation'::regclass) AND contype='f'`)[0];
  ok(o.fk_state.n===10&&o.fk_state.unvalidated===0,'10 FKs, all validated');   // 269: the supplier's credit note
  o.unindexed_fks=(await admin`SELECT c.conrelid::regclass::text||':'||c.conname AS fk FROM pg_constraint c
    WHERE c.conrelid IN (to_regclass('fin.open_item'),to_regclass('fin.open_item_allocation')) AND c.contype='f' AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.conrelid
      AND (i.indkey::int2[])[0:array_length(c.conkey,1)-1]=c.conkey) ORDER BY 1`).map(r=>r.fk);
  ok(o.unindexed_fks.length===0,'every S3 FK is led by an index');
  const [lk]=await admin`SELECT p.prosrc ~ 'pg_advisory_xact_lock\\(hashtextextended\\(''fin\\.open_item:''' AS locked, p.prosecdef AS definer FROM pg_proc p WHERE p.oid='fin.check_b04_open_item_allocation_insert'::regproc`;
  o.allocation_lock=lk;ok(lk.locked&&!lk.definer,'the allocation check takes the per-open-item advisory lock, SECURITY INVOKER (D-18)');
});

await test('O-02',async(o,ok)=>{
  const writersOf=async t=>(await admin`SELECT DISTINCT n.nspname||'.'||p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND p.prosrc ~* ${'(insert\\s+into|merge\\s+into|update|delete\\s+from)\\s+"?fin"?\\s*\\.\\s*"?'+t+'\\M'} ORDER BY 1`).map(r=>r.f);
  o.writers={open_item:await writersOf('open_item'),open_item_allocation:await writersOf('open_item_allocation')};
  for(const [t,fs] of Object.entries(WRITERS))ok(JSON.stringify(o.writers[t.split('.')[1]])===JSON.stringify(fs.map(f=>'api.'+f)),t+' has exactly its pinned writers (D-30)');
  for(const f of new Set(Object.values(WRITERS).flat())){const open=f in COMMANDS;
    const [x]=await admin`SELECT bool_and(p.prosecdef) def, bool_and(pg_get_userbyid(p.proowner)='c10_definer') owner, bool_and(p.proconfig::text='{"search_path=pg_catalog, pg_temp"}') pinned,
      bool_or(has_function_privilege('c10_app_writer',p.oid,'EXECUTE') OR has_function_privilege('c10_app_reader',p.oid,'EXECUTE')) client,
      bool_or(EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0)) pub,
      (SELECT count(*)::int FROM iam.grantable_action g WHERE g.handler=${f}) k1,(SELECT count(*)::int FROM sas.action_work_class k WHERE ${f}=ANY(k.handlers)) k5,
      count(*)::int n FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND p.proname=${f}`;
    if(COMMANDS[f]){const [g]=await admin`SELECT state,(SELECT count(*)::int FROM iam.grantable_action a WHERE a.handler=${f}) n FROM iam.grantable_action WHERE action_key=${COMMANDS[f]}`;
      o['writer:'+f]=x;ok(x.n===1&&x.def&&x.owner&&x.pinned&&!x.pub&&x.k1===1&&x.k5===1&&g.state==='SUPPORTED',f+': a public command (owned by c10_definer, pinned search_path, no PUBLIC EXECUTE), SUPPORTED in K-1 with its K-5 row');continue;}
    // the helpers of the payment writers run as their caller (SECURITY INVOKER), so the producer guard still decides
    o['writer:'+f]=x;ok(x.n===1&&x.def===!HELPERS.includes(f)&&x.owner&&x.pinned&&x.client===open&&!x.pub&&x.k1===Number(open)&&x.k5===Number(open),f+(open?': public command (owned by c10_definer, pinned search_path, no PUBLIC EXECUTE, one K-1 row, one K-5 row)':': private writer (owned by c10_definer, pinned search_path, no app / reader / PUBLIC EXECUTE, no K-1 row, no K-5 row)'));}
});

await test('O-03',async(o,ok)=>{
  for(const [fn,action,r] of CMDS){
    const req={open_item_id:uuid()};
    const x=await nw(()=>as('clerk',tx=>tx`SELECT * FROM ${tx.unsafe('api.'+fn)}(${S('clerk')},${A.T}::uuid,${tx.json(req)},${key(fn)})`));
    o[action]=x.out;ok(x.out===R[r]&&empty(x.changed),action+': HELD, exact, nothing written');
    const y=await nw(()=>as('other',tx=>tx`SELECT * FROM ${tx.unsafe('api.'+fn)}(${S('other')},${A.T}::uuid,${tx.json(req)},${key(fn)})`));
    ok(y.out===R[r]&&empty(y.changed),action+': HELD before authority');
    const z=await nw(()=>unbound(tx=>tx`SELECT * FROM ${tx.unsafe('api.'+fn)}(${S('clerk')},${A.T}::uuid,${tx.json(req)},${key(fn)})`));
    ok(z.out===UNBOUND&&empty(z.changed),action+': unbound 42501');
    const bad=await nw(()=>as('clerk',tx=>tx`SELECT * FROM ${tx.unsafe('api.'+fn)}(${S('clerk')},${A.T}::uuid,${tx.json('x')},${key(fn)})`));
    ok(bad.out===`23514:${fn}_request_invalid`&&empty(bad.changed),action+': malformed request 23514');
    const [g]=await admin`SELECT subject_kind,handler,handler_migration,state,first_owner_default FROM iam.grantable_action WHERE action_key=${action}`;
    o[action+'_k1']=g;ok(g&&g.subject_kind==='MONETARY'&&g.handler===fn&&g.handler_migration==='069'&&g.state==='HELD'&&!g.first_owner_default,action+': K-1 MONETARY HELD at 069');
    const [k5]=await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE action_key=${action}`;ok(k5.n===0,action+': no K-5 row');}
  // 149: AllocateOpenItem is built. The frame, the fields, then the synthetic context, each before any authority; nothing is written
  {const action='AllocateOpenItem',fn='allocate_open_item',call=(who,conn,q)=>nw(()=>conn(tx=>tx`SELECT * FROM api.allocate_open_item(${S(who)},${A.T}::uuid,${tx.json(q)},${key(fn)})`));
    const whole={open_item_id:uuid(),tender_id:uuid(),amount:'1',currency:'XTS'};
    const live=(await admin`SELECT foundation.live_synthetic_marker() AS m`)[0].m;
    const z=await call('clerk',unbound,whole);ok(z.out===UNBOUND&&empty(z.changed),action+': unbound 42501');
    const bad=await call('clerk',f=>as('clerk',f),'x');ok(bad.out===`23514:${fn}_request_invalid`&&empty(bad.changed),action+': malformed request 23514');
    const short=await call('clerk',f=>as('clerk',f),{open_item_id:uuid()});ok(short.out==='23514:open_item_allocation_request_invalid'&&empty(short.changed),action+': a request without its tender, amount and currency 23514');
    for(const who of ['clerk','other']){const x=await call(who,f=>as(who,f),whole);o[action+' '+who]=x.out;
      ok(x.out===(live?'42501:authority held':'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: AllocateOpenItem acts only inside a live synthetic isolation context (H-20.3); re-entry Operational Activation')&&empty(x.changed),
        action+' '+who+': '+(live?'an unknown bill is refused as authority':'HELD outside a live synthetic context')+', nothing written');}
    const [g]=await admin`SELECT subject_kind,handler,handler_migration,state,first_owner_default FROM iam.grantable_action WHERE action_key=${action}`;
    ok(g&&g.subject_kind==='MONETARY'&&g.handler===fn&&g.handler_migration==='149'&&g.state==='SUPPORTED'&&!g.first_owner_default,action+': K-1 MONETARY SUPPORTED at 149');
    const [k5]=await admin`SELECT work_class,handlers::text h,handler_migration m FROM sas.action_work_class WHERE action_key=${action}`;
    o[action+'_registry']={k1:g,k5};ok(k5?.work_class==='MANDATORY'&&k5.h==='{'+fn+'}'&&k5.m==='149',action+': K-5 MANDATORY at 149');}
});

await test('O-04',async(o,ok)=>{
  for(const t of TABLES){
    const r=await refusal(()=>w`INSERT INTO ${w.unsafe(t)} (id) VALUES (${uuid()})`);o['app_'+t]=r;ok(r.startsWith('42501:'),t+': app role 42501');
    const tr=await refusal(()=>admin`TRUNCATE ${admin.unsafe(t)}`);o['truncate_'+t]=tr;
    ok(tr===`23514:${t.split('.')[1]} identity is immutable`||tr==='0A000:cannot truncate a table referenced in a foreign key constraint',t+': truncate refused');
    const u=await refusal(()=>admin`UPDATE ${admin.unsafe(t)} SET version=2`),d=await refusal(()=>admin`DELETE FROM ${admin.unsafe(t)}`);
    ok(u===`23514:${t.split('.')[1]} identity is immutable`&&d===u,t+': update / delete refused');}
  const x=await nw(()=>admin`INSERT INTO fin.open_item (id,tenant_id,version,created_at,updated_at,entity_id,party_id,journal_line_id,due_date,original_amount,currency,state)
    VALUES (${uuid()},${A.T},1,now(),now(),${EA},${uuid()},${uuid()},'2026-02-28',1,'XTS','OPEN')`);o.owner_insert=x.out;
  ok(x.out===GUARDED&&empty(x.changed),'fin.open_item: owner insert refused by the producer guard');
  const y=await nw(()=>admin`INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id)
      VALUES (${uuid()},${A.T},1,now(),now(),${uuid()},${uuid()},'s',1,NULL,${uuid()})`);o.owner_insert_allocation=y.out;
  ok(y.out===GUARDED_ALLOCATION&&empty(y.changed),'fin.open_item_allocation: owner insert refused by the producer guard');
});

// armed: periods and accounts (067 publishers); REAL parties through the B03 RegisterParty writer
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
if(!pre)await provisionIsolation(admin,process.argv[4]);
const period=(T,E,s,e)=>admin`SELECT api._publish_synthetic_fiscal_period(${T}::uuid,${E}::uuid,${s}::date,${e}::date) AS id`.then(r=>r[0].id);
const account=(T,E,code,kind)=>admin`SELECT api._publish_synthetic_account(${T}::uuid,${E}::uuid,${code},${kind},NULL::text) AS id`.then(r=>r[0].id);
const PJAN=await period(A.T,EA,'2026-01-01','2026-01-31');
const AR=await account(A.T,EA,'1100','ASSET'),REV=await account(A.T,EA,'4000','INCOME');
// 113 (card #169 E1): a journal is written only by the private engine api._post_native_journal, every line with a business linked to the
// journal's entity and one of its sites; the fixture business (linked to EA from 2025-01-01) and site are direct synthetic rows (b02-exit shape)
const PROFILE=uuid(),BA=uuid(),SA=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'b04s3-'+PROFILE.slice(0,8)},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
    parameters:{profile_key:'b04s3-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
await A.grant('owner','CreateSite');
{const d=await decideFor(admin,A,P)('owner','CreateSite');
  await admin`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
    VALUES (${BA},${A.T},1,now(),now(),'Synthetic business',${PROFILE},'ACTIVE',${'setup-b04s3-'+BA.slice(0,8)})`;
  await admin`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
    VALUES (${uuid()},${A.T},1,now(),now(),${BA},${EA},'2025-01-01T00:00:00Z',NULL)`;
  await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
    VALUES (${SA},${A.T},1,now(),now(),${BA},${'s3-'+SA.slice(0,8)},'Synthetic shop','SHOP','ACTIVE',now(),${P.owner},${d},${'k-s3-'+SA.slice(0,8)},${'0'.repeat(64)})`;}
const regParty=(who,X,name)=>as(who,tx=>tx.unsafe(`SELECT * FROM api.register_party($1,$2::uuid,$3::jsonb,$4)`,
  [S(who),X.T,{party_name:name,party_kind:'ORGANIZATION',roles:[{scope_id:X.R,role_key:'customer'}]},key('party-'+X.T.slice(0,8))]).then(one));
const PA=(await regParty('clerk',A,'Synthetic Customer A')).party_id,PB=(await regParty('other',B,'Synthetic Customer B')).party_id;

await test('O-05',async(o,ok)=>{
  o.acceptance=false;o.policy_version=POLICY;o.party=PA;
  const before=await census();const ROLL=new Error('rollback');
  const probe=async(tx,f)=>{await tx`SAVEPOINT p`;try{await f();await tx`SET CONSTRAINTS ALL IMMEDIATE`;await tx`SET CONSTRAINTS ALL DEFERRED`;await tx`RELEASE SAVEPOINT p`;return 'OK';}
    catch(e){await tx`ROLLBACK TO SAVEPOINT p`;await tx`SET CONSTRAINTS ALL DEFERRED`;return e?.code?`${e.code}:${e.message}`:String(e?.message??e);}};
  const occ=async(tx,ns)=>{const id=uuid();await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
    VALUES (${id},${A.T},1,now(),now(),${ns},${id},${'0'.repeat(64)},${P.clerk},now(),now(),'RECORDED')`;return id;};
  const item=(tx,s)=>{const id=s.id??uuid();return tx`INSERT INTO fin.open_item (id,tenant_id,version,created_at,updated_at,entity_id,party_id,journal_line_id,due_date,original_amount,currency,state)
    VALUES (${id},${s.tenant??A.T},1,now(),now(),${s.entity??EA},${s.party??PA},${s.line},'2026-02-28',${s.amount??100},${s.currency??'XTS'},'OPEN')`.then(()=>id);};
  const alloc=(tx,s)=>{const id=s.id??uuid();return tx`INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id)
    VALUES (${id},${s.tenant??A.T},1,now(),now(),${s.item},${s.occ},${s.slot??'s'},${s.amount},${s.original??null},${s.tender??ids.T})`.then(()=>id);};
  const r={};const ids={};
  try{await admin.begin(async tx=>{
    // 113: the journal holds are gone (the private engine writes it). 143 / 144: the hold of both open-item tables and of pay.tender is the
    // producer guard (their only producers are private writers), so the three guards are disabled here; every other trigger stays on
    r.item_guarded=await probe(tx,()=>item(tx,{line:uuid()}));
    r.allocation_guarded=await probe(tx,()=>alloc(tx,{item:uuid(),occ:uuid(),amount:1,tender:uuid()}));
    await tx.unsafe(`ALTER TABLE fin.open_item DISABLE TRIGGER a_guard_b04_producer`);
    await tx.unsafe(`ALTER TABLE fin.open_item_allocation DISABLE TRIGGER a_guard_b04_producer`);await tx.unsafe(`ALTER TABLE pay.tender DISABLE TRIGGER guard_b04_producer`);
    // the tender here has a party and neither a bank nor a drawer: its facts are left out, the checks of 144 and 149 of an allocation against its tender stay on.
    // A bill is an item on a credit line; an item on a debit line is an advance, which only its own tender may use (149)
    await tx.unsafe(`ALTER TABLE pay.tender DROP CONSTRAINT IF EXISTS tender_bank_facts_all_or_none, DROP CONSTRAINT IF EXISTS tender_facts_of_one_source`);
    await tx`SET CONSTRAINTS ALL DEFERRED`;
    // a balanced journal of entity EA (067 invariants), lines in the posting transaction
    let L1,L2,L4;const jo=await occ(tx,'fin.journal');
    r.journal=await probe(tx,async()=>{
      const lines=[[AR,'DEBIT'],[REV,'CREDIT'],[AR,'DEBIT'],[REV,'CREDIT']].map(([a,side])=>({account_id:a,business_id:BA,site_id:SA,side,transaction_amount:'100',currency:'XTS',fx_rate:'1'}));
      const [{id:J}]=await tx`SELECT api._post_native_journal(${A.T}::uuid,${EA}::uuid,${jo}::uuid,'FIN_JOURNAL','s3',${POLICY}::uuid,'2026-01-15T10:00:00Z'::timestamptz,${tx.json(lines)}::jsonb,NULL::uuid) AS id`;
      [L1,L2,,L4]=(await tx`SELECT id FROM fin.journal_line WHERE journal_id=${J} ORDER BY line_no`).map(x=>x.id);});
    r.item=await probe(tx,async()=>{ids.I1=await item(tx,{line:L2});});
    r.item_second_on_line=await probe(tx,()=>item(tx,{line:L2}));
    r.item_other_entity=await probe(tx,()=>item(tx,{line:L1,entity:EA2}));
    r.item_other_currency=await probe(tx,()=>item(tx,{line:L1,currency:'XTT'}));
    r.item_zero_amount=await probe(tx,()=>item(tx,{line:L1,amount:0}));
    r.item_unknown_party=await probe(tx,()=>item(tx,{line:L1,party:uuid()}));
    r.item_cross_tenant_party=await probe(tx,()=>item(tx,{line:L1,party:PB}));
    r.item_unknown_line=await probe(tx,()=>item(tx,{line:uuid()}));
    r.item_cross_tenant=await probe(tx,()=>item(tx,{line:L1,tenant:B.T,entity:EB,party:PB}));
    r.item_2=await probe(tx,async()=>{ids.I2=await item(tx,{line:L4,amount:50});});
    r.item_on_debit_line=await probe(tx,async()=>{ids.V=await item(tx,{line:L1});});
    const o1=await occ(tx,'fin.open_item_allocation'),o2=await occ(tx,'fin.open_item_allocation');
    r.tender=await probe(tx,async()=>{const id=uuid();await tx`INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,party_id)
      VALUES (${id},${A.T},1,now(),now(),${o1},'s3',1000,'XTS','synthetic',${PA})`;ids.T=id;});
    r.tender_nobody=await probe(tx,async()=>{const id=uuid();await tx`INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind)
      VALUES (${id},${A.T},1,now(),now(),${o1},'s3n',1000,'XTS','synthetic')`;ids.N=id;});
    r.alloc_other_party=await probe(tx,()=>alloc(tx,{item:ids.I1,occ:o1,slot:'n1',amount:1,tender:ids.N}));
    r.alloc=await probe(tx,async()=>{ids.A1=await alloc(tx,{item:ids.I1,occ:o1,slot:'a1',amount:60});});
    r.alloc_duplicate_slot=await probe(tx,()=>alloc(tx,{item:ids.I1,occ:o1,slot:'a1',amount:1}));
    r.alloc_over=await probe(tx,()=>alloc(tx,{item:ids.I1,occ:o1,slot:'a2',amount:41}));
    r.alloc_rest=await probe(tx,async()=>{ids.A2=await alloc(tx,{item:ids.I1,occ:o1,slot:'a2',amount:40});});
    r.alloc_beyond_full=await probe(tx,()=>alloc(tx,{item:ids.I1,occ:o1,slot:'a3',amount:'0.00000001'}));
    r.alloc_unknown_tender=await probe(tx,()=>alloc(tx,{item:ids.I2,occ:o1,slot:'t1',amount:1,tender:uuid()}));
    r.alloc_zero=await probe(tx,()=>alloc(tx,{item:ids.I1,occ:o1,slot:'a3',amount:0}));
    r.reverse=await probe(tx,async()=>{ids.R1=await alloc(tx,{item:ids.I1,occ:o2,slot:'r1',amount:30,original:ids.A1});});
    r.reverse_over=await probe(tx,()=>alloc(tx,{item:ids.I1,occ:o2,slot:'r2',amount:31,original:ids.A1}));
    r.reverse_rest=await probe(tx,()=>alloc(tx,{item:ids.I1,occ:o2,slot:'r2',amount:30,original:ids.A1}));
    r.reverse_of_reversal=await probe(tx,()=>alloc(tx,{item:ids.I1,occ:o2,slot:'r3',amount:1,original:ids.R1}));
    r.alloc_other_item=await probe(tx,async()=>{ids.A3=await alloc(tx,{item:ids.I2,occ:o1,slot:'b1',amount:10});});
    r.reverse_other_item=await probe(tx,()=>alloc(tx,{item:ids.I1,occ:o2,slot:'r4',amount:1,original:ids.A3}));
    r.self_reference=await probe(tx,()=>{const id=uuid();return alloc(tx,{id,item:ids.I1,occ:o2,slot:'r5',amount:1,original:id});});
    r.cross_tenant_allocation=await probe(tx,()=>alloc(tx,{tenant:B.T,item:ids.I1,occ:o2,slot:'x1',amount:1}));
    r.realloc_after_reversal=await probe(tx,()=>alloc(tx,{item:ids.I1,occ:o1,slot:'a4',amount:60}));
    r.alloc_after_full_again=await probe(tx,()=>alloc(tx,{item:ids.I1,occ:o1,slot:'a5',amount:1}));
    // outstanding derived from allocations only: original - (forward - reversed)
    r.outstanding=(await tx`SELECT i.original_amount-coalesce(sum(a.amount) FILTER (WHERE a.original_allocation_id IS NULL),0)+coalesce(sum(a.amount) FILTER (WHERE a.original_allocation_id IS NOT NULL),0) AS v
      FROM fin.open_item i LEFT JOIN fin.open_item_allocation a ON a.tenant_id=i.tenant_id AND a.open_item_id=i.id WHERE i.id IN (${ids.I1},${ids.I2}) GROUP BY i.id,i.original_amount ORDER BY i.original_amount`).map(x=>Number(x.v));
    // an advance (149): only the tender it came from uses it, never as the money of that tender, never without a bill of the same amount and its journal;
    // V sits in the journal of occurrence jo, so its tender is the one of jo
    const o3=await occ(tx,'pay.advance_use');
    r.tender_of_advance=await probe(tx,async()=>{const id=uuid();await tx`INSERT INTO pay.tender (id,tenant_id,version,created_at,updated_at,occurrence_id,tender_slot,amount,currency,kind,party_id)
      VALUES (${id},${A.T},1,now(),now(),${jo},'s3v',30,'XTS','synthetic',${PA})`;ids.TV=id;});
    const both=(tx,s)=>tx`INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id,tender_id)
      SELECT x.id,${A.T},1,now(),now(),x.item,${o3},x.slot,x.amount,NULL,${ids.TV} FROM (VALUES (${s.bill}::uuid,${ids.I2}::uuid,'use',${s.amount}::numeric),(${uuid()}::uuid,${ids.V}::uuid,'used',${s.from??s.amount}::numeric)) x(id,item,slot,amount)`;
    r.advance_of_another_tender=await probe(tx,()=>alloc(tx,{item:ids.V,occ:o1,slot:'v1',amount:1}));
    r.advance_as_money=await probe(tx,()=>alloc(tx,{item:ids.V,occ:jo,slot:'v1',amount:1,tender:ids.TV}));
    r.advance_without_bill=await probe(tx,()=>alloc(tx,{item:ids.V,occ:o3,slot:'v1',amount:1,tender:ids.TV}));
    r.bill_without_advance=await probe(tx,()=>alloc(tx,{item:ids.I2,occ:o3,slot:'v1',amount:1,tender:ids.TV}));
    r.advance_other_amount=await probe(tx,()=>both(tx,{bill:uuid(),amount:10,from:9}));
    r.advance_without_journal=await probe(tx,()=>both(tx,{bill:uuid(),amount:10}));
    r.advance_journal=await probe(tx,()=>tx`SELECT api._post_native_journal(${A.T}::uuid,${EA}::uuid,${o3}::uuid,'FIN_JOURNAL','use',${POLICY}::uuid,'2026-01-16T10:00:00Z'::timestamptz,
      ${tx.json([[REV,'DEBIT'],[AR,'CREDIT']].map(([a,side])=>({account_id:a,business_id:BA,site_id:SA,side,transaction_amount:'10',currency:'XTS',fx_rate:'1'})))}::jsonb,NULL::uuid)`);
    r.advance_used=await probe(tx,async()=>{ids.U=uuid();await both(tx,{bill:ids.U,amount:10});});
    r.advance_use_reversal=await probe(tx,()=>alloc(tx,{item:ids.I2,occ:o2,slot:'v2',amount:1,original:ids.U,tender:ids.TV}));
    r.reversal_other_tender=await probe(tx,()=>alloc(tx,{item:ids.I2,occ:o2,slot:'v3',amount:1,original:ids.A3,tender:ids.TV}));
    r.exceeds_tender=await probe(tx,()=>alloc(tx,{item:ids.I2,occ:jo,slot:'v4',amount:21,tender:ids.TV}));
    r.update_allocation=await probe(tx,()=>tx`UPDATE fin.open_item_allocation SET amount=1 WHERE id=${ids.A1}`);
    r.update_item=await probe(tx,()=>tx`UPDATE fin.open_item SET state='CLOSED' WHERE id=${ids.I1}`);
    throw ROLL;});}catch(e){if(e!==ROLL)throw e;}
  o.r=r;
  const want={item_guarded:GUARDED,allocation_guarded:GUARDED_ALLOCATION,tender:'OK',tender_nobody:'OK',alloc_other_party:'23514:open_item_allocation_tender_mismatch',alloc_unknown_tender:'23503:',journal:'OK',item:'OK',item_second_on_line:'23505:',item_other_entity:'23514:open_item_line_not_in_entity',item_other_currency:'23514:open_item_currency_not_line_currency',
    item_zero_amount:'23514:',item_unknown_party:'23503:',item_cross_tenant_party:'23503:',item_unknown_line:'23503:',item_cross_tenant:'23503:',item_2:'OK',item_on_debit_line:'OK',
    alloc:'OK',alloc_duplicate_slot:'23505:',alloc_over:'23514:open_item_over_allocated',alloc_rest:'OK',alloc_beyond_full:'23514:open_item_over_allocated',alloc_zero:'23514:',
    reverse:'OK',reverse_over:'23514:open_item_allocation_over_reversed',reverse_rest:'OK',reverse_of_reversal:'23514:open_item_allocation_reversal_of_reversal',
    alloc_other_item:'OK',reverse_other_item:'23514:open_item_allocation_reversal_other_item',self_reference:'23514:',cross_tenant_allocation:'23503:',
    realloc_after_reversal:'OK',alloc_after_full_again:'23514:open_item_over_allocated',
    tender_of_advance:'OK',advance_of_another_tender:'23514:open_item_allocation_advance_of_another_tender',advance_as_money:'23514:open_item_allocation_without_money',
    advance_without_bill:'23514:open_item_allocation_without_money',bill_without_advance:'23514:open_item_allocation_without_money',advance_other_amount:'23514:open_item_allocation_without_money',
    advance_without_journal:'23514:open_item_allocation_without_journal',advance_journal:'OK',advance_used:'OK',
    advance_use_reversal:'55000:HELD: ADVANCE_USE_REVERSAL_HELD: the use of an advance is not taken back in r1; re-entry ReverseTenderAllocation (C-263)',
    reversal_other_tender:'23514:open_item_allocation_reversal_other_tender',exceeds_tender:'23514:open_item_allocation_exceeds_tender',
    update_allocation:'23514:open_item_allocation identity is immutable',update_item:'23514:open_item identity is immutable'};
  for(const [k,v] of Object.entries(want))ok(typeof r[k]==='string'&&(v.endsWith(':')?r[k].startsWith(v):r[k]===v),`${k}: ${v} (got ${r[k]})`);
  ok(r.item_second_on_line?.includes('"open_item_one_per_line"'),'second item on one line refused by open_item_one_per_line');
  ok(r.item_zero_amount?.includes('"open_item_amount_positive"'),'zero amount refused by open_item_amount_positive');
  ok(r.alloc_duplicate_slot?.includes('"open_item_allocation_slot_unique"'),'duplicate slot refused by open_item_allocation_slot_unique (G5)');
  ok(r.alloc_zero?.includes('"open_item_allocation_amount_positive"'),'zero allocation refused by open_item_allocation_amount_positive');
  ok(r.self_reference?.includes('"open_item_allocation_not_self"'),'self reference refused by open_item_allocation_not_self');
  ok(JSON.stringify(r.outstanding)===JSON.stringify([40,0]),'outstanding derived: item 2 = 50 - 10, item 1 = 100 - (60+40+60) + (30+30) (got '+JSON.stringify(r.outstanding)+')');
  const after=await census();o.changed=delta(before,after);ok(empty(o.changed),'nothing survives the preview');
  const [c]=await admin`SELECT count(*)::int AS guarded FROM pg_trigger WHERE tgenabled='O' AND tgtype=7 AND NOT tgisinternal
    AND ((tgrelid IN ('fin.open_item'::regclass,'fin.open_item_allocation'::regclass) AND tgname='a_guard_b04_producer') OR (tgrelid='pay.tender'::regclass AND tgname='guard_b04_producer'))`;
  o.holds_after=c;ok(c.guarded===3,'the three producer guards are enabled again after the rollback');
});

notRun('O-06','RecognizeReceivable is HELD: recognition from a certified basis (server-derived amount, C024) needs its HELD source. AllocateOpenItem and ReverseTenderAllocation, their replay, conflict and concurrent use are proven by tests/b04-pay-bank-command-postgres.mjs and tests/b04-pay-reverse-allocation-postgres.mjs.',
  ['B04 admission: the Q-2(i) native journal route (journal lines)','an admitted certified recognition basis kind','B04 S8 tender writer with the FIN_OPEN_ITEM_ALLOCATION effect kind (K-3 handover on 058)']);

await finish('b04_s3_postgres');
