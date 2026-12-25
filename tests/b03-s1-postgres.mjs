// B03 pre-build slice S1 (migration 058, provisional): effect core held, C/301 OpenEvidenceIntent, C/299 held, AP05-D1 (receipt key
// b03_s1_postgres). Real PostgreSQL, an ACTUAL restricted LOGIN role (member of c10_app_writer), SYNTHETIC data only.
//   S1-01  T/273, T/412, T/457 exist: FORCE RLS, append-only statement trigger, producer guard; T/412 has the 15 typed target columns with
//          no foreign key (F-S1-1) except the targets an owning package has admitted with their exact native FK (ADMITTED: B04 S11
//          commitment_event_id -> tre.commitment_event, b04/DECISIONS.md D-33), the one-target XOR and the kind/column match.
//   S1-02  no effect kind is admitted to anyone but its owning writer: even the table owner gets 55000 EFFECT_KIND_NOT_ADMITTED on each of
//          the three tables; nothing written. (B04 S11 admits TRE_COMMITMENT for c10_definer only; its own suite proves it.)
//   S1-03  constraint probes (owner, session_replication_role=replica, rolled back): two targets, a kind/column mismatch, an unknown kind,
//          and each typed target not ADMITTED (14 of 15) is physically NULL-only (MC04 C1: CHECK effect_binding_unadmitted_<column>, also
//          with triggers off).
//   S1-04  OpenEvidenceIntent RULE_DEFINITION / APPROVAL: intent, RECORDED no-effect receipt (effect_refs [], committed_at NULL), occurrence,
//          audit row; ops.bind_evidence_source accepted it (source_result = the receipt's native_evidence_result).
//   S1-05  OpenEvidenceIntent CAPABILITY_BLUEPRINT and RULE_DEFINITION / method_version_ref.
//   S1-06  replay: same key and payload returns the same intent (replayed; only the authority decision row, as in the B02 writers);
//          changed payload or another actor: 23505.
//   S1-07  HELD before authority, nothing written, key reusable: OPENING_IMPORT (MC04 19:53 Q-1: design candidate, RD-082), the four Q-2
//          families TRADE_SCAN_SCHEME / TRADE_MEASUREMENT_METHOD / UNIT_AND_ALIASES / UNIT_ROLE_AND_PACKAGE (ACCEPT-MODIFIED in
//          design, each HELD until its certified schema, handler, proof and admission, K-3 handover); refused even without any grant.
//          [069 HW5] formula_ref is admitted (MC04 final ruling TR-03): its intent opens with a grant and is refused without one.
//          [105 B03-RD082-R1] OPENING_IMPORT is admitted synthetic-only (Control CORE10_Q_BATON_CONTROL_3 C3-08 D1): target_key other
//          than opening_batch is 23514 before authority, and at the tenant root (not an ENTITY scope) 23514 after authority (no grant: 42501),
//          nothing written; every OTHER OPENING_* kind (here OPENING_BALANCE) keeps the exact OPENING_INTENT_KIND_NOT_ADMITTED hold.
//   S1-08  invalid requests (missing, extra or non-string field, bad digest, bad time, past expiry, unknown kind): 23514, nothing written.
//   S1-09  authority: unbound, another bound subject, no grant, other tenant: refused, nothing written.
//   S1-10  one intent per (tenant, scope, kind, key): a second key for the same intent key is 23505.
//   S1-11  RegisterEvidenceArtifact: the B02 CAPABILITY pair and B03 subjects (consent, opening, retirement) 55000 EVIDENCE_PAIR_NOT_ADMITTED,
//          [068 HW4] the RULE_DEFINITION pair is native (synthetic only): an incomplete request is 23514, nothing written;
//          [105 B03-RD082-R1] so is the opening pair OPENING_SOURCE_DOCUMENT / OPENING_IMPORT_INTENT (C3-08 D1); consent keeps the hold;
//          re-entry MC04 19:53 Q-1(c) RD-082 (the candidate itself: b03/candidate, suite b03-e1c).
//   S1-12  AP05-D1: retention_policy_id stays NULL-only; no UPDATE/DELETE/TRUNCATE privilege for the runtime roles; owner DELETE refused.
//   S1-13  registry: K-1 OpenEvidenceIntent SUPPORTED / RegisterEvidenceArtifact HELD (058); K-5 OpenEvidenceIntent MANDATORY (163, K-177 (1); OPTIONAL in 058).
//   S1-14  no false committed receipt: every receipt of this run has effect_refs [] and committed_at NULL; zero slots, bindings, effects.
// Usage: node tests/b03-s1-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import {harness,uuid,one,refusal,UNBOUND,AUTH} from './lib-b03.mjs';

