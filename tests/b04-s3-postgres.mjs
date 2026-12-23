// B04 pre-build slice S3 (migration 069, provisional): FIN open items and their allocations (receipt key b04_s3_postgres). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database. NOT admitted (b04/README.md). Sources: R02 fin.open_item, fin.open_item_allocation; C/49
// RecognizeReceivable, C/201 AllocateOpenItem, C/262 ReverseTenderAllocation; b04/reports/SLICE_PLAN.md S3; b04/DECISIONS.md D-17, D-18.
//   O-01  structure: FORCE RLS, append-only, no client or PUBLIC privilege, no write policy or definer INSERT, FKs indexed and validated;
//         open_item_unadmitted and open_item_allocation_unadmitted CHECK (false); one open item per journal line; amounts > 0; one allocation
//         per (tenant, occurrence, slot) (G5); no stored balance (outstanding is derived from allocations); the allocation check takes the
//         per-open-item advisory lock (D-18).
//   O-02  no writer: no function writes either table.
//   O-03  RecognizeReceivable / AllocateOpenItem / ReverseTenderAllocation HELD 55000 before authority with the exact re-entry; unbound 42501;
//         malformed 23514; K-1 rows MONETARY HELD (069); no K-5 row.
//   O-04  history and direct writes refused (owner hits the physical hold; app role 42501; UPDATE / DELETE / TRUNCATE refused).
//   O-05  hold_lifted_preview (acceptance:false; D-14): in ONE rolled-back transaction with ONLY the two open-item *_unadmitted CHECKs dropped
//         (since 113 the balanced journal is posted by the private engine api._post_native_journal, business and site on every line), it names the REAL PostJournal policy version (B02 pipeline) and its open item
//         names a REAL party (the B03 RegisterParty writer). Second item on one line, entity or currency other than the line's (D-17), zero
//         amount, unknown or cross-tenant party / line, duplicate slot, over-allocation, over-reversal, reversal of a reversal, reversal of
//         another item's allocation, self reference, cross-tenant allocation: all refused; a reversal frees its amount; outstanding derived.
//         Nothing survives the rollback.
//   O-06  NOT_RUN with re-entry: the recognition and allocation writers (certified basis, tender verification, concurrent allocation of one
//         open item under the D-18 lock across sessions, replay / conflict, the PAY line delegation) need their HELD sources.
// Usage: node tests/b04-s3-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,one,refusal,UNBOUND,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {decideFor} from './lib-settings-flow.mjs';

const H=await harness('b04s3',['clerk','other']);
const {admin,w,P,S,key,as,unbound,census,delta,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const TABLES=['fin.open_item','fin.open_item_allocation'];
const R={
  recognize:'55000:HELD: RECOGNITION_BASIS_NOT_ADMITTED: RecognizeReceivable derives its amount from a certified recognition basis and no certified basis registry is admitted (PROJECT_BILLING is a later package); the open item names a journal line and no journal producer is admitted; re-entry B04 admission: the Q-2(i) native journal route (MC04 combined ruling 2026-12-11) and an admitted recognition basis kind (C024: server-derived amount)',
  allocate:'55000:HELD: TENDER_NOT_ADMITTED: AllocateOpenItem allocates a verified pay.tender and no tender writer is admitted (B04 S8); no open item can exist while RecognizeReceivable is HELD; re-entry B04 S8 with the FIN_OPEN_ITEM_ALLOCATION effect kind and its K-3 handover on 058',
  reverse:'55000:HELD: ALLOCATION_NOT_ADMITTED: ReverseTenderAllocation reverses an existing allocation through the PAY line writer and no allocation or tender writer is admitted; re-entry B04 S8 (PAY tender allocation writer) with AllocateOpenItem',
};
const CMDS=[['recognize_receivable','RecognizeReceivable','recognize'],['allocate_open_item','AllocateOpenItem','allocate'],['reverse_tender_allocation','ReverseTenderAllocation','reverse']];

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
      has_table_privilege('c10_definer',c.oid,'INSERT') AS definer_insert,
      (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname='fin' AND p.tablename=c.relname AND p.cmd<>'SELECT') AS write_policies
    FROM pg_class c WHERE c.oid=to_regclass(${t})`;
    o[t]=x;ok(x&&x.rls&&x.append_only&&!x.client&&!x.public_acl&&!x.definer_insert&&x.write_policies===0,t+': FORCE RLS, append-only, no client / PUBLIC / definer write');
    const n=t.split('.')[1];const [u]=await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t}) AND conname=${n+'_unadmitted'}`;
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
    'open_item_allocation_tenant_id_occurrence_id_fkey FOREIGN KEY (tenant_id, occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT',
    'open_item_allocation_tenant_id_original_allocation_id_fkey FOREIGN KEY (tenant_id, original_allocation_id) REFERENCES fin.open_item_allocation(tenant_id, id) ON DELETE RESTRICT'])
    ok(al.includes(c),'open_item_allocation: '+c);
  o.open_item_columns=(await admin`SELECT string_agg(attname,',' ORDER BY attnum) s FROM pg_attribute WHERE attrelid='fin.open_item'::regclass AND attnum>0 AND NOT attisdropped`)[0].s;
  ok(o.open_item_columns==='id,tenant_id,version,created_at,updated_at,entity_id,party_id,journal_line_id,due_date,original_amount,currency,state','open_item: Master columns only, no stored balance');
  o.fk_state=(await admin`SELECT count(*)::int n, count(*) FILTER (WHERE NOT convalidated)::int unvalidated FROM pg_constraint WHERE conrelid IN ('fin.open_item'::regclass,'fin.open_item_allocation'::regclass) AND contype='f'`)[0];
  ok(o.fk_state.n===8&&o.fk_state.unvalidated===0,'8 FKs, all validated');
  o.unindexed_fks=(await admin`SELECT c.conrelid::regclass::text||':'||c.conname AS fk FROM pg_constraint c
    WHERE c.conrelid IN (to_regclass('fin.open_item'),to_regclass('fin.open_item_allocation')) AND c.contype='f' AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.conrelid
      AND (i.indkey::int2[])[0:array_length(c.conkey,1)-1]=c.conkey) ORDER BY 1`).map(r=>r.fk);
  ok(o.unindexed_fks.length===0,'every S3 FK is led by an index');
  const [lk]=await admin`SELECT p.prosrc ~ 'pg_advisory_xact_lock\\(hashtextextended\\(''fin\\.open_item:''' AS locked, p.prosecdef AS definer FROM pg_proc p WHERE p.oid='fin.check_b04_open_item_allocation_insert'::regproc`;
  o.allocation_lock=lk;ok(lk.locked&&!lk.definer,'the allocation check takes the per-open-item advisory lock, SECURITY INVOKER (D-18)');
});

