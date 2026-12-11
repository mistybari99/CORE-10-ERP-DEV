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
//   T-06  NOT_RUN: ReserveHeadroom / ReleaseCommitment (the TRE_COMMITMENT effect needs the K-3 of the B03 058 effect guard and of the
//         B01/B02 receipt contract) and the held branches of the slice.
// Usage: node tests/b04-s11-postgres.mjs local <unix-socket-dir> <database>
import {storageSuite} from './lib-b04-storage.mjs';
import {uuid,one,refusal,DAY,ROUTE_MEMBERS,UNBOUND,AUTH} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';

const APPROVAL_INVALID='C1E01:enforcement_held:APPROVAL_INVALID';
await storageSuite('S11','b04_s11_postgres',{
  members:['clerk2','nob'],
  worlds:{a:[...ROUTE_MEMBERS,'clerk','clerk2','nob'],b:['other'],c:[...ROUTE_MEMBERS,'clerk','clerk2']},
  beforePin:async(H,o)=>({budget:await H.routePolicy(o.a,'PublishBudget'),credit:await H.routePolicy(o.c,'PublishCreditPolicy')}),
  notRun:[['T-06',"ReserveHeadroom and ReleaseCommitment write a TRE_COMMITMENT effect slot: the B03 058 effect guard and the B01/B02 receipt contract (a COMMITTED receipt only for ProvisionTenant or a typed adoption) must first be handed over (K-3) for a native B04 effect receipt; the other S11 commands keep their exact held reasons (T-03).",
    ["K-3 handover of ops.guard_b03_effect_insert (058) and of the b01_receipt_evidence receipt contract (052) for the TRE_COMMITMENT kind", "B07 agreement / forecast targets (MC04 combined ruling 2026-12-11 Q-4)", "C/299 evidence producer for bank instruments"]]],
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
  }});