const H=await harness('s1',['adm','adm2','nob','bown']);
const {admin,w,S,key,as,unbound,nw,test,setup,finish}=H;
const sha=s=>createHash('sha256').update(s).digest('hex');
const future=()=>new Date(Date.now()+3_600_000).toISOString().replace(/\.\d+Z$/,'Z');
const open=(who,X,req,ik,conn)=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one),conn);
const reg=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${ik})`.then(one));
const intent=(X,o={})=>({scope_id:X.R,intent_kind:'RULE_DEFINITION',intent_key:'ik-'+uuid().slice(0,8),target_key:'APPROVAL',version_key:'v1',
  target_digest:sha('d'+uuid()),expires_at:future(),...o});
const HELD_KEY=(m,k)=>m.startsWith('55000:HELD: '+k+':');
const TABLES=['ops.committed_effect_slot','ops.effect_binding','ops.configuration_consumption_effect'];
const TARGETS=['journal_id','movement_id','tender_id','tender_allocation_line_id','open_item_allocation_id','open_item_id','clearing_item_id',
  'settlement_id','reservation_event_id','commitment_event_id','payrun_snapshot_event_id','recall_open_event_id','recall_scope_revision_id',
  'recall_disposition_event_id','recall_closure_event_id'];
// a typed target its owning package has admitted with its exact same-tenant FK (MC04 C1: that package drops only its own NULL-only CHECK)
const ADMITTED={commitment_event_id:'FOREIGN KEY (tenant_id, commitment_event_id) REFERENCES tre.commitment_event(tenant_id, id) ON DELETE RESTRICT'};
const HELD_TARGETS=TARGETS.filter(c=>!ADMITTED[c]);

let A,B;const receipts=[];
try{
({A,B}=await setup({A:['adm','adm2','nob'],B:['bown']}));
await A.grant('adm','OpenEvidenceIntent');await A.grant('adm2','OpenEvidenceIntent');await B.grant('bown','OpenEvidenceIntent');
await A.grant('adm','RegisterEvidenceArtifact');
// S1-00: OpenEvidenceIntent is MANDATORY work (K-5; 163, K-177 (1)): a deployment that measures nothing admits it. 058 had it OPTIONAL, held there.
// Outside a live synthetic isolation context, CAPABILITY_BLUEPRINT and RULE_DEFINITION/method_version_ref are HELD before authority: their
// only consumers are synthetic-only (053 B-2), so an intent there would be a dead end (MC04 1yIAjyfw A5).
await test('S1-00',async(o,ok)=>{const r=await nw(()=>open('adm',A,intent(A),key('default-mode')).then(x=>{receipts.push(x.command_receipt_id);return 'OK';}));o.out=r.out;
  ok(r.out==='OK'&&r.changed['ops.evidence_intent']===1&&r.changed['ops.command_receipt']===1,'admitted without a recorded resource mode');
  o.no_marker=(await admin`SELECT sas.live_synthetic_marker() IS NULL AS n`)[0].n;ok(o.no_marker===true,'no live synthetic marker yet');
  for(const [n,over] of Object.entries({capability:{intent_kind:'CAPABILITY_BLUEPRINT',target_key:'capability-x'},method:{target_key:'method_version_ref'}})){
    const x=await nw(()=>open('adm',A,intent(A,over),key('nomarker-'+n)));const nob=await refusal(()=>open('nob',A,intent(A,over),key('nomarker-nob-'+n)));
    o[n]={out:x.out,ungranted:nob};
    ok(HELD_KEY(x.out,'SYNTHETIC_CONTEXT_REQUIRED')&&x.out.includes('B-2'),`${n}: held outside the synthetic context`);
    ok(HELD_KEY(nob,'SYNTHETIC_CONTEXT_REQUIRED'),`${n}: held before authority`);ok(Object.keys(x.changed).length===0,`${n}: nothing written`);}});
const mode=await H.normalMode();H.OUT.setup_mode={status:mode.optional==='ADMIT'?'PASS':'FAIL',observed:mode};

await test('S1-01',async(o,ok)=>{
  for(const t of TABLES){
    const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity AS rls,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype&1)=0 AND (g.tgtype&56)=56) AS append_only,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname='guard_b03_effect_producer') AS guard,
      has_table_privilege('c10_app_writer',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE') AS client_write
      FROM pg_class c WHERE c.oid=to_regclass(${t})`;
    o[t]=x;ok(x&&x.rls&&x.append_only&&x.guard&&!x.client_write,`${t}: RLS, append-only, guard, no client write`);
  }
  const cols=(await admin`SELECT attname FROM pg_attribute WHERE attrelid='ops.effect_binding'::regclass AND attnum>0 AND NOT attisdropped
    AND atttypid='uuid'::regtype AND attname NOT IN ('id','tenant_id','slot_id')`).map(r=>r.attname);
  o.target_columns=cols.length;ok(JSON.stringify([...cols].sort())===JSON.stringify([...TARGETS].sort()),'15 typed target columns');
  const fk=await admin`SELECT conname,pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='ops.effect_binding'::regclass AND contype='f'`;
  o.binding_fks=fk.map(r=>r.d);ok(fk.every(r=>!HELD_TARGETS.some(c=>r.d.includes(c))),'no FK on a typed target column not admitted (F-S1-1)');
  ok(Object.values(ADMITTED).every(d=>fk.some(r=>r.d===d)),'each admitted target has its exact native FK');
  const [d]=await admin`SELECT condeferrable AND condeferred AS d FROM pg_constraint WHERE conname='committed_effect_slot_binding'`;
  ok(d?.d===true,'slot -> binding FK deferred');
});

