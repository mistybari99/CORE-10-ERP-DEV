// B03 S4 online wait replay (MC06-INTAKE-0013-20261215, Lead integration of the MC06-S4-0013 correction, migration 104): receipt key
// b03_s4w_postgres. A port of b03/handoff/MC06-S4-0013/wait.mjs of the frozen delivery (MC06-WRITE-0013-20261215, commit 8aae9a8, tree
// 4019cf32) into the B03 harness with every original assertion kept; its console lines are recorded as observations. C/81
// CaptureOccurrence and C/83 ResolveDuplicate (063) answer a replay from the stored receipt; a call that waited on the actual key or form
// lock while the actor's authority lapsed must be refused 42501 at the live clock, never handed the stored result, and its own scope
// decision rolls back with it. The original ran each mode in its own database; here each mode runs in its own synthetic tenant (world)
// of one throwaway database: every change a mode makes (membership, grant, scope, overlapping membership) is tenant-scoped, the census is
// database-wide, and nothing resets between cases.
//   S4W-<MODE>-ALLOWED   tenant root scope. C/84 public publication HELD before authority; C/81 two revisions 1 microsecond apart from the
//        same labelled origin: two distinct CAPTURED receipts with empty effects, replay, old/new interchanges refused; C/83 SAME_OCCURRENCE
//        resolved once with both occurrence IDs, DISTINCT without evidence HELD; three calls (C/81 by key, C/83 by key, C/81 by origin under
//        another key) observed blocked by this transaction's advisory locks, then permitted: the original results and audit sequence;
//        changed payloads under the two keys 23505; business rows (receipts, occurrences, cases, audit) unchanged.
//   S4W-<MODE>-REFUSED   the authority lapses at a cutoff while the same three calls are observed blocked before and after it: every
//        waited call and every fresh call is refused 42501 authority held, no receipt replayed, no committed row delta, business rows
//        unchanged. MODE: MEMBERSHIP the writer's tenant-root membership expires; DENY a DENY grant takes effect; SCOPE the form's scope
//        expires; OVERLAP a second current tenant-root membership makes the actor ambiguous.
//   S4W-ENTITY-<MODE>-ALLOWED / -REFUSED   the same with the forms at an ENTITY leaf scope (a current legal entity of the tenant, chain
//        ENTITY -> TENANT) and both ALLOW grants at that leaf only, none at the root (R-08 OFF: SCOPED_ALLOW_FACT, every receipt and
//        decision at the leaf); DENY is a DENY grant at the leaf and SCOPE expires the leaf, the tenant root staying current.
// Usage: node tests/b03-s4w-postgres.mjs local <unix-socket-dir> <database>
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {harness,uuid,one,fmt,refusal,AUTH} from './lib-b03.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';

const MODES=['membership','deny','scope','overlap'];
const H=await harness('s4w',['writer']);
const {admin,as,S,key,test,finish}=H;
const ACTIONS=['CaptureOccurrence','ResolveDuplicate'];

