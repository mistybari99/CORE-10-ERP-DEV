// B04 pre-build slice S11 (migration 077, provisional): TRE budget, commitments, policies, funds (receipt key b04_s11_postgres). Real PostgreSQL,
// SYNTHETIC data only, a throwaway database. NOT admitted (b04/README.md). Tables, commands, reasons and invariants: b04/design/S11.json, generated
// from the locked Master by b04/design/gen_storage.py (D-19..D-24, D-30 writers). Checks: tests/lib-b04-storage.mjs T-01..T-05, then the writers
// (Owner CR-OWNER-SYNTHETIC-COMPLETE-20261211, D-30). Every money value is SYNTHETIC (currency XTS).
//   W-01  PublishBudget: an independently reviewed effect approval (041 request_effect_approval, two reviewers, quorum 2) of exactly the
//         server digest (tre.publish_budget_digest: tenant, entity, period, purpose, amount, currency, version) -> version 1 ACTIVE; the
//         envelope names the enforcement's policy version; RECORDED no-effect receipt, occurrence, audit, one pol.effect_enforcement row.
//   W-02  replay with the same key: same envelope, replayed, only authority decisions written; changed payload / other actor 23505.
//   W-03  revision: version 2 with its own approval; the version-1 approval cannot publish version 2 (C1E01 APPROVAL_INVALID); an
//         understated approval (50 for 500), a wrong-currency approval, a half-reviewed request (one of two reviewers) and a self-reviewed
//         approval reviewed by the publisher itself (holding ReviewAction) are C1E01 APPROVAL_INVALID; the requester cannot review its own
//         request; nothing written by any refusal.
//   W-04  PublishBudget refusals, nothing written: malformed (extra key, non-canonical '500.0', negative, lower-case currency) 23514; unbound
//         42501; no grant 42501; unknown / other-tenant entity 23503; a period of another entity 23503; currency not the entity base 23514;
//         an unknown review or a review of another action 23514 budget_review_invalid.
//   W-05  concurrency: two publications of the same budget key, each with an approval of version 1, race: exactly one commits version 1,
//         the other is C1E01 APPROVAL_INVALID (it reads version 2 under the key lock); one approval publishes exactly one revision.
//   W-06  injected rollback: a publication inside a transaction that then fails leaves nothing (envelope, receipt, enforcement, audit) and
//         the key and approval are usable afterwards.
//   W-07  PublishCreditPolicy: a party (api.register_party) at the tenant root, credit limit with its approval -> version 1 ACTIVE, review_id
//         the final APPROVE, occurrence named; replay; version 2 later in time; a start not after the current one 23514; back-dated 23514
//         effective_time_not_live; valid_to <= valid_from 23514 invalid; unknown party 23503; a review of another action 23514.
//   W-08  ReserveHeadroom (D-33): an independently reviewed effect approval of tre.reserve_headroom_digest -> RESERVED 300 of a 1000
//         budget: commitment, ISSUE event (0 -> 300), TRE_COMMITMENT slot + binding of the event, the COMMITTED native-effect receipt
//         (CR-B04-NATIVE-EFFECT/v1) naming exactly that slot, occurrence, audit, one enforcement; open commitments 300.
//   W-09  replay (also under another offset of expires_at): same commitment, receipt and slot; changed payload / other actor 23505.
//   W-10  headroom under the budget-key lock: 800 of 700 left 23514; exactly 700 reserves; a budget revision below the commitments
//         23514; revision to 1200; the superseded version takes no reservation; 200 of the new headroom; then none left.
//   W-11  ReleaseCommitment: RELEASE of the whole remaining 300 (ISSUE -> RELEASE, 300 -> 0), slot + binding + COMMITTED receipt keeping
//         the reason; replay; never released twice; unknown 23503; malformed 23514; CONSUME (actual spend) 55000 HELD before authority;
//         unbound / no grant 42501.
//   W-12  approval refusals (C1E01 APPROVAL_INVALID, nothing written): none for this digest, another digest, half-reviewed, reviewed by
//         the reserving actor.
//   W-13  ReserveHeadroom refusals, nothing written: malformed 23514 (extra key, 0, 1.0, 7 fraction digits, lower-case currency, no
//         offset, missing key); past expiry; unknown / other-tenant entity; unknown envelope; envelope of another entity; currency;
//         unresolved purpose 55000 HELD; a purpose already committed 23505; unbound / no grant 42501.
//   W-14  race of two 600 reservations on a 1000 budget: exactly one; injected rollback leaves nothing and the key is usable after.
//   W-15  the effect core outside the writers: the table owner and every other kind stay 55000 EFFECT_KIND_NOT_ADMITTED; a COMMITTED
//         native receipt claiming another occurrence's slot 23514; an untyped COMMITTED receipt 23514 b01_receipt_evidence; only
//         commitment_event_id is admitted, with its exact FK, and the 14 other targets stay NULL-only.
//   T-06  NOT_RUN: ReleaseCommitment CONSUME, EXPIRE and restoration (actual spend / posting not admitted) and the held branches.
// Usage: node tests/b04-s11-postgres.mjs local <unix-socket-dir> <database>
import {storageSuite} from './lib-b04-storage.mjs';
import {uuid,one,refusal,DAY,ROUTE_MEMBERS,UNBOUND,AUTH} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';