await test('O-02',async(o,ok)=>{
  o.writers=(await admin`SELECT DISTINCT n.nspname||'.'||p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND p.prosrc ~* '(insert\\s+into|merge\\s+into|update|delete\\s+from)\\s+"?fin"?\\s*\\.\\s*"?(open_item|open_item_allocation)\\M' ORDER BY 1`).map(r=>r.f);
  ok(o.writers.length===0,'nothing writes the S3 tables');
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
  ok(x.out.startsWith('23514:')&&x.out.includes('open_item_unadmitted')&&empty(x.changed),'owner insert refused by the physical hold');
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
  const alloc=(tx,s)=>{const id=s.id??uuid();return tx`INSERT INTO fin.open_item_allocation (id,tenant_id,version,created_at,updated_at,open_item_id,occurrence_id,allocation_slot,amount,original_allocation_id)
    VALUES (${id},${s.tenant??A.T},1,now(),now(),${s.item},${s.occ},${s.slot??'s'},${s.amount},${s.original??null})`.then(()=>id);};
  const r={};const ids={};
  try{await admin.begin(async tx=>{
    // 113: the journal holds are gone (the private engine writes it); only the two open-item holds are dropped here
    for(const [t,c] of [['open_item','open_item_unadmitted'],['open_item_allocation','open_item_allocation_unadmitted']])
      await tx.unsafe(`ALTER TABLE fin.${t} DROP CONSTRAINT ${c}`);
    await tx`SET CONSTRAINTS ALL DEFERRED`;
    // a balanced journal of entity EA (067 invariants), lines in the posting transaction
    let L1,L2;const jo=await occ(tx,'fin.journal');
    r.journal=await probe(tx,async()=>{
      const lines=[[AR,'DEBIT'],[REV,'CREDIT']].map(([a,side])=>({account_id:a,business_id:BA,site_id:SA,side,transaction_amount:'100',currency:'XTS',fx_rate:'1'}));
      const [{id:J}]=await tx`SELECT api._post_native_journal(${A.T}::uuid,${EA}::uuid,${jo}::uuid,'FIN_JOURNAL','s3',${POLICY}::uuid,'2026-01-15T10:00:00Z'::timestamptz,${tx.json(lines)}::jsonb,NULL::uuid) AS id`;
      [L1,L2]=(await tx`SELECT id FROM fin.journal_line WHERE journal_id=${J} ORDER BY line_no`).map(x=>x.id);});
    r.item=await probe(tx,async()=>{ids.I1=await item(tx,{line:L1});});
    r.item_second_on_line=await probe(tx,()=>item(tx,{line:L1}));
    r.item_other_entity=await probe(tx,()=>item(tx,{line:L2,entity:EA2}));
    r.item_other_currency=await probe(tx,()=>item(tx,{line:L2,currency:'XTT'}));
    r.item_zero_amount=await probe(tx,()=>item(tx,{line:L2,amount:0}));
    r.item_unknown_party=await probe(tx,()=>item(tx,{line:L2,party:uuid()}));
    r.item_cross_tenant_party=await probe(tx,()=>item(tx,{line:L2,party:PB}));
    r.item_unknown_line=await probe(tx,()=>item(tx,{line:uuid()}));
    r.item_cross_tenant=await probe(tx,()=>item(tx,{line:L2,tenant:B.T,entity:EB,party:PB}));
    r.item_on_credit_line=await probe(tx,async()=>{ids.I2=await item(tx,{line:L2,amount:50});});
    const o1=await occ(tx,'fin.open_item_allocation'),o2=await occ(tx,'fin.open_item_allocation');
    r.alloc=await probe(tx,async()=>{ids.A1=await alloc(tx,{item:ids.I1,occ:o1,slot:'a1',amount:60});});
    r.alloc_duplicate_slot=await probe(tx,()=>alloc(tx,{item:ids.I1,occ:o1,slot:'a1',amount:1}));
    r.alloc_over=await probe(tx,()=>alloc(tx,{item:ids.I1,occ:o1,slot:'a2',amount:41}));
    r.alloc_rest=await probe(tx,async()=>{ids.A2=await alloc(tx,{item:ids.I1,occ:o1,slot:'a2',amount:40});});
    r.alloc_beyond_full=await probe(tx,()=>alloc(tx,{item:ids.I1,occ:o1,slot:'a3',amount:'0.00000001'}));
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
    r.update_allocation=await probe(tx,()=>tx`UPDATE fin.open_item_allocation SET amount=1 WHERE id=${ids.A1}`);
    r.update_item=await probe(tx,()=>tx`UPDATE fin.open_item SET state='CLOSED' WHERE id=${ids.I1}`);
    throw ROLL;});}catch(e){if(e!==ROLL)throw e;}
  o.r=r;
  const want={journal:'OK',item:'OK',item_second_on_line:'23505:',item_other_entity:'23514:open_item_line_not_in_entity',item_other_currency:'23514:open_item_currency_not_line_currency',
    item_zero_amount:'23514:',item_unknown_party:'23503:',item_cross_tenant_party:'23503:',item_unknown_line:'23503:',item_cross_tenant:'23503:',item_on_credit_line:'OK',
    alloc:'OK',alloc_duplicate_slot:'23505:',alloc_over:'23514:open_item_over_allocated',alloc_rest:'OK',alloc_beyond_full:'23514:open_item_over_allocated',alloc_zero:'23514:',
    reverse:'OK',reverse_over:'23514:open_item_allocation_over_reversed',reverse_rest:'OK',reverse_of_reversal:'23514:open_item_allocation_reversal_of_reversal',
    alloc_other_item:'OK',reverse_other_item:'23514:open_item_allocation_reversal_other_item',self_reference:'23514:',cross_tenant_allocation:'23503:',
    realloc_after_reversal:'OK',alloc_after_full_again:'23514:open_item_over_allocated',
    update_allocation:'23514:open_item_allocation identity is immutable',update_item:'23514:open_item identity is immutable'};
  for(const [k,v] of Object.entries(want))ok(typeof r[k]==='string'&&(v.endsWith(':')?r[k].startsWith(v):r[k]===v),`${k}: ${v} (got ${r[k]})`);
  ok(r.item_second_on_line?.includes('"open_item_one_per_line"'),'second item on one line refused by open_item_one_per_line');
  ok(r.item_zero_amount?.includes('"open_item_amount_positive"'),'zero amount refused by open_item_amount_positive');
  ok(r.alloc_duplicate_slot?.includes('"open_item_allocation_slot_unique"'),'duplicate slot refused by open_item_allocation_slot_unique (G5)');
  ok(r.alloc_zero?.includes('"open_item_allocation_amount_positive"'),'zero allocation refused by open_item_allocation_amount_positive');
  ok(r.self_reference?.includes('"open_item_allocation_not_self"'),'self reference refused by open_item_allocation_not_self');
  ok(JSON.stringify(r.outstanding)===JSON.stringify([40,0]),'outstanding derived: item 2 = 50 - 10, item 1 = 100 - (60+40+60) + (30+30) (got '+JSON.stringify(r.outstanding)+')');
  const after=await census();o.changed=delta(before,after);ok(empty(o.changed),'nothing survives the preview');
  const [c]=await admin`SELECT count(*)::int n FROM pg_constraint WHERE conname IN ('open_item_unadmitted','open_item_allocation_unadmitted') AND contype='c'`;
  ok(c.n===2,'both open-item holds are back after the rollback');
});

notRun('O-06','RecognizeReceivable, AllocateOpenItem and ReverseTenderAllocation are HELD: recognition from a certified basis (server-derived amount, C024), allocation of a verified tender, concurrent allocation of one open item from two sessions under the D-18 lock (one wins, no over-allocation), replay / conflict, and the reversal through the PAY line writer need their HELD sources.',
  ['B04 admission: the Q-2(i) native journal route (journal lines)','an admitted certified recognition basis kind','B04 S8 tender writer with the FIN_OPEN_ITEM_ALLOCATION effect kind (K-3 handover on 058)']);

await finish('b04_s3_postgres');