await test('S1-02',async(o,ok)=>{
  const occ=uuid(),slot=uuid(),bind=uuid(),at=new Date();
  const r=await nw(()=>admin.begin(async tx=>{
    await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (${occ},${A.T},1,${at},${at},'b03.s1.probe',${occ},${sha('x')},${H.P.adm},${at},${at},'RECORDED')`;
    await tx`INSERT INTO ops.committed_effect_slot (id,tenant_id,occurrence_id,source_line_key,effect_kind,ordinal,writer_domain,effect_ref,commit_hash,typed_binding_id)
      VALUES (${slot},${A.T},${occ},'line-1','INV_MOVEMENT',1,'INV',${uuid()},${sha('c')},${bind})`;}));
  o.slot=r.out;ok(HELD_KEY(r.out,'EFFECT_KIND_NOT_ADMITTED'),'slot insert held');ok(Object.keys(r.changed).length===0,'nothing written');
  for(const t of ['ops.effect_binding','ops.configuration_consumption_effect']){
    const x=await nw(()=>admin.begin(async tx=>{
      if(t==='ops.effect_binding')await tx`INSERT INTO ops.effect_binding (id,tenant_id,slot_id,target_kind,movement_id,target_digest)
        VALUES (${uuid()},${A.T},${uuid()},'INV_MOVEMENT',${uuid()},${sha('t')})`;
      else await tx`INSERT INTO ops.configuration_consumption_effect (id,tenant_id,consumption_receipt_id,effect_slot_id,link_kind,effect_digest)
        VALUES (${uuid()},${A.T},${uuid()},${uuid()},'RESULTING_EFFECT',${sha('e')})`;}));
    o[t]=x.out;ok(HELD_KEY(x.out,'EFFECT_KIND_NOT_ADMITTED'),`${t} insert held`);ok(Object.keys(x.changed).length===0,`${t}: nothing written`);
  }
});

await test('S1-03',async(o,ok)=>{
  const probe=f=>refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx);throw new Error('rollback');}));
  o.two_targets=await probe(tx=>tx`INSERT INTO ops.effect_binding (id,tenant_id,slot_id,target_kind,movement_id,journal_id,target_digest)
    VALUES (${uuid()},${A.T},${uuid()},'INV_MOVEMENT',${uuid()},${uuid()},${sha('t')})`);
  o.kind_mismatch=await probe(tx=>tx`INSERT INTO ops.effect_binding (id,tenant_id,slot_id,target_kind,journal_id,target_digest)
    VALUES (${uuid()},${A.T},${uuid()},'INV_MOVEMENT',${uuid()},${sha('t')})`);
  o.unknown_kind=await probe(tx=>tx`INSERT INTO ops.effect_binding (id,tenant_id,slot_id,target_kind,movement_id,target_digest)
    VALUES (${uuid()},${A.T},${uuid()},'SAL_INVOICE',${uuid()},${sha('t')})`);
  o.zero_factor_slot=await probe(tx=>tx`INSERT INTO ops.committed_effect_slot (id,tenant_id,occurrence_id,source_line_key,effect_kind,ordinal,writer_domain,effect_ref,commit_hash,typed_binding_id)
    VALUES (${uuid()},${A.T},${uuid()},'l',${'INV_MOVEMENT'},0,'INV',${uuid()},${sha('c')},${uuid()})`);
  ok(o.two_targets.includes('effect_binding_one_target'),'two targets refused');ok(o.kind_mismatch.includes('effect_binding_target_matches_kind'),'kind/column mismatch refused');
  ok(o.unknown_kind.startsWith('23514:'),'unknown kind refused');ok(o.zero_factor_slot.startsWith('23514:'),'ordinal >= 1');
  const KIND={journal_id:'FIN_JOURNAL',movement_id:'INV_MOVEMENT',tender_id:'PAY_TENDER',tender_allocation_line_id:'PAY_ALLOCATION',
    open_item_allocation_id:'FIN_OPEN_ITEM_ALLOCATION',open_item_id:'FIN_OPEN_ITEM',clearing_item_id:'PAY_CLEARING',settlement_id:'PAY_SETTLEMENT',
    reservation_event_id:'INV_RESERVATION',commitment_event_id:'TRE_COMMITMENT',payrun_snapshot_event_id:'HR_PAYROLL_SNAPSHOT',
    recall_open_event_id:'INV_RECALL_OPEN',recall_scope_revision_id:'INV_RECALL_SCOPE_REVISION',recall_disposition_event_id:'INV_RECALL_DISPOSITION',
    recall_closure_event_id:'INV_RECALL_CLOSURE'};
  o.null_only={};
  for(const c of HELD_TARGETS){o.null_only[c]=await probe(tx=>tx.unsafe(`INSERT INTO ops.effect_binding (id,tenant_id,slot_id,target_kind,${c},target_digest)
    VALUES (gen_random_uuid(),'${A.T}',gen_random_uuid(),'${KIND[c]}',gen_random_uuid(),'${sha('t')}')`));
    ok(o.null_only[c].startsWith('23514:')&&o.null_only[c].includes('effect_binding_unadmitted_'+c),`${c}: NULL-only with triggers off (C1)`);}
  const defs=await admin`SELECT conname,pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='ops.effect_binding'::regclass AND contype='c' AND conname LIKE 'effect_binding_unadmitted_%'`;
  ok(defs.length===HELD_TARGETS.length&&HELD_TARGETS.every(c=>defs.some(r=>r.conname==='effect_binding_unadmitted_'+c&&r.d===`CHECK ((${c} IS NULL))`)),
    `${HELD_TARGETS.length} NULL-only CHECKs (every target not admitted)`);
});

await test('S1-04',async(o,ok)=>{
  const req=intent(A),ik=key('open');
  const r=await nw(()=>open('adm',A,req,ik));
  o.out=r.out;o.changed=r.changed;ok(r.out==='OK','intent opened');
  ok(r.changed['ops.evidence_intent']===1&&r.changed['ops.command_receipt']===1&&r.changed['ops.occurrence']===1&&r.changed['aud.audit_record']===1,'intent, receipt, occurrence, audit');
  const [c]=await admin`SELECT c.*,i.source_result,i.id AS iid FROM ops.command_receipt c JOIN ops.evidence_intent i ON i.source_receipt_id=c.id
    WHERE c.tenant_id=${A.T} AND c.action_key='OpenEvidenceIntent' AND c.idempotency_key=${ik}`;
  receipts.push(c.id);
  o.receipt={state:c.state,effect_refs:c.effect_refs,committed_at:c.committed_at,contract_version:c.contract_version};
  ok(c.state==='RECORDED'&&JSON.stringify(c.effect_refs)==='[]'&&c.committed_at===null,'RECORDED, no effect, not committed');
  ok(c.contract_version==='0.11-part02-e10-design-candidate','contract version 0.11-part02-e10');
  ok(c.native_evidence_result&&c.source_result===c.native_evidence_result,'bound by ops.bind_evidence_source');
  ok(JSON.stringify(c.result_projection)===JSON.stringify({intent_id:c.iid}),'result projection intent_id');
});

await test('S1-05',async(o,ok)=>{
  o.capability=await refusal(()=>open('adm',A,intent(A,{intent_kind:'CAPABILITY_BLUEPRINT',target_key:'capability-x'}),key('cap')));
  o.method=await refusal(()=>open('adm',A,intent(A,{target_key:'method_version_ref'}),key('meth')));
  ok(o.capability==='OK','CAPABILITY_BLUEPRINT intent');ok(o.method==='OK','method_version_ref intent');
});

await test('S1-06',async(o,ok)=>{
  const req=intent(A),ik=key('replay');
  const first=await open('adm',A,req,ik);
  const r=await nw(async()=>{const again=await open('adm',A,req,ik);o.same=again.intent_id===first.intent_id&&again.replayed===true;return 'OK';});
  o.replay_changed=r.changed;ok(o.same,'same intent, replayed');ok(JSON.stringify(r.changed)==='{"iam.scope_decision":1}','replay writes only its authority decision (B02 pattern)');
  o.changed_payload=await refusal(()=>open('adm',A,{...req,version_key:'v2'},ik));
  o.other_actor=await refusal(()=>open('adm2',A,req,ik));
  ok(o.changed_payload==='23505:idempotency_key_reused_with_different_payload','changed payload 23505');
  ok(o.other_actor==='23505:idempotency_key_reused_by_another_actor','other actor 23505');
});

await test('S1-07',async(o,ok)=>{
  // [105] OPENING_IMPORT is admitted synthetic-only (C3-08 D1): only to opening_batch, only at an ENTITY scope; nothing written on refusal
  {const t=await nw(()=>open('adm',A,intent(A,{intent_kind:'OPENING_IMPORT',target_key:'opening'}),key('open-opening-target')));
   const tn=await refusal(()=>open('nob',A,intent(A,{intent_kind:'OPENING_IMPORT',target_key:'opening'}),key('open-opening-target-nob')));
   o.opening_import_target={out:t.out,changed:t.changed,ungranted:tn};
   ok(t.out==='23514:evidence_intent_opening_target_invalid'&&tn===t.out&&Object.keys(t.changed).length===0,'opening_import: [105] target other than opening_batch 23514 before authority, nothing written');
   const r=await nw(()=>open('adm',A,intent(A,{intent_kind:'OPENING_IMPORT',target_key:'opening_batch'}),key('open-opening-root')));
   const rn=await refusal(()=>open('nob',A,intent(A,{intent_kind:'OPENING_IMPORT',target_key:'opening_batch'}),key('open-opening-root-nob')));
   o.opening_import_root={out:r.out,changed:r.changed,ungranted:rn};
   ok(r.out==='23514:evidence_intent_opening_scope_not_entity'&&rn===AUTH&&Object.keys(r.changed).length===0,'opening_import: [105] at the tenant root 23514 after authority (no grant 42501), nothing written');}
  const cases={opening:[{intent_kind:'OPENING_BALANCE',target_key:'opening'},'OPENING_INTENT_KIND_NOT_ADMITTED','Q-1'],
    scan:[{target_key:'TRADE_SCAN_SCHEME'},'RULE_DEFINITION_FAMILY_NOT_ADMITTED','Q-2'],
    measure:[{target_key:'TRADE_MEASUREMENT_METHOD'},'RULE_DEFINITION_FAMILY_NOT_ADMITTED','Q-2'],
    unit_aliases:[{target_key:'UNIT_AND_ALIASES'},'RULE_DEFINITION_FAMILY_NOT_ADMITTED','Q-2'],
    unit_role:[{target_key:'UNIT_ROLE_AND_PACKAGE'},'RULE_DEFINITION_FAMILY_NOT_ADMITTED','Q-2']};
  // a family outside Q-2 is refused too, and its refusal does not point at the Q-2 re-entry
  {const r=await nw(()=>open('adm',A,intent(A,{target_key:'rate_rule_id'}),key('held-other')));o.other_family=r.out;
   ok(HELD_KEY(r.out,'RULE_DEFINITION_FAMILY_NOT_ADMITTED')&&r.out.includes('no B03 re-entry')&&!r.out.includes('Q-2'),'other family: held, no Q-2 re-entry claimed');
   ok(Object.keys(r.changed).length===0,'other family: nothing written');}
  // [069 HW5] formula_ref is admitted (MC04 final ruling TR-03, METRIC_COVERAGE correction): its RULE_DEFINITION intent opens with a grant
  {const r=await nw(()=>open('adm',A,intent(A,{target_key:'formula_ref'}),key('open-formula')));o.formula={out:r.out,changed:Object.keys(r.changed)};
   ok(r.out==='OK'&&r.changed['ops.evidence_intent']===1,'formula: [069] admitted, the intent opens');
   ok((await refusal(()=>open('nob',A,intent(A,{target_key:'formula_ref'}),key('open-formula-nob')))).startsWith('42501:'),'formula: [069] still needs the grant');}
  for(const [n,[over,k,q]] of Object.entries(cases)){
    const ik=key('held-'+n);
    const r=await nw(()=>open('adm',A,intent(A,over),ik));const nob=await refusal(()=>open('nob',A,intent(A,over),key('held-nob')));
    o[n]={out:r.out,changed:r.changed,ungranted:nob};
    ok(HELD_KEY(r.out,k)&&r.out.includes('re-entry MC04 19:53 '+q)&&(q==='Q-1'?r.out.includes('RD-082'):r.out.includes('K-3')),`${n}: 55000 ${k} with re-entry`);ok(Object.keys(r.changed).length===0,`${n}: nothing written`);
    ok(HELD_KEY(nob,k),`${n}: held before authority`);
    ok(await refusal(()=>open('adm',A,intent(A),ik))==='OK',`${n}: key reusable`);
  }
});

await test('S1-08',async(o,ok)=>{
  const base=intent(A);const {expires_at,...missing}=base;void expires_at;
  const cases={missing,extra:{...base,extra:'x'},non_string:{...base,version_key:1},bad_digest:{...base,target_digest:'ABC'},
    bad_time:{...base,expires_at:'tomorrow'},past:{...base,expires_at:'2020-01-01T00:00:00Z'},unknown_kind:{...base,intent_kind:'SOMETHING'},
    bad_scope:{...base,scope_id:'x'}};
  for(const [n,req] of Object.entries(cases)){const r=await nw(()=>open('adm',A,req,key('bad-'+n)));o[n]=r.out;
    ok(r.out.startsWith('23514:'),`${n}: 23514`);ok(Object.keys(r.changed).length===0,`${n}: nothing written`);}
});

await test('S1-09',async(o,ok)=>{
  const req=intent(A);
  const u=await nw(()=>unbound(tx=>tx`SELECT * FROM api.open_evidence_intent(${S('adm')},${A.T}::uuid,${tx.json(req)}::jsonb,${key('ub')})`));
  const other=await nw(()=>as('adm2',tx=>tx`SELECT * FROM api.open_evidence_intent(${S('adm')},${A.T}::uuid,${tx.json(req)}::jsonb,${key('os')})`));
  const nob=await nw(()=>open('nob',A,req,key('nob')));const cross=await nw(()=>open('bown',A,req,key('x')));
  Object.assign(o,{unbound:u.out,other_subject:other.out,no_grant:nob.out,other_tenant:cross.out});
  ok(u.out===UNBOUND&&other.out===UNBOUND,'unbound / other subject refused');ok(nob.out===AUTH,'no grant 42501');ok(cross.out.startsWith('42501:'),'other tenant refused');
  for(const x of [u,other,nob,cross])ok(Object.keys(x.changed).length===0,'nothing written');
});

await test('S1-10',async(o,ok)=>{
  const req=intent(A);await open('adm',A,req,key('dup1'));
  const r=await nw(()=>open('adm',A,{...req},key('dup2')));o.out=r.out;
  ok(r.out==='23505:evidence_intent_key_exists','duplicate intent key 23505');ok(Object.keys(r.changed).length===0,'nothing written');
});

await test('S1-11',async(o,ok)=>{
  const req=(kind,sk)=>({scope_id:A.R,kind,subject_kind:sk,subject_id:uuid(),quarantined_object_ref:'x',expected_content_hash:sha('a'),
    captured_at:new Date().toISOString(),source_description:'synthetic'});
  // [068 HW4, MC04 final ruling TR-A] the RULE_DEFINITION pair has its native synthetic writer now: this incomplete request is 23514
  {const r=await nw(()=>reg('adm',A,req('RULE_DEFINITION_DOCUMENT','RULE_DEFINITION_INTENT'),key('reg-b02_rule')));o.b02_rule=r.out;
   ok(r.out==='23514:evidence_artifact_request_invalid','b02_rule: [068] native pair, incomplete request 23514');ok(Object.keys(r.changed).length===0,'b02_rule: nothing written');}
  // [105 B03-RD082-R1, C3-08 D1] the opening pair has its native synthetic writer now: this incomplete request is 23514
  {const r=await nw(()=>reg('adm',A,req('OPENING_SOURCE_DOCUMENT','OPENING_IMPORT_INTENT'),key('reg-opening')));o.opening=r.out;
   ok(r.out==='23514:evidence_artifact_request_invalid','opening: [105] native pair, incomplete request 23514');ok(Object.keys(r.changed).length===0,'opening: nothing written');}
  const cases={b02_cap:['CAPABILITY_SCHEMA','CAPABILITY_BLUEPRINT'],
    consent:['PARTY_CONSENT_EVIDENCE','PARTY'],retirement:['MASTER_RETIREMENT_EVIDENCE','MASTER_RETIREMENT']};
  for(const [n,[k,sk]] of Object.entries(cases)){const r=await nw(()=>reg('adm',A,req(k,sk),key('reg-'+n)));o[n]=r.out;
    ok(HELD_KEY(r.out,'EVIDENCE_PAIR_NOT_ADMITTED')&&(n.startsWith('b02_')?r.out.includes('re-entry MC04 19:53 Q-1')&&r.out.includes('no native producer is admitted'):r.out.includes('re-entry MC04 19:53 Q-1(c)')&&r.out.includes('RD-082')),`${n}: held with re-entry`);
    ok(Object.keys(r.changed).length===0,`${n}: nothing written`);}
  o.invalid=await refusal(()=>reg('adm',A,{scope_id:A.R},key('reg-bad')));ok(o.invalid.startsWith('23514:'),'invalid 23514');
  o.unbound=await refusal(()=>unbound(tx=>tx`SELECT * FROM api.register_evidence_artifact(${S('adm')},${A.T}::uuid,${tx.json(req('X','Y'))}::jsonb,${key('rb')})`));
  ok(o.unbound===UNBOUND,'unbound refused');
});

await test('S1-12',async(o,ok)=>{
  const [c]=await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='ops.evidence_artifact'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%retention_policy_id%'`;
  o.retention_check=c?.d;ok(c?.d==='CHECK ((retention_policy_id IS NULL))','retention_policy_id NULL-only (RETAIN)');
  const fk=await admin`SELECT count(*)::int n FROM pg_constraint WHERE conrelid='ops.evidence_artifact'::regclass AND contype='f'
    AND pg_get_constraintdef(oid) LIKE '%retention_policy_id%'`;ok(fk[0].n===0,'no T359 link in B03');
  ok((await admin`SELECT to_regclass('rec.retention_policy') IS NULL AS n`)[0].n,'no T359 table');
  o.privileges={};
  for(const t of ['ops.evidence_intent','ops.evidence_artifact','ops.artifact_provenance','ops.artifact_typed_subject'])for(const role of ['c10_app_writer','c10_definer']){
    const [p]=await admin`SELECT has_table_privilege(${role},${t},'UPDATE') u,has_table_privilege(${role},${t},'DELETE') d,has_table_privilege(${role},${t},'TRUNCATE') x`;
    o.privileges[`${t}/${role}`]=p;ok(!p.u&&!p.d&&!p.x,`${t}: no update/delete/truncate for ${role}`);}
  o.owner_delete=await refusal(()=>admin`DELETE FROM ops.evidence_intent WHERE tenant_id=${A.T}`);ok(o.owner_delete.endsWith('identity is immutable'),'owner delete refused');
});

await test('S1-13',async(o,ok)=>{
  o.k1=await admin`SELECT action_key,subject_kind,handler,handler_migration,state,first_owner_default FROM iam.grantable_action
    WHERE action_key IN ('OpenEvidenceIntent','RegisterEvidenceArtifact') ORDER BY action_key`;
  o.k5=await admin`SELECT action_key,work_class,handlers,handler_migration FROM sas.action_work_class WHERE action_key IN ('OpenEvidenceIntent','RegisterEvidenceArtifact')`;
  ok(o.k1.length===2&&o.k1[0].state==='SUPPORTED'&&o.k1[1].state==='HELD'&&o.k1.every(r=>r.handler_migration==='058'&&!r.first_owner_default),'K-1 rows');
  ok(o.k5.length===1&&o.k5[0].work_class==='MANDATORY','K-5 OpenEvidenceIntent MANDATORY only');
  // the B02 suites count only handler_migration < '058'; this pins every row 058 adds (no stray registry row); each later slice pins its own
  o.k1_from_058=(await admin`SELECT action_key||':'||state AS r FROM iam.grantable_action WHERE handler_migration='058' ORDER BY 1`).map(r=>r.r);
  o.k5_from_058=(await admin`SELECT action_key||':'||work_class AS r FROM sas.action_work_class WHERE handler_migration='058' ORDER BY 1`).map(r=>r.r);
  ok(JSON.stringify(o.k1_from_058)==='["OpenEvidenceIntent:SUPPORTED","RegisterEvidenceArtifact:HELD"]','K-1 rows from 058: exactly these two');
  ok(JSON.stringify(o.k5_from_058)==='["OpenEvidenceIntent:MANDATORY"]','K-5 rows from 058: exactly this one');
});

await test('S1-14',async(o,ok)=>{
  const [r]=await admin`SELECT count(*)::int n, count(*) FILTER (WHERE effect_refs<>'[]'::jsonb OR committed_at IS NOT NULL)::int bad
    FROM ops.command_receipt WHERE action_key IN ('OpenEvidenceIntent','RegisterEvidenceArtifact')`;
  const [z]=await admin`SELECT (SELECT count(*) FROM ops.committed_effect_slot)::int s,(SELECT count(*) FROM ops.effect_binding)::int b,
    (SELECT count(*) FROM ops.configuration_consumption_effect)::int e`;
  Object.assign(o,{receipts:r.n,claiming_effect:r.bad,...z});
  ok(r.n>=5&&r.bad===0,'no receipt claims an effect');ok(z.s===0&&z.b===0&&z.e===0,'no slot, binding or effect');
});
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_s1_postgres');