const APPROVAL_INVALID='C1E01:enforcement_held:APPROVAL_INVALID';
await storageSuite('S11','b04_s11_postgres',{
  members:['clerk2','nob'],
  worlds:{a:[...ROUTE_MEMBERS,'clerk','clerk2','nob'],b:['other'],c:[...ROUTE_MEMBERS,'clerk','clerk2']},
  beforePin:async(H,o)=>({budget:await H.routePolicy(o.a,'PublishBudget'),reserve:await H.routePolicy(o.a,'ReserveHeadroom'),credit:await H.routePolicy(o.c,'PublishCreditPolicy')}),
  notRun:[['T-06',"ReleaseCommitment CONSUME (actual spend), EXPIRE (no command: a live schedule) and the spend attribution correction / restoration need verified actual-spend receipts and FIN/PAY posting writers that are not admitted; the other S11 commands keep their exact held reasons (T-03).",
    ["the admitted FIN/PAY actual-spend writer and its receipt (MC04 combined ruling 2026-12-11 Q-2)", "B07 agreement / forecast targets (MC04 combined ruling 2026-12-11 Q-4)", "C/299 evidence producer for bank instruments", "Operational Activation R6 for a live expiry schedule"]]],
  extraTests:async(H,spec,{worlds,empty})=>{
    const {admin,S,key,as,unbound,nw,test}=H;
    const A=worlds.a,B=worlds.b,C=worlds.c,PA=worlds.extra.budget.policyVersionId,PC=worlds.extra.credit.policyVersionId;
    const onlyDecisions=c=>Object.keys(c).every(k=>k==='iam.scope_decision');
    const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
    if(!pre)await provisionIsolation(admin,process.argv[4]);
    const entity=async(T,cur='XTS')=>{const E=uuid();
      await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
        VALUES (${E},${T},1,now(),now(),'Synthetic legal entity',NULL,${cur},'ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '30 days')`;return E;};
    const period=(T,E,s,e)=>admin`SELECT api._publish_synthetic_fiscal_period(${T}::uuid,${E}::uuid,${s}::date,${e}::date) AS id`.then(r=>r[0].id);
    const EA=await entity(A.T),EA2=await entity(A.T),EU=await entity(A.T,'XTU'),EB=await entity(B.T);
    const PJ=await period(A.T,EA,'2026-01-01','2026-01-31'),PF=await period(A.T,EA,'2026-02-01','2026-02-28'),P2=await period(A.T,EA2,'2026-01-01','2026-01-31');
    const PU=await period(A.T,EU,'2026-01-01','2026-01-31');
    // T-03 grants every HELD command of the slice to clerk in A; a grant made twice is one grant
    const grant=async(X,k,a)=>{try{await X.grant(k,a);}catch(e){if(e?.code!=='23505')throw e;}};
    for(const k of ['clerk','clerk2'])await grant(A,k,'PublishBudget');
    await grant(B,'other','PublishBudget');
    for(const k of ['clerk','clerk2'])await grant(C,k,'PublishCreditPolicy');
    await grant(C,'clerk','RegisterParty');
    // an independently reviewed effect approval of exactly (amount, currency, digest) for an action at a world's tenant root
    const approval=async(X,action,amount,currency,digest,{requester='clerk',reviewers=['rev1','rev2']}={})=>{
      const rq=one(await as(requester,tx=>tx`SELECT * FROM api.request_effect_approval(${S(requester)},${X.T}::uuid,${X.R}::uuid,${action},${amount},${currency},${digest},${new Date(Date.now()+DAY)},NULL)`));
      for(const r of reviewers)await as(r,tx=>tx`SELECT * FROM api.cast_review(${S(r)},${X.T}::uuid,${rq.request_id}::uuid,'APPROVE','synthetic independent review')`);
      const [d]=await admin`SELECT id FROM pol.review_decision WHERE tenant_id=${X.T} AND request_id=${rq.request_id} AND decision='APPROVE' ORDER BY reviewed_at DESC LIMIT 1`;
      return {request:rq.request_id,review:d?.id};};
    const bdig=(req,v)=>admin`SELECT tre.publish_budget_digest(${A.T}::uuid,${admin.json(req)},${v}) AS d`.then(r=>r[0].d);
    const cdig=(req,v)=>admin`SELECT tre.credit_policy_digest(${C.T}::uuid,${admin.json(req)},${v}) AS d`.then(r=>r[0].d);
    const pub=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.publish_budget(${S(who)},${X.T}::uuid,${tx.json(req)},${ik})`.then(one));
    const pcp=(who,X,req,ik)=>as(who,tx=>tx`SELECT * FROM api.publish_credit_policy(${S(who)},${X.T}::uuid,${tx.json(req)},${ik})`.then(one));
    const budget=(o={})=>({entity_id:EA,period_id:PJ,purpose_key:'ops.synthetic',approved_amount:'500',currency:'XTS',...o});
    const approvedBudget=async(o={},v=1,ap={})=>{const r=budget(o);const {review}=await approval(A,'PublishBudget',ap.amount??r.approved_amount,ap.currency??r.currency,ap.digest??await bdig(r,v),ap);return {...r,review_id:review};};

    let B1,R1,K1;
    await test('W-01',async(o,ok)=>{
      R1=await approvedBudget();K1=key('budget');
      const x=await nw(async()=>{B1=await pub('clerk',A,R1,K1);return 'OK';});o.out=x.out;o.changed=x.changed;
      ok(x.out==='OK'&&B1.version==='1'&&B1.state==='ACTIVE'&&B1.policy_version_id===PA&&B1.replayed===false,'version 1 ACTIVE under the routed policy version');
      const c=x.changed;ok(c['tre.budget_envelope']===1&&c['ops.command_receipt']===1&&c['ops.occurrence']===1&&c['aud.audit_record']===1&&c['pol.effect_enforcement']===1,
        'envelope, receipt, occurrence, audit, one enforcement');
      const [b]=await admin`SELECT approved_amount::text a,currency,policy_version_ref p,state,version FROM tre.budget_envelope WHERE id=${B1.budget_envelope_id}`;o.row=b;
      ok(b.a==='500.00000000'&&b.currency==='XTS'&&b.p===PA&&b.state==='ACTIVE'&&b.version==='1','row: amount, currency, policy version, state');
      const [r]=await admin`SELECT state,effect_refs,committed_at,result_projection p FROM ops.command_receipt WHERE id=${B1.command_receipt_id}`;o.receipt=r;
      ok(r.state==='RECORDED'&&JSON.stringify(r.effect_refs)==='[]'&&r.committed_at===null&&r.p.enforcement_id===B1.enforcement_id,'RECORDED no-effect receipt naming the enforcement');
      const [e]=await admin`SELECT outcome,amount,currency,mandatory_review,policy_version_id p FROM pol.effect_enforcement WHERE id=${B1.enforcement_id}`;o.enforcement=e;
      ok(e.outcome==='PERMITTED_WITH_APPROVAL'&&e.amount==='500'&&e.currency==='XTS'&&e.mandatory_review===true&&e.p===PA,'enforcement: permitted with the approval, mandatory review');
    });
    await test('W-02',async(o,ok)=>{
      const x=await nw(async()=>{const r=await pub('clerk',A,R1,K1);o.same=r.budget_envelope_id===B1.budget_envelope_id&&r.replayed===true&&r.command_receipt_id===B1.command_receipt_id;return 'OK';});
      o.changed=x.changed;ok(x.out==='OK'&&o.same,'same envelope, replayed');ok(onlyDecisions(x.changed),'replay writes only authority decisions');
      o.changed_payload=await refusal(()=>pub('clerk',A,{...R1,approved_amount:'501'},K1));o.other_actor=await refusal(()=>pub('clerk2',A,R1,K1));
      ok(o.changed_payload==='23505:idempotency_key_reused_with_different_payload'&&o.other_actor==='23505:idempotency_key_reused_by_another_actor','23505');
    });
    await test('W-03',async(o,ok)=>{
      const old=await nw(()=>pub('clerk',A,{...R1,approved_amount:'500'},key('v1-again')));o.v1_approval_for_v2=old.out;
      ok(old.out===APPROVAL_INVALID&&empty(old.changed),'the version-1 approval cannot publish version 2');
      const under=await approvedBudget({approved_amount:'500'},2,{amount:'50',digest:await bdig(budget(),2)});
      const u=await nw(()=>pub('clerk',A,under,key('under')));o.understated=u.out;ok(u.out===APPROVAL_INVALID&&empty(u.changed),'understated approval (50 for 500)');
      const wc=await approval(A,'PublishBudget','500','XTU',await bdig(budget(),2));
      const c=await nw(()=>pub('clerk',A,{...budget(),review_id:wc.review},key('wc')));o.wrong_currency=c.out;ok(c.out===APPROVAL_INVALID&&empty(c.changed),'wrong-currency approval');
      const half=await approvedBudget({},2,{reviewers:['rev1']});
      const h=await nw(()=>pub('clerk',A,half,key('half')));o.half_reviewed=h.out;ok(h.out===APPROVAL_INVALID&&empty(h.changed),'one of two reviewers');
      // the publisher holds ReviewAction here: a request opened by clerk2 and approved by the publisher (clerk) and rev1 is complete,
      // but the publisher's own review makes it not independent of the actor (C045 / 035 effect_approval_valid)
      await grant(A,'clerk','ReviewAction');
      const self=await approvedBudget({},2,{requester:'clerk2',reviewers:['clerk','rev1']});
      const [st]=await admin`SELECT r.state FROM pol.action_request r JOIN pol.review_decision d ON (d.tenant_id,d.request_id)=(r.tenant_id,r.id) WHERE d.id=${self.review_id}`;
      const sr=await nw(()=>pub('clerk',A,self,key('self')));o.self_review={request:st?.state,out:sr.out};
      ok(st?.state==='APPROVED'&&sr.out===APPROVAL_INVALID&&empty(sr.changed),'an approval the publisher reviewed is not independent: APPROVAL_INVALID');
      o.requester_review=await refusal(()=>approvedBudget({},2,{requester:'clerk',reviewers:['clerk','rev1']}));
      ok(o.requester_review!=='OK','the requester cannot review its own request');
      const v2=await approvedBudget({approved_amount:'800'},2);
      const x=await nw(async()=>{const r=await pub('clerk',A,v2,key('v2'));o.v2={version:r.version,state:r.state};return 'OK';});
      ok(x.out==='OK'&&o.v2.version==='2'&&o.v2.state==='ACTIVE'&&x.changed['tre.budget_envelope']===1,'version 2 with its own approval');
      const [n]=await admin`SELECT count(*)::int n, max(version)::int v FROM tre.budget_envelope WHERE tenant_id=${A.T} AND entity_id=${EA} AND period_id=${PJ}`;
      o.history=n;ok(n.n===2&&n.v===2,'both versions kept (append-only)');
    });
    await test('W-04',async(o,ok)=>{
      const good=await approvedBudget({purpose_key:'ops.refusals'});
      const cases={extra:[{...good,note:'x'},'23514:publish_budget_request_invalid'],noncanonical:[{...good,approved_amount:'500.0'},'23514:publish_budget_request_invalid'],
        negative:[{...good,approved_amount:'-1'},'23514:publish_budget_request_invalid'],lower:[{...good,currency:'xts'},'23514:publish_budget_request_invalid'],
        missing:[(({review_id,...r})=>r)(good),'23514:publish_budget_request_invalid'],
        entity:[{...good,entity_id:uuid()},'23503:entity_unknown'],other_tenant_entity:[{...good,entity_id:EB},'23503:entity_unknown'],
        period_other_entity:[{...good,period_id:P2},'23503:period_unknown'],not_base:[{...good,entity_id:EU,period_id:PU},'23514:currency_not_entity_base'],
        unknown_review:[{...good,review_id:uuid()},'23514:budget_review_invalid']};
      for(const [n,[req,want]] of Object.entries(cases)){const x=await nw(()=>pub('clerk',A,req,key('r-'+n)));o[n]=x.out;ok(x.out===want&&empty(x.changed),`${n}: ${want}, nothing written`);}
      const u=await nw(()=>unbound(tx=>tx`SELECT * FROM api.publish_budget(${S('clerk')},${A.T}::uuid,${tx.json(good)},${key('u')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'unbound 42501');
      const g=await nw(()=>pub('nob',A,good,key('nob')));o.no_grant=g.out;ok(g.out===AUTH&&empty(g.changed),'no grant 42501');
      const t=await nw(()=>pub('other',B,good,key('xt')));o.cross_tenant=t.out;ok(t.out==='23503:entity_unknown'&&empty(t.changed),'another tenant sees no entity of A');
      const cp=await approval(C,'PublishCreditPolicy','500','XTS','b'.repeat(64));
      const [d]=await admin`SELECT id FROM pol.review_decision WHERE tenant_id=${A.T} AND decision='APPROVE' AND request_id IN (SELECT id FROM pol.action_request WHERE tenant_id=${A.T} AND action_key<>'PublishBudget') LIMIT 1`;
      const other=await nw(()=>pub('clerk',A,{...good,review_id:d?.id??cp.review},key('oa')));o.other_action_review=other.out;
      ok(other.out==='23514:budget_review_invalid'&&empty(other.changed),'a review of another action 23514');
      const ok2=await nw(()=>pub('clerk',A,good,key('good')));o.after_refusals=ok2.out;ok(ok2.out==='OK','the same approval still publishes after every refusal');
    });
    await test('W-05',async(o,ok)=>{
      const r1=await approvedBudget({purpose_key:'ops.race'}),r2=await approvedBudget({purpose_key:'ops.race'});
      const out=await Promise.all([refusal(()=>pub('clerk',A,r1,key('race1'))),refusal(()=>pub('clerk2',A,r2,key('race2')))]);o.out=out;
      ok(out.filter(x=>x==='OK').length===1&&out.filter(x=>x===APPROVAL_INVALID).length===1,'exactly one wins; the other is APPROVAL_INVALID');
      const [n]=await admin`SELECT count(*)::int n FROM tre.budget_envelope WHERE tenant_id=${A.T} AND purpose_key='ops.race'`;o.rows=n.n;ok(n.n===1,'one envelope');
    });
    await test('W-06',async(o,ok)=>{
      const r=await approvedBudget({purpose_key:'ops.rollback'}),ik=key('rb');const ROLL=new Error('injected');
      const x=await nw(async()=>{try{await as('clerk',async tx=>{await tx`SELECT * FROM api.publish_budget(${S('clerk')},${A.T}::uuid,${tx.json(r)},${ik})`;throw ROLL;});}
        catch(e){if(e!==ROLL)throw e;}return 'rolled back';});
      o.changed=x.changed;ok(x.out==='rolled back'&&empty(x.changed),'nothing survives the injected failure');
      const y=await nw(()=>pub('clerk',A,r,ik).then(()=> 'OK'));o.after=y.out;ok(y.out==='OK'&&y.changed['tre.budget_envelope']===1,'the key and approval are usable afterwards');
    });
    // ---------------------------------------------------------------- PublishCreditPolicy (world C)
    await test('W-07',async(o,ok)=>{
      const party=one(await as('clerk',tx=>tx`SELECT * FROM api.register_party(${S('clerk')},${C.T}::uuid,${tx.json({party_name:'Synthetic Customer',party_kind:'ORGANIZATION',roles:[{scope_id:C.R,role_key:'customer'}]})},${key('party')})`));
      const t0=new Date(Date.now()+1000).toISOString();
      const base=(x={})=>({party_id:party.party_id,scope_id:C.R,credit_limit:'1000',currency:'XTS',valid_from:t0,...x});
      const approved=async(req,v,ap={})=>{const {review}=await approval(C,'PublishCreditPolicy',req.credit_limit,req.currency,await cdig(req,v),ap);return {...req,review_id:review};};
      const r1=await approved(base(),1),k1=key('cp1');
      const x=await nw(async()=>{const r=await pcp('clerk',C,r1,k1);o.v1=r;return 'OK';});o.changed=x.changed;
      ok(x.out==='OK'&&o.v1.version==='1'&&o.v1.state==='ACTIVE','version 1 ACTIVE');
      ok(x.changed['tre.credit_policy']===1&&x.changed['pol.effect_enforcement']===1&&x.changed['ops.command_receipt']===1&&x.changed['aud.audit_record']===1,'policy, enforcement, receipt, audit');
      const [row]=await admin`SELECT credit_limit::text l,review_id,occurrence_id IS NOT NULL AS occ,valid_to FROM tre.credit_policy WHERE id=${o.v1.credit_policy_id}`;o.row=row;
      ok(row.l==='1000.00000000'&&row.review_id===r1.review_id&&row.occ&&row.valid_to===null,'row: limit, the final review, occurrence');
      const rp=await nw(async()=>{const r=await pcp('clerk',C,{...r1,valid_from:new Date(new Date(t0).getTime()+6*3600_000).toISOString().replace('Z','').replace(/\.\d+$/,m=>m)+'+06:00'},k1);
        o.replay=r.replayed===true&&r.credit_policy_id===o.v1.credit_policy_id;return 'OK';});
      ok(rp.out==='OK'&&o.replay&&onlyDecisions(rp.changed),'replay (same instant under another offset)');
      const t2=new Date(Date.now()+3600_000).toISOString();const r2=await approved(base({valid_from:t2,credit_limit:'2000'}),2);
      const y=await nw(async()=>{const r=await pcp('clerk',C,r2,key('cp2'));o.v2=r.version;return 'OK';});ok(y.out==='OK'&&o.v2==='2','version 2 later in time');
      const r3=await approved(base({valid_from:new Date(Date.now()+1800_000).toISOString()}),3);
      const z=await nw(()=>pcp('clerk',C,r3,key('cp3')));o.not_after=z.out;ok(z.out==='23514:credit_policy_not_after_current'&&empty(z.changed),'a start not after the current one');
      const back=await nw(()=>pcp('clerk',C,{...r3,valid_from:new Date(Date.now()-3600_000).toISOString()},key('cpb')));o.back_dated=back.out;
      ok(back.out==='23514:effective_time_not_live'&&empty(back.changed),'back-dated 23514');
      const inv=await nw(()=>pcp('clerk',C,{...r3,valid_to:r3.valid_from},key('cpi')));o.valid_to=inv.out;ok(inv.out==='23514:publish_credit_policy_request_invalid'&&empty(inv.changed),'valid_to <= valid_from');
      const unk=await nw(()=>pcp('clerk',C,{...r3,valid_from:new Date(Date.now()+7200_000).toISOString(),party_id:uuid()},key('cpu')));o.party=unk.out;
      ok(unk.out==='23503:party_unknown'&&empty(unk.changed),'unknown party 23503');
      const [d]=await admin`SELECT id FROM pol.review_decision WHERE tenant_id=${C.T} AND decision='APPROVE' AND request_id IN (SELECT id FROM pol.action_request WHERE tenant_id=${C.T} AND action_key<>'PublishCreditPolicy') LIMIT 1`;
      if(d){const oa=await nw(()=>pcp('clerk',C,{...r3,valid_from:new Date(Date.now()+7200_000).toISOString(),review_id:d.id},key('cpo')));o.other_action=oa.out;
        ok(oa.out==='23514:credit_policy_review_invalid'&&empty(oa.changed),'a review of another action 23514');}
      else ok(false,'a review of another action exists in world C (route pipeline)');
      o.policy=PC;
    });
    // ---------------------------------------------------------------- ReserveHeadroom / ReleaseCommitment: TRE_COMMITMENT (world A, D-33)
    for(const k of ['clerk','clerk2']){await grant(A,k,'ReserveHeadroom');await grant(A,k,'ReleaseCommitment');}
    const NATIVE='CR-B04-NATIVE-EFFECT/v1';
    const rdig=req=>admin`SELECT tre.reserve_headroom_digest(${A.T}::uuid,${admin.json(req)}) AS d`.then(r=>r[0].d);
    const rsv=(who,req,ik)=>as(who,tx=>tx`SELECT * FROM api.reserve_headroom(${S(who)},${A.T}::uuid,${tx.json(req)},${ik})`.then(one));
    const rel=(who,req,ik)=>as(who,tx=>tx`SELECT * FROM api.release_commitment(${S(who)},${A.T}::uuid,${tx.json(req)},${ik})`.then(one));
    const openOf=E=>admin`SELECT tre.open_commitments(${A.T}::uuid,b.entity_id,b.period_id,b.purpose_key)::text o FROM tre.budget_envelope b WHERE b.id=${E}`.then(r=>r[0].o);
    // purposes: the budget envelopes of entity EA that no commitment names yet (one commitment per entity and purpose)
    const unused=async(n=1)=>{const r=(await admin`SELECT b.id FROM tre.budget_envelope b WHERE b.tenant_id=${A.T} AND b.entity_id=${EA}
        AND NOT EXISTS (SELECT FROM tre.spend_commitment c WHERE c.tenant_id=b.tenant_id AND c.purpose_ref=b.id) ORDER BY b.created_at,b.id LIMIT ${n}`).map(x=>x.id);
      if(r.length<n)throw new Error('out of synthetic purposes');return r;};
    const future=(h=24)=>new Date(Date.now()+h*3600_000).toISOString();
    const reserveReq=async(E,o={})=>({entity_id:EA,budget_envelope_id:E,amount:'300',currency:'XTS',purpose_ref:(await unused())[0],expires_at:future(),...o});
    const approve=async(req,ap={})=>{await approval(A,'ReserveHeadroom',ap.amount??req.amount,ap.currency??req.currency,ap.digest??await rdig(req),ap);return req;};
    // the budget the reservations draw on: 1000 for (EA, February, ops.reserve)
    const pubOk=async(o,v=1)=>pub('clerk',A,await approvedBudget(o,v),key('b'));
    const E1=(await pubOk({period_id:PF,purpose_key:'ops.reserve',approved_amount:'1000'})).budget_envelope_id;

    let C1,Q1,K1r;
    await test('W-08',async(o,ok)=>{
      Q1=await approve(await reserveReq(E1));K1r=key('rsv');
      const x=await nw(async()=>{C1=await rsv('clerk',Q1,K1r);return 'OK';});o.out=x.out;o.changed=x.changed;
      ok(x.out==='OK'&&C1.state==='RESERVED'&&Number(C1.remaining)===300&&C1.budget_envelope_id===E1&&C1.replayed===false,'RESERVED 300 on the budget');
      const c=x.changed;ok(c['tre.spend_commitment']===1&&c['tre.commitment_event']===1&&c['ops.committed_effect_slot']===1&&c['ops.effect_binding']===1
        &&c['ops.command_receipt']===1&&c['ops.occurrence']===1&&c['aud.audit_record']===1&&c['pol.effect_enforcement']===1,'commitment, ISSUE event, slot, binding, receipt, occurrence, audit, enforcement');
      const [r]=await admin`SELECT state,contract_version cv,effect_refs,committed_at IS NOT NULL AS at,request_ref,occurrence_id occ FROM ops.command_receipt WHERE id=${C1.command_receipt_id}`;o.receipt=r;
      ok(r.state==='COMMITTED'&&r.cv===NATIVE&&r.at&&r.request_ref===null&&JSON.stringify(r.effect_refs)===JSON.stringify([{id:C1.effect_slot_id,kind:'ops.committed_effect_slot'}]),
        'COMMITTED native-effect receipt naming exactly its slot');
      const [s]=await admin`SELECT s.effect_kind k,s.writer_domain d,s.occurrence_id occ,s.ordinal,e.event_kind ev,e.event_ordinal n,e.before_remaining::text b,e.after_remaining::text a,
          e.previous_event_id prev,b.commitment_event_id=e.id AS bound,s.effect_ref=e.id AS ref,s.commit_hash=b.target_digest AS dg,s.source_line_key=e.source_line_key AS line
        FROM ops.committed_effect_slot s JOIN ops.effect_binding b ON (b.tenant_id,b.slot_id)=(s.tenant_id,s.id) AND b.id=s.typed_binding_id
        JOIN tre.commitment_event e ON (e.tenant_id,e.id)=(b.tenant_id,b.commitment_event_id) WHERE s.id=${C1.effect_slot_id}`;o.slot=s;
      ok(s&&s.k==='TRE_COMMITMENT'&&s.d==='TRE'&&s.occ===r.occ&&s.ordinal==='1'&&s.ev==='ISSUE'&&s.n==='1'&&s.b==='0.00000000'&&s.a==='300.00000000'&&s.prev===null&&s.bound&&s.ref&&s.dg&&s.line,
        'slot -> binding -> ISSUE event of the receipt occurrence (0 -> 300)');
      const [h]=await admin`SELECT amount::text a,state,purpose_ref_kind k,version FROM tre.spend_commitment WHERE id=${C1.commitment_id}`;o.commitment=h;
      ok(h.a==='300.00000000'&&h.state==='RESERVED'&&h.k==='tre.budget_envelope'&&h.version==='1','commitment header');
      o.open=await openOf(E1);ok(Number(o.open)===300,'open commitments of the budget key: 300');
    });
    await test('W-09',async(o,ok)=>{
      const x=await nw(async()=>{const r=await rsv('clerk',Q1,K1r);o.same=r.commitment_id===C1.commitment_id&&r.replayed===true&&r.command_receipt_id===C1.command_receipt_id&&r.effect_slot_id===C1.effect_slot_id;return 'OK';});
      ok(x.out==='OK'&&o.same,'same commitment, receipt and slot, replayed');ok(onlyDecisions(x.changed),'replay writes only authority decisions');
      o.changed_payload=await refusal(()=>rsv('clerk',{...Q1,amount:'301'},K1r));o.other_actor=await refusal(()=>rsv('clerk2',Q1,K1r));
      ok(o.changed_payload==='23505:idempotency_key_reused_with_different_payload'&&o.other_actor==='23505:idempotency_key_reused_by_another_actor','23505');
      const offs=await nw(async()=>{const r=await rsv('clerk',{...Q1,expires_at:new Date(new Date(Q1.expires_at).getTime()+6*3600_000).toISOString().replace('Z','+06:00')},K1r);o.offset=r.replayed;return 'OK';});
      ok(offs.out==='OK'&&o.offset===true,'the same instant under another offset is the same request');
    });
    let E2;
    await test('W-10',async(o,ok)=>{
      const over=await approve(await reserveReq(E1,{amount:'800'}));
      const a=await nw(()=>rsv('clerk',over,key('over')));o.over_headroom=a.out;ok(a.out==='23514:headroom_insufficient'&&empty(a.changed),'800 > 700 headroom: 23514, nothing written');
      const full=await approve(await reserveReq(E1,{amount:'700'}));
      const b=await nw(async()=>{const r=await rsv('clerk',full,key('full'));o.full=r.state;return 'OK';});ok(b.out==='OK'&&o.full==='RESERVED','exactly the 700 headroom reserves');
      o.open=await openOf(E1);ok(Number(o.open)===1000,'open commitments 1000 = the budget');
      const low=await approvedBudget({period_id:PF,purpose_key:'ops.reserve',approved_amount:'900'},2);
      const c=await nw(()=>pub('clerk',A,low,key('low')));o.revision_below=c.out;ok(c.out==='23514:budget_below_open_commitments'&&empty(c.changed),'a revision below the commitments is refused');
      const up=await approvedBudget({period_id:PF,purpose_key:'ops.reserve',approved_amount:'1200'},2);
      const d=await nw(async()=>{const r=await pub('clerk',A,up,key('up'));E2=r.budget_envelope_id;o.revision=r.version;return 'OK';});ok(d.out==='OK'&&o.revision==='2','revision to 1200 (version 2)');
      const stale=await approve(await reserveReq(E1,{amount:'100'}));
      const e=await nw(()=>rsv('clerk',stale,key('stale')));o.old_version=e.out;ok(e.out==='23514:budget_not_current'&&empty(e.changed),'the superseded version takes no reservation');
      const more=await approve(await reserveReq(E2,{amount:'200'}));
      const f=await nw(async()=>{const r=await rsv('clerk',more,key('more'));o.on_v2=r.remaining;return 'OK';});ok(f.out==='OK'&&Number(o.on_v2)===200,'200 of the new headroom (1200 - 1000)');
      const g=await nw(async()=>rsv('clerk',await approve(await reserveReq(E2,{amount:'1'})),key('none')));o.exhausted=g.out;ok(g.out==='23514:headroom_insufficient','headroom exhausted');
    });
    await test('W-11',async(o,ok)=>{
      const R={commitment_id:C1.commitment_id,reason:'synthetic: the purchase was cancelled'},k=key('rel');let out;
      const x=await nw(async()=>{out=await rel('clerk',R,k);return 'OK';});o.out=x.out;o.changed=x.changed;o.result=out;
      ok(x.out==='OK'&&out.state==='RELEASED'&&Number(out.released_amount)===300&&out.commitment_id===C1.commitment_id,'RELEASED the remaining 300');
      const c=x.changed;ok(c['tre.commitment_event']===1&&c['ops.committed_effect_slot']===1&&c['ops.effect_binding']===1&&c['ops.command_receipt']===1
        &&c['ops.occurrence']===1&&c['aud.audit_record']===1&&!c['tre.spend_commitment']&&!c['pol.effect_enforcement'],'RELEASE event, slot, binding, receipt, occurrence, audit; no new commitment');
      const [e]=await admin`SELECT e.event_kind k,e.event_ordinal n,e.before_remaining::text b,e.after_remaining::text a,p.event_kind pk,r.state rs,r.contract_version cv,r.result_projection->>'reason' why,
          r.effect_refs=jsonb_build_array(jsonb_build_object('kind','ops.committed_effect_slot','id',s.id::text)) AS refs
        FROM ops.committed_effect_slot s JOIN ops.effect_binding b ON b.id=s.typed_binding_id JOIN tre.commitment_event e ON e.id=b.commitment_event_id
        JOIN tre.commitment_event p ON p.id=e.previous_event_id JOIN ops.command_receipt r ON r.id=${out.command_receipt_id} WHERE s.id=${out.effect_slot_id}`;o.event=e;
      ok(e&&e.k==='RELEASE'&&e.n==='2'&&e.b==='300.00000000'&&e.a==='0.00000000'&&e.pk==='ISSUE'&&e.rs==='COMMITTED'&&e.cv===NATIVE&&e.why===R.reason&&e.refs,
        'RELEASE 300 -> 0 after the ISSUE; COMMITTED receipt names its slot and keeps the reason');
      o.open=await openOf(E2);ok(Number(o.open)===900,'open commitments of the key: 1200 - 300 released ... 900');
      const y=await nw(async()=>{const r=await rel('clerk',R,k);o.replay=r.replayed===true&&r.command_receipt_id===out.command_receipt_id;return 'OK';});
      ok(y.out==='OK'&&o.replay&&onlyDecisions(y.changed),'replay');
      const again=await nw(()=>rel('clerk',R,key('again')));o.again=again.out;ok(again.out==='23514:commitment_not_reserved'&&empty(again.changed),'a released commitment is never released again');
      const cases={unknown:[{...R,commitment_id:uuid()},'23503:commitment_unknown'],empty_reason:[{...R,reason:''},'23514:release_commitment_request_invalid'],
        extra:[{...R,x:1},'23514:release_commitment_request_invalid'],
        alloc_without_receipt:[{...R,actual_spend_allocations:[{cost_basis_id:uuid(),allocated_base_amount:'1'}]},'23514:release_commitment_request_invalid'],
        consume:[{...R,actual_spend_receipt_id:uuid(),actual_spend_allocations:[{cost_basis_id:uuid(),allocated_base_amount:'1'}]},
          '55000:HELD: ACTUAL_SPEND_NOT_ADMITTED: ReleaseCommitment CONSUME needs a verified actual spend receipt and fin.project_cost_line_basis, whose FIN/PAY actual-spend writers are not admitted (MC04 combined ruling 2026-12-11 Q-2: public posting HELD); re-entry the admitted actual-spend writer and its receipt; RELEASE without actual spend is built']};
      for(const [n,[req,want]] of Object.entries(cases)){const z=await nw(()=>rel('clerk',req,key('rc-'+n)));o[n]=z.out;ok(z.out===want&&empty(z.changed),`${n}: ${want.slice(0,60)}, nothing written`);}
      const u=await nw(()=>unbound(tx=>tx`SELECT * FROM api.release_commitment(${S('clerk')},${A.T}::uuid,${tx.json(R)},${key('u')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'unbound 42501');
      const g=await nw(()=>rel('nob',R,key('nob')));o.no_grant=g.out;ok(g.out===AUTH&&empty(g.changed),'no grant 42501');
    });
    await test('W-12',async(o,ok)=>{
      const unapproved=await reserveReq(E2,{amount:'1'});
      const a=await nw(()=>rsv('clerk',unapproved,key('na')));o.no_approval=a.out;ok(a.out===APPROVAL_INVALID&&empty(a.changed),'no approval of this digest: APPROVAL_INVALID');
      const other=await reserveReq(E2,{amount:'1'});await approval(A,'ReserveHeadroom','1','XTS',await rdig({...other,amount:'2'}));
      const b=await nw(()=>rsv('clerk',other,key('od')));o.other_digest=b.out;ok(b.out===APPROVAL_INVALID&&empty(b.changed),'an approval of another request digest');
      const half=await approve(await reserveReq(E2,{amount:'1'}),{reviewers:['rev1']});
      const c=await nw(()=>rsv('clerk',half,key('half')));o.half_reviewed=c.out;ok(c.out===APPROVAL_INVALID&&empty(c.changed),'one of two reviewers');
      const self=await approve(await reserveReq(E2,{amount:'1'}),{requester:'clerk2',reviewers:['clerk','rev1']});
      const d=await nw(()=>rsv('clerk',self,key('self')));o.self_review=d.out;ok(d.out===APPROVAL_INVALID&&empty(d.changed),'the reserving actor reviewed it: not independent');
    });
    await test('W-13',async(o,ok)=>{
      const good=await reserveReq(E2,{amount:'1'});
      const cases={extra:[{...good,note:'x'},'23514:reserve_headroom_request_invalid'],zero:[{...good,amount:'0'},'23514:reserve_headroom_request_invalid'],
        noncanonical:[{...good,amount:'1.0'},'23514:reserve_headroom_request_invalid'],seven:[{...good,amount:'0.0000001'},'23514:reserve_headroom_request_invalid'],
        lower:[{...good,currency:'xts'},'23514:reserve_headroom_request_invalid'],no_offset:[{...good,expires_at:'2027-01-01T00:00:00'},'23514:reserve_headroom_request_invalid'],
        missing:[(({purpose_ref,...r})=>r)(good),'23514:reserve_headroom_request_invalid'],
        past:[{...good,expires_at:new Date(Date.now()-60_000).toISOString()},'23514:commitment_expiry_not_future'],
        entity:[{...good,entity_id:uuid()},'23503:entity_unknown'],other_tenant_entity:[{...good,entity_id:EB},'23503:entity_unknown'],
        envelope:[{...good,budget_envelope_id:uuid()},'23503:budget_envelope_unknown'],other_entity:[{...good,entity_id:EA2},'23514:budget_envelope_other_entity'],
        currency:[{...good,currency:'XTU'},'23514:currency_not_budget'],
        purpose_unresolved:[{...good,purpose_ref:uuid()},'55000:HELD: PURPOSE_REF_UNRESOLVED: purpose_ref is no budget envelope or purchase request of this entity; customer order, work order, project and service job purposes belong to B05/B06/B07 and are not built; re-entry the owning package with its native writer'],
        purpose_taken:[{...good,purpose_ref:Q1.purpose_ref},'23505:commitment_exists_for_purpose']};
      for(const [n,[req,want]] of Object.entries(cases)){const x=await nw(()=>rsv('clerk',req,key('r-'+n)));o[n]=x.out;ok(x.out===want&&empty(x.changed),`${n}: ${want.slice(0,60)}, nothing written`);}
      const u=await nw(()=>unbound(tx=>tx`SELECT * FROM api.reserve_headroom(${S('clerk')},${A.T}::uuid,${tx.json(good)},${key('u')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'unbound 42501');
      const g=await nw(()=>rsv('nob',good,key('nob')));o.no_grant=g.out;ok(g.out===AUTH&&empty(g.changed),'no grant 42501');
    });
    await test('W-14',async(o,ok)=>{
      // race: two reservations of 600 on a fresh 1000 budget: the budget-key lock lets exactly one through
      const E3=(await pubOk({period_id:PF,purpose_key:'ops.reserve.race',approved_amount:'1000'})).budget_envelope_id;
      const [p1,p2]=await unused(2);
      const r1=await approve(await reserveReq(E3,{amount:'600',purpose_ref:p1})),r2=await approve(await reserveReq(E3,{amount:'600',purpose_ref:p2}));
      const out=await Promise.all([refusal(()=>rsv('clerk',r1,key('race1'))),refusal(()=>rsv('clerk2',r2,key('race2')))]);o.race=out;
      ok(out.filter(x=>x==='OK').length===1&&out.filter(x=>x==='23514:headroom_insufficient').length===1,'exactly one wins; the other finds no headroom');
      o.open=await openOf(E3);ok(Number(o.open)===600,'600 committed');
      // injected rollback: nothing of the effect survives; the key and approval are usable afterwards
      const q=await approve(await reserveReq(E3,{amount:'100'})),ik=key('rb');const ROLL=new Error('injected');
      const x=await nw(async()=>{try{await as('clerk',async tx=>{await tx`SELECT * FROM api.reserve_headroom(${S('clerk')},${A.T}::uuid,${tx.json(q)},${ik})`;throw ROLL;});}
        catch(e){if(e!==ROLL)throw e;}return 'rolled back';});
      o.rolled=x.changed;ok(x.out==='rolled back'&&empty(x.changed),'nothing survives the injected failure (commitment, event, slot, binding, receipt)');
      const y=await nw(()=>rsv('clerk',q,key('rb')).then(()=>'OK'));o.after=y.out;ok(y.out==='OK'&&y.changed['ops.committed_effect_slot']===1,'usable afterwards');
    });
    await test('W-15',async(o,ok)=>{
      // the effect core outside the writers: every other kind and every other writer stays HELD (058); the receipt contract is exact
      const at=new Date(),occ=uuid();
      const [who]=await admin`SELECT actor_id a,scope_id s FROM ops.command_receipt WHERE id=${C1.command_receipt_id}`;
      const slot=(kind,dom)=>tx=>tx`INSERT INTO ops.committed_effect_slot (id,tenant_id,occurrence_id,source_line_key,effect_kind,ordinal,writer_domain,effect_ref,commit_hash,typed_binding_id)
        VALUES (${uuid()},${A.T},${occ},'probe',${kind},1,${dom},${uuid()},${'a'.repeat(64)},${uuid()})`;
      const occur=tx=>tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
        VALUES (${occ},${A.T},1,${at},${at},'b04.s11.probe',${occ},${'b'.repeat(64)},${who.a},${at},${at},'RECORDED')`;
      const HELD_EFFECT=s=>s.startsWith('55000:HELD: EFFECT_KIND_NOT_ADMITTED');
      const a=await nw(()=>admin.begin(async tx=>{await occur(tx);await slot('TRE_COMMITMENT','TRE')(tx);}));o.owner_tre=a.out;
      ok(HELD_EFFECT(a.out)&&empty(a.changed),'the table owner cannot write a TRE_COMMITMENT slot');
      const b=await nw(()=>admin.begin(async tx=>{await occur(tx);await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await slot('INV_MOVEMENT','INV')(tx);}));
      o.definer_other_kind=b.out;ok(HELD_EFFECT(b.out)&&empty(b.changed),'c10_definer: any other kind stays HELD');
      const c=await nw(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
        await tx`INSERT INTO ops.configuration_consumption_effect (id,tenant_id,consumption_receipt_id,effect_slot_id,link_kind,effect_digest)
          VALUES (${uuid()},${A.T},${uuid()},${C1.effect_slot_id},'RESULTING_EFFECT',${'c'.repeat(64)})`;}));
      o.definer_consumption=c.out;ok(c.out.startsWith('42501:')||HELD_EFFECT(c.out),'c10_definer: configuration consumption effect stays closed');
      // a COMMITTED native-effect receipt naming a slot of ANOTHER occurrence is refused by the receipt contract trigger
      const d=await nw(()=>admin.begin(async tx=>{await occur(tx);
        await tx`INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
          contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions,committed_at)
          VALUES (${uuid()},${A.T},1,${at},${at},${occ},'ReserveHeadroom',${key('forged')},${'d'.repeat(64)},'COMMITTED',${who.a},${who.s},${NATIVE},${uuid()},${'e'.repeat(64)},'{}',
            ${admin.json([{kind:'ops.committed_effect_slot',id:C1.effect_slot_id}])},'{}',${at})`;}));
      o.forged_receipt=d.out;ok(d.out==='23514:a native effect receipt names exactly the committed effect slots of its occurrence'&&empty(d.changed),'a receipt cannot claim another occurrence\'s effect');
      const e=await nw(()=>admin.begin(async tx=>{await occur(tx);
        await tx`INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
          contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions,committed_at)
          VALUES (${uuid()},${A.T},1,${at},${at},${occ},'ReserveHeadroom',${key('noref')},${'d'.repeat(64)},'COMMITTED',${who.a},${who.s},${'0.4-semantic-audit-candidate'},${uuid()},${'e'.repeat(64)},'{}',
            ${admin.json([{kind:'ops.committed_effect_slot',id:C1.effect_slot_id}])},'{}',${at})`;}));
      o.untyped_committed=e.out;ok(e.out.startsWith('23514:')&&e.out.includes('b01_receipt_evidence')&&empty(e.changed),'a COMMITTED receipt outside the typed branches is refused');
      const defs=await admin`SELECT conname FROM pg_constraint WHERE conrelid='ops.effect_binding'::regclass AND conname LIKE 'effect_binding_unadmitted_%' ORDER BY 1`;
      const [fk]=await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conname='effect_binding_commitment_event_id_fkey'`;
      o.unadmitted=defs.length;o.fk=fk?.d;
      ok(defs.length===14&&!defs.some(r=>r.conname==='effect_binding_unadmitted_commitment_event_id')&&fk?.d==='FOREIGN KEY (tenant_id, commitment_event_id) REFERENCES tre.commitment_event(tenant_id, id) ON DELETE RESTRICT',
        'only commitment_event_id is admitted, with its exact same-tenant FK; the 14 other targets stay NULL-only');
    });
    // MC04-D33: inject one bad fact in the normal restricted writer transaction.
    // All original checks stay enabled. Only this disposable suite installs these
    // invoker triggers. The late pair is appended AFTER 077 validated the receipt.
    const envelope=(await pubOk({period_id:PF,purpose_key:'ops.d33',approved_amount:'1000'})).budget_envelope_id;
    const req=await approve(await reserveReq(envelope,{amount:'12.340001'})),ik=key('d33');
    const leaf=uuid();
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from)
      VALUES (${leaf},${A.T},'ENTITY',${EA},now()-interval '1 day')`;
    const tables=['ops.occurrence','tre.commitment_event','ops.committed_effect_slot','ops.effect_binding','ops.command_receipt'];
    await admin.begin(async tx=>{
      await tx`CREATE FUNCTION tre.d33_fault() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
        DECLARE fault text := current_setting('test.d33',true);
                ev tre.commitment_event; s ops.committed_effect_slot; b ops.effect_binding;
        BEGIN
          IF fault IS NULL OR fault='' OR pg_trigger_depth()>1 THEN RETURN NEW; END IF;
          IF TG_TABLE_NAME='occurrence' THEN
            IF fault='origin' AND NEW.origin_namespace='tre.spend_commitment' THEN NEW.origin_id:=gen_random_uuid()::text; END IF;
          ELSIF TG_TABLE_NAME='command_receipt' THEN
            IF NEW.contract_version<>'CR-B04-NATIVE-EFFECT/v1' THEN RETURN NEW; END IF;
            IF TG_WHEN='AFTER' THEN
              IF fault='late' THEN
                SELECT * INTO STRICT s FROM ops.committed_effect_slot WHERE id=(NEW.effect_refs->0->>'id')::uuid;
                SELECT * INTO STRICT ev FROM tre.commitment_event WHERE id=s.effect_ref;
                SELECT * INTO STRICT b FROM ops.effect_binding WHERE id=s.typed_binding_id;
                ev.id:=gen_random_uuid(); ev.event_ordinal:=2; ev.source_line_key:='late';
                s.id:=gen_random_uuid(); s.source_line_key:='late'; s.ordinal:=2; s.effect_ref:=ev.id;
                b.id:=gen_random_uuid(); b.slot_id:=s.id; b.commitment_event_id:=ev.id; s.typed_binding_id:=b.id;
                INSERT INTO tre.commitment_event SELECT ev.*;
                INSERT INTO ops.committed_effect_slot SELECT s.*;
                INSERT INTO ops.effect_binding SELECT b.*;
              ELSIF fault='duplicate' THEN
                NEW.id:=gen_random_uuid(); NEW.idempotency_key:=NEW.id::text;
                INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,
                  payload_hash,state,actor_id,scope_id,contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions,committed_at)
                VALUES (NEW.id,NEW.tenant_id,1,NEW.created_at,NEW.updated_at,NEW.occurrence_id,NEW.action_key,NEW.idempotency_key,
                  NEW.payload_hash,NEW.state,NEW.actor_id,NEW.scope_id,NEW.contract_version,gen_random_uuid(),NEW.result_hash,
                  NEW.result_projection,NEW.effect_refs,NEW.aggregate_versions,NEW.committed_at);
              END IF;
            ELSIF fault='orphan' THEN RETURN NULL;
            ELSIF fault='scope' THEN NEW.scope_id:=current_setting('test.leaf')::uuid;
            ELSIF fault='foreign' THEN NEW.effect_refs:=jsonb_set(NEW.effect_refs,'{0,id}',to_jsonb(current_setting('test.other_slot')));
            ELSIF fault='missing' THEN NEW.effect_refs:='[]';
            ELSIF fault='repeated' THEN NEW.effect_refs:=NEW.effect_refs||NEW.effect_refs;
            ELSIF fault='extra' THEN NEW.effect_refs:=NEW.effect_refs||jsonb_build_object('kind','ops.committed_effect_slot','id',gen_random_uuid());
            ELSIF fault='extra_key' THEN NEW.effect_refs:=jsonb_set(NEW.effect_refs,'{0,x}','1');
            ELSIF fault='kind' THEN NEW.effect_refs:=jsonb_set(NEW.effect_refs,'{0,kind}','"tre.commitment_event"');
            ELSIF fault='wrong_action' THEN NEW.action_key:='ReleaseCommitment';
            ELSIF fault IN ('commitment_event_id','commitment_id','enforcement_id','budget_envelope_id') THEN
              NEW.result_projection:=jsonb_set(NEW.result_projection,ARRAY[fault],to_jsonb(gen_random_uuid()));
              NEW.result_hash:=api._payload_hash(NEW.result_projection);
            ELSIF fault='result_hash' THEN NEW.result_hash:=repeat('a',64);
            END IF;
          ELSIF TG_TABLE_NAME='committed_effect_slot' THEN
            IF fault='both_hashes' THEN NEW.commit_hash:=repeat('a',64);
            ELSIF fault='ref' THEN NEW.effect_ref:=gen_random_uuid();
            ELSIF fault='typed' THEN NEW.typed_binding_id:=gen_random_uuid();
            ELSIF fault='domain' THEN NEW.writer_domain:='FIN';
            ELSIF fault='tenant' THEN NEW.tenant_id:=current_setting('test.other_tenant')::uuid;
            ELSIF fault='ordinal' THEN NEW.ordinal:=2;
            ELSIF fault='line' THEN NEW.source_line_key:='other';
            ELSIF fault='other_kind' THEN NEW.effect_kind:='FIN_JOURNAL';
            END IF;
          ELSIF TG_TABLE_NAME='effect_binding' THEN
            IF fault IN ('both_hashes','binding_hash') THEN NEW.target_digest:=repeat('a',64); END IF;
          ELSIF TG_TABLE_NAME='commitment_event' THEN
            IF fault='amount' THEN NEW.amount:=NEW.amount+1;
            ELSIF fault='currency' THEN NEW.currency:='XTU';
            ELSIF fault='event_occurrence' THEN
              SELECT occurrence_id INTO NEW.occurrence_id FROM ops.committed_effect_slot WHERE id=current_setting('test.other_slot')::uuid;
            ELSIF fault='consume' THEN NEW.event_kind:='CONSUME';
            END IF;
          END IF;
          RETURN NEW;
        END $$`;
      await tx`REVOKE ALL ON FUNCTION tre.d33_fault() FROM PUBLIC`;
      for(const table of tables)await tx.unsafe(`CREATE TRIGGER d33_inject BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION tre.d33_fault()`);
      await tx`CREATE TRIGGER zz_d33_late AFTER INSERT ON ops.command_receipt FOR EACH ROW EXECUTE FUNCTION tre.d33_fault()`;
    });
    const inject=(fault,commit=false)=>nw(()=>as('clerk',async tx=>{
      await tx`SELECT set_config('test.d33',${fault},true),set_config('test.leaf',${leaf},true),
        set_config('test.other_slot',${C1.effect_slot_id},true),set_config('test.other_tenant',${B.T},true)`;
      await tx`SELECT * FROM api.reserve_headroom(${S('clerk')},${A.T}::uuid,${tx.json(req)},${ik})`;
      if(!commit){
        await tx`SET CONSTRAINTS ALL IMMEDIATE`;
        throw new Error('unexpectedly accepted'); // keep the same approval for the next red probe
      }
    }));
    const refused=async(o,ok,fault,want)=>{
      const {out,changed}=await inject(fault);
      o[fault]={out,changed};
      ok(out.startsWith(want)&&empty(changed),fault+' rejected with '+want+' and no writes');
    };
    const invalid='23514:native_tre_effect_mismatch',refs='23514:native_effect_refs_mismatch';
    const immediate='23514:a native effect receipt names exactly the committed effect slots of its occurrence';
    try{
      await test('MC04-D33-02',async(o,ok)=>{
        for(const f of ['foreign','extra','repeated','extra_key','kind'])await refused(o,ok,f,immediate);
        await refused(o,ok,'missing','23514:');
        await refused(o,ok,'orphan',refs);
        await refused(o,ok,'late',refs);
        await refused(o,ok,'duplicate','23505:duplicate key value violates unique constraint "native_effect_receipt_once"');
        await refused(o,ok,'scope',invalid);
        await refused(o,ok,'tenant','42501:');
      });
      await test('MC04-D33-03',async(o,ok)=>{
        for(const f of ['wrong_action','ref','line','ordinal','event_occurrence','binding_hash','both_hashes','amount','currency','consume',
          'origin','commitment_event_id','commitment_id','enforcement_id','budget_envelope_id','result_hash'])
          await refused(o,ok,f,invalid);
        await refused(o,ok,'typed','23503:');
        await refused(o,ok,'domain','55000:HELD: EFFECT_KIND_NOT_ADMITTED');
      });
      await test('MC04-D33-04',async(o,ok)=>{
        await refused(o,ok,'other_kind','55000:HELD: EFFECT_KIND_NOT_ADMITTED');
        o.acl=await admin`SELECT p.prosecdef,pg_get_userbyid(p.proowner) owner,
            has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
            has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
            has_function_privilege('public',p.oid,'EXECUTE') pub,
            (SELECT count(*)::int FROM pg_trigger t WHERE t.tgfoid=p.oid AND t.tgdeferrable AND t.tginitdeferred) n
          FROM pg_proc p WHERE p.oid=to_regprocedure('api._check_native_tre_effect()')`;
        ok(o.acl.length===1&&o.acl.every(x=>x.prosecdef&&x.owner==='c10_definer'&&!x.app&&!x.reader&&!x.pub&&x.n===3),
          'three deferred triggers, definer only');
      });
      await test('MC04-D33-05',async(o,ok)=>{
        // Real COMMIT failure, then two restricted sessions retry the same key and approval.
        o.rollback=await inject('late',true);
        ok(o.rollback.out===refs&&empty(o.rollback.changed),'late pair fails at COMMIT, nothing survives');
        const race=await Promise.all([rsv('clerk',req,ik),rsv('clerk',req,ik)]);
        o.replay=race.map(x=>x.replayed);
        ok(o.replay.filter(Boolean).length===1&&race[0].effect_slot_id===race[1].effect_slot_id&&
          race[0].command_receipt_id===race[1].command_receipt_id,'one commitment and a replay');
        const release={commitment_id:race[0].commitment_id,reason:'synthetic d33'};
        const r=await rel('clerk',release,key('d33release'));
        for(const [label,statement] of [
          ['update',()=>admin`UPDATE ops.command_receipt SET version=version+1 WHERE id=${r.command_receipt_id}`],
          ['delete',()=>admin`DELETE FROM ops.command_receipt WHERE id=${r.command_receipt_id}`]]){
          const x=await nw(statement);o[label]=x.out;
          ok(x.out==='23514:command_receipt identity is immutable'&&empty(x.changed),label+' native receipt refused');
        }
      });
    }finally{
      await admin.begin(async tx=>{
        for(const table of tables)await tx.unsafe(`DROP TRIGGER d33_inject ON ${table}`);
        await tx`DROP TRIGGER zz_d33_late ON ops.command_receipt`;
        await tx`DROP FUNCTION tre.d33_fault()`;
      });
    }
    await test('MC04-D33-01',async(o,ok)=>{
      o.original=await admin`SELECT e.event_kind,e.event_ordinal,s.ordinal FROM tre.commitment_event e
        JOIN ops.committed_effect_slot s ON s.effect_ref=e.id WHERE e.commitment_id=${C1.commitment_id} ORDER BY e.event_ordinal`;
      ok(o.original.length===2&&o.original.every(x=>x.event_ordinal===x.ordinal),'W-08 and W-11 event ordinals match the slots');
      const rows=await admin`SELECT e.event_kind, e.amount::text amount, e.event_ordinal=s.ordinal AS ordinal,
          r.state='COMMITTED' AND r.request_ref IS NULL AND r.effect_refs=jsonb_build_array(jsonb_build_object('kind','ops.committed_effect_slot','id',s.id)) AS refs,
          s.effect_ref=e.id AND s.typed_binding_id=b.id AND b.target_digest=s.commit_hash AND
            s.commit_hash=api._payload_hash(jsonb_build_object('kind','TRE_COMMITMENT','event',e.event_kind,'commitment_id',e.commitment_id,
              'event_id',e.id,'ordinal',e.event_ordinal,'budget_envelope_id',e.budget_envelope_id,
              'amount',CASE WHEN e.event_kind='ISSUE' THEN '12.340001' ELSE '12.34000100' END,'currency','XTS',
              'before_remaining',CASE WHEN e.event_kind='ISSUE' THEN '0' ELSE '12.34000100' END,
              'after_remaining',CASE WHEN e.event_kind='ISSUE' THEN '12.340001' ELSE '0' END)) AS digest
        FROM tre.commitment_event e JOIN ops.effect_binding b ON b.commitment_event_id=e.id
        JOIN ops.committed_effect_slot s ON s.id=b.slot_id AND s.occurrence_id=e.occurrence_id
        JOIN ops.command_receipt r ON r.occurrence_id=e.occurrence_id AND r.contract_version=${NATIVE}
        WHERE e.budget_envelope_id=${envelope} ORDER BY e.event_ordinal`;
      o.rows=rows;
      ok(rows.map(x=>x.event_kind).join(',')==='ISSUE,RELEASE'&&rows.every(x=>x.amount==='12.34000100'&&x.refs&&x.ordinal&&x.digest),
        'fractional ISSUE and RELEASE with exact 077 digest, event ordinal and refs');
    });
    // FIN-M1B-TRE-01 (Lead, Plan C rulings 2026-12-14 B): the ordinary inactive-marker historical replay / read proof, a mandatory synthetic
    // regression (not hosted DEMO work). TRE rows reach their synthetic fiscal period (S1, bound to the live marker) only through it. A
    // reservation and its release are committed while the marker is live; then under marker death (the provisioner role changes shape,
    // the F-10 precedent), the historical replay of both keys, a new reservation, a new release and a new budget all fail closed with nothing
    // written and the definer sees no synthetic period; in a copied database (the marker attested for another database oid, rolled back)
    // there is no live marker and no synthetic period is visible; once live again the same keys replay their original receipt, slot and
    // commitment and write only authority decisions.
    await test('FIN-M1B-TRE-01',async(o,ok)=>{
      const HELD_TRE=a=>`55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: ${a} acts only inside a live synthetic isolation context (FIN-M1B-TRE-01)`;
      const ET=(await pubOk({period_id:PF,purpose_key:'ops.tre01',approved_amount:'100'})).budget_envelope_id;
      const QA=await approve(await reserveReq(ET,{amount:'40'})),KA=key('tre01a');const CA=await rsv('clerk',QA,KA);
      const QB=await approve(await reserveReq(ET,{amount:'25'})),KB=key('tre01b');const CB=await rsv('clerk',QB,KB);
      const RA={commitment_id:CA.commitment_id,reason:'synthetic tre01 release'},KR=key('tre01r');const XA=await rel('clerk',RA,KR);
      ok(CA.state==='RESERVED'&&CB.state==='RESERVED'&&XA.state==='RELEASED','live: two reservations and one release committed');
      const QN=await approve(await reserveReq(ET,{amount:'5'}));const BN=await approvedBudget({period_id:PF,purpose_key:'ops.tre01n',approved_amount:'10'});
      const RB={commitment_id:CB.commitment_id,reason:'synthetic tre01 second release'};
      const seen=()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
        return (await tx`SELECT (SELECT count(*)::int FROM fin.fiscal_period) p,(SELECT count(*)::int FROM tre.budget_envelope) b,
          (SELECT count(*)::int FROM tre.spend_commitment) c,(SELECT count(*)::int FROM tre.commitment_event) e`)[0];});
      o.live=await seen();ok(o.live.p>0,'live: the definer sees the synthetic periods');
      const probe=async(tag)=>{
        const r={};
        for(const [n,f] of [['replay_reserve',()=>rsv('clerk',QA,KA)],['replay_release',()=>rel('clerk',RA,KR)],['new_reserve',()=>rsv('clerk',QN,key(tag+'n'))],
          ['new_release',()=>rel('clerk',RB,key(tag+'r'))],['new_budget',()=>pub('clerk',A,BN,key(tag+'b'))]]){
          const x=await nw(async()=>{const v=await f();return 'OK:'+JSON.stringify({replayed:v.replayed??null,receipt:v.command_receipt_id??null});});r[n]=x.out;
          ok(!x.out.startsWith('OK')&&empty(x.changed),`${tag}: ${n} fails closed, nothing written (${x.out.slice(0,90)})`);
          const want=n.endsWith('reserve')?HELD_TRE('ReserveHeadroom'):n.endsWith('release')?HELD_TRE('ReleaseCommitment'):null;
          if(want)ok(x.out===want,`${tag}: ${n} is the 55000 marker refusal after validation and authority, before the replay`);}
        return r;};
      await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
      try{
        o.dead=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m===null;ok(o.dead,'marker dead');
        o.dead_out=await probe('dead');
        o.dead_seen=await seen();ok(o.dead_seen.p===0,'dead marker: no synthetic period visible to the definer');
      }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
      // a copied / restored database: the marker row attested for another database oid (simulated in one transaction, rolled back)
      const ROLL=new Error('rollback');
      try{await admin.begin(async tx=>{
        await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE foundation.synthetic_isolation_marker SET database_oid=0`;
        await tx`SET LOCAL session_replication_role=origin`;
        o.copied_live=(await tx`SELECT foundation.live_synthetic_marker() m`)[0].m;
        await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
        o.copied_seen=(await tx`SELECT (SELECT count(*)::int FROM fin.fiscal_period) p`)[0];
        throw ROLL;});}catch(e){if(e!==ROLL)throw e;}
      ok(o.copied_live===null&&o.copied_seen.p===0,'copied database: no live marker and no synthetic period visible');
      o.after=(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m!==null;ok(o.after,'the marker is live again');
      o.again=await seen();ok(o.again.p===o.live.p&&o.again.b===o.live.b&&o.again.c===o.live.c&&o.again.e===o.live.e,'live again: the same rows are visible, nothing was added');
      const a=await nw(async()=>{const r=await rsv('clerk',QA,KA);o.replay_reserve=r.replayed===true&&r.command_receipt_id===CA.command_receipt_id&&r.effect_slot_id===CA.effect_slot_id&&r.commitment_id===CA.commitment_id;return 'OK';});
      ok(a.out==='OK'&&o.replay_reserve&&onlyDecisions(a.changed),'live again: the historical reservation replays its original receipt, slot and commitment');
      const b=await nw(async()=>{const r=await rel('clerk',RA,KR);o.replay_release=r.replayed===true&&r.command_receipt_id===XA.command_receipt_id;return 'OK';});
      ok(b.out==='OK'&&o.replay_release&&onlyDecisions(b.changed),'live again: the historical release replays its original receipt');
      const c=await nw(async()=>{const r=await rel('clerk',RB,key('tre01-live'));o.release_after=r.state;return 'OK';});
      ok(c.out==='OK'&&o.release_after==='RELEASED','live again: the open reservation is released normally');
    });
  }});