// An ENTITY leaf of a current legal entity (the B04 S1 entityScope pattern) and an exact grant at a given scope (world.grant's columns).
const entityLeaf=async A=>{
  const E=uuid(),id=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${A.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '30 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${id},${A.T},'ENTITY',${E},now()-interval '1 day')`;
  return id;
};
const grantAt=async(A,scope,action,{effect='ALLOW',from=new Date(Date.now()-60_000)}={})=>{
  const id=uuid();
  await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${id},${A.T},1,now(),now(),${A.m.writer},${action},${scope},NULL,NULL,${from},NULL,NULL,${effect})`;
  return id;
};

async function runMode(mode,A,leaf){
  const label=(leaf?'S4W-ENTITY-':'S4W-')+mode.toUpperCase();
  const SC=leaf??A.R;   // the forms' scope: the tenant root, or the ENTITY leaf
  const st={};          // what the refused phase takes over from the permitted phase
  await test(label+'-ALLOWED',async o=>{
    assert.ok(MODES.includes(mode));
    if(leaf){
      for(const action of ACTIONS) await grantAt(A,leaf,action);
      o.chain=(await admin`SELECT scope_kind,scope_id FROM iam.scope_chain(${A.T},${leaf}) ORDER BY depth`)
        .map(r=>r.scope_kind+':'+(r.scope_id===leaf?'leaf':r.scope_id===A.R?'root':'other'));
      assert.deepEqual(o.chain,['ENTITY:leaf','TENANT:root']);
      assert.equal(one(await admin`SELECT count(*)::int n FROM iam.authority_grant WHERE tenant_id=${A.T} AND scope_id=${A.R}`).n,0);
    } else for (const action of ACTIONS) await A.grant('writer',action);
    const call=fn=>(req,k)=>as('writer',tx=>tx.unsafe('SELECT * FROM api.'+fn+'($1,$2::uuid,$3::jsonb,$4)',[S('writer'),A.T,req,k]).then(one));
    const pub=call('publish_form_version'),capture=call('capture_occurrence'),resolve=call('resolve_duplicate');
    const fid=uuid(),field=(k,kind,ext={})=>({key:k,kind,label_key:'b03.form.'+k,required:true,sensitive:false,...ext});
    const schema=()=>({schema_version:'synthetic-form-v1',fields:[field('lot','KEY'),field('qty','DECIMAL',{precision:3})],
         print_template_version_id:uuid(),allowed_action_keys:['CaptureOccurrence'],identity_keys:['lot']});
    const request=(s,t)=>({form_id:fid,schema_version:'synthetic-form-v1',field_schema:s,scope_id:SC,effective_from:t});
    const f1=schema(), f2=schema();
    const denied=await refusal(()=>pub(request(f1,new Date().toISOString()),key('pf')));
    assert.match(denied,/^55000:HELD: FORM_PRINT_MAPPING_HELD/);
    o.c84_public_publication=denied;
    const [{t1,before,boundary}]=await admin`SELECT
     to_char((clock_timestamp()-interval '2 second') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS t1,
     to_char((statement_timestamp()-interval '1 second 1 microsecond') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS before,
     to_char((statement_timestamp()-interval '1 second') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS boundary`;
    const synth=async(s,t)=>one(await admin`SELECT * FROM api._publish_synthetic_form_version(${A.T},${admin.json(request(s,t))})`);
    const a=await synth(f1,t1), b=await synth(f2,boundary);
    const cap=async(f,s,t)=>({form_version_id:f.form_version_id,origin_id:'paper-review',occurred_at:t,
       actual_facts:{form_schema_version_id:f.form_version_id,form_hash:one(await admin`SELECT api._payload_hash(${admin.json(s)}) h`).h,
         values:[{key:'lot',kind:'KEY',value:'LOT1'},{key:'qty',kind:'DECIMAL',value:'12.5'}]},evidence_ids:[]});
    const q1=await cap(a,f1,before),q2=await cap(b,f2,boundary),k1=key('paper');
    const p=await capture(q1,k1), p2=await capture(q2,key('paper2'));
    assert.equal(p.state,'CAPTURED');assert.equal(p2.state,'CAPTURED');
    assert.notEqual(p.occurrence_id,p2.occurrence_id);
    assert.equal((await capture(q1,k1)).receipt_id,p.receipt_id);
    assert.equal(await refusal(()=>capture({...q1,occurred_at:boundary},key('stale'))),'23514:form_superseded');
    assert.equal(await refusal(()=>capture({...q2,occurred_at:before},key('early'))),'23514:form_not_in_force');
    assert.equal(await refusal(()=>capture({...q2,actual_facts:q1.actual_facts},key('hash'))),'23514:capture_form_mismatch');
    const stored=await admin`SELECT id, result_projection->>'form_version_id' AS form, state, effect_refs, committed_at
       FROM ops.command_receipt WHERE id IN (${p.receipt_id},${p2.receipt_id})`;
    assert.equal(stored.length,2);
    for(const [r,f] of [[p,a],[p2,b]]){
      const row=stored.find(z=>z.id===r.receipt_id);
      assert.equal(row.form,f.form_version_id);assert.equal(row.state,'CAPTURED');assert.deepEqual(row.effect_refs,[]);assert.equal(row.committed_at,null);
    }
    o.c81={before,boundary,receipts:'two distinct CAPTURED receipts, empty effects; replay matched; old/new interchanges refused'};
    const conflict=await capture({...q1,origin_id:'online-review'},key('online'));
    assert.equal(conflict.state,'CONFLICT');
    const dedup={dedup_case_id:conflict.dedup_case_id,decision:'SAME_OCCURRENCE',reason:'synthetic double entry',evidence_ids:[]};
    assert.match(await refusal(()=>resolve({...dedup,decision:'DISTINCT_OCCURRENCE'},key('distinct'))),/^55000:HELD: DEDUP_DECISION_NOT_PROVEN/);
    const k2=key('dedup'), decision=await resolve(dedup,k2);
    assert.deepEqual([...decision.occurrence_ids].sort(),[p.occurrence_id,conflict.occurrence_id].sort());
    assert.equal(decision.state,'RESOLVED');assert.equal((await resolve(dedup,k2)).receipt_id,decision.receipt_id);
    o.c83='same-revision duplicate resolved once with both occurrence IDs; DISTINCT without evidence refused';
    if(leaf){
      // ENTITY leaf: every receipt and every committed scope decision of this tenant is at the leaf, proved by the exact leaf grant
      o.receipt_scopes=(await admin`SELECT DISTINCT scope_id FROM ops.command_receipt WHERE tenant_id=${A.T}`).map(r=>r.scope_id===leaf?'leaf':r.scope_id);
      assert.deepEqual(o.receipt_scopes,['leaf']);
      o.decision_facts=(await admin`SELECT DISTINCT scope_id,reason_code FROM iam.scope_decision WHERE tenant_id=${A.T} AND allowed`)
        .map(r=>(r.scope_id===leaf?'leaf':r.scope_id)+':'+r.reason_code);
      assert.deepEqual(o.decision_facts,['leaf:SCOPED_ALLOW_FACT']);
    }

    // Compare the committed business rows, including same-count updates. Scope decisions
    // on permitted calls are expected. A refusal must roll back its decision as well.
    const business = () => admin`SELECT
      (SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM ops.command_receipt r) AS receipts,
      (SELECT jsonb_agg(to_jsonb(o) ORDER BY id) FROM ops.occurrence o) AS occurrences,
      (SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM ops.dedup_case d) AS cases,
      (SELECT jsonb_agg(to_jsonb(a) ORDER BY seq) FROM aud.audit_record a) AS audit,
      (SELECT count(*)::int FROM ops.command_receipt WHERE tenant_id=${A.T}
         AND action_key IN ('CaptureOccurrence','ResolveDuplicate')) AS commands`.then(one);
    const initial = await business();
    assert.equal(initial.commands,4);
    const k3 = key('same-origin');
    const locks = ['ops.capture.key:'+A.T+':'+k1,
                   'ops.dedup_case.key:'+A.T+':'+k2,
                   'ops.capture:'+A.T+':'+a.form_version_id];
    const attempts = () => Promise.all([capture(q1,k1),resolve(dedup,k2),capture(q1,k3)].map(x=>x.catch(fmt)));
    const expected = [p,decision,p].map(row=>({...row,replayed:true}));

    // Observe each session actually blocked by this transaction. Never infer a
    // wait from wall-clock delay alone. The three keys are independent.
    async function delayed(cutoff) {
      let pending;
      await admin.begin(async tx=>{
        for(const lock of locks) await tx`SELECT pg_advisory_xact_lock(hashtextextended(${lock}::text,0))`;
        const observed = () => tx`SELECT count(DISTINCT pid)::int n FROM pg_locks
          WHERE NOT granted AND locktype='advisory' AND pg_backend_pid()=ANY(pg_blocking_pids(pid))`.then(one);
        pending=attempts();
        for(let i=0;i<250;i++) {
          if((await observed()).n===3) {
            if(cutoff) {
              assert.ok(one(await tx`SELECT clock_timestamp()<${cutoff} AS early`).early);
              await tx`SELECT pg_sleep_until(${cutoff}::timestamptz + interval '50 milliseconds')`;
              assert.ok(one(await tx`SELECT clock_timestamp()>${cutoff} AS late`).late);
              assert.equal((await observed()).n,3);
            }
            return;
          }
          await sleep(15);
        }
        assert.fail('three independent waits were not observed');
      });
      return pending;
    }
    assert.deepEqual(await delayed(),expected);
    assert.match(await refusal(()=>capture({...q1,origin_id:'different'},k1)),/^23505:idempotency_key_reused_with_different_payload/);
    assert.match(await refusal(()=>resolve({...dedup,reason:'different'},k2)),/^23505:idempotency_key_reused_with_different_payload/);
    assert.deepEqual(await business(),initial);
    o.permitted='after observed waits: C81 key, C83 key, C81 alternate-key origin; exact results and audit IDs retained; changed key/payload pairs refused';
    Object.assign(st,{business,initial,delayed,attempts,expected,ready:true});
  });

  await test(label+'-REFUSED',async o=>{
    assert.ok(st.ready,'the permitted phase did not complete');
    const {business,initial,delayed,attempts,expected}=st;
    const [{cutoff}]=await admin`SELECT clock_timestamp()+interval '4 seconds' AS cutoff`;
    if(mode==='membership') {
      await admin`UPDATE iam.membership SET valid_to=${cutoff} WHERE id=${A.m.writer}`;
    } else if(mode==='deny') {
      for(const action of ACTIONS)
        if(leaf) await grantAt(A,leaf,action,{effect:'DENY',from:cutoff});
        else await A.grant('writer',action,{effect:'DENY',from:cutoff});
    } else if(mode==='overlap') {
      await admin`INSERT INTO iam.membership (id,tenant_id,version,created_at,updated_at,principal_id,scope_id,state,valid_from)
        SELECT gen_random_uuid(),tenant_id,1,created_at,updated_at,principal_id,scope_id,state,${cutoff}
          FROM iam.membership WHERE id=${A.m.writer}`;
    } else {
      await admin`UPDATE iam.scope_registry SET valid_to=${cutoff} WHERE id=${SC}`;
    }
    const baseline = await H.census();
    const waited = await delayed(cutoff);
    const fresh = await attempts();
    const changed = H.delta(baseline,await H.census());
    const report = rows=>rows.map((r,i)=>typeof r==='string'?r:
      r.replayed && r.receipt_id===expected[i].receipt_id?'original receipt':'unexpected result');
    o.blocked_before_and_after_cutoff={waited:report(waited),fresh:report(fresh),changed};
    assert.deepEqual(await business(),initial);
    o.business='unchanged, 4 command receipts';
    assert.deepEqual(fresh,[AUTH,AUTH,AUTH]);
    assert.deepEqual(waited,[AUTH,AUTH,AUTH]);
    assert.deepEqual(changed,{});
    o.result='no receipt replay and no committed row delta';
  });
}

try{
  const worlds=await H.setup(Object.fromEntries([...MODES.map(m=>['R'+m,['writer']]),...MODES.map(m=>['E'+m,['writer']])]));
  await provisionIsolation(admin,process.argv[4]);
  for(const mode of MODES) await runMode(mode,worlds['R'+mode],null);
  for(const mode of MODES){const A=worlds['E'+mode];await runMode(mode,A,await entityLeaf(A));}
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+fmt(e)]};}
await finish('b03_s4w_postgres');
