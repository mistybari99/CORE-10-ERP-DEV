// Run after the pinned S1 cases in their private test database. All commands
// use the restricted login and the existing synthetic approval pipeline.
export async function chartExpiry({admin, A, S, as, uuid, key, approved, approveT, publish,
                                    entity, DEF_A, test, nw, empty, refusal, one, sleep, AUTH}) {
  const grant=async until=>one(await admin`INSERT INTO iam.authority_grant
    (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,valid_to,effect)
    VALUES (${uuid()},${A.T},1,now(),now(),${A.m.nogrant},'PublishChartOfAccounts',${A.R},now(),${until},'ALLOW')
    RETURNING id`).id;
  const action='PublishChartOfAccounts';
  const deadline=async()=>one(await admin`SELECT clock_timestamp()+interval '3 seconds' AS t`).t;
  const snapshot=async id=>one(await admin`SELECT r.state, to_jsonb(r)::text AS row,
    (SELECT count(*) FROM pol.review_intent_consumption c JOIN pol.review_intent_binding b
        ON c.tenant_id=b.tenant_id AND c.binding_id=b.id WHERE b.request_id=r.id)::int AS uses
    FROM pol.action_request r WHERE r.tenant_id=${A.T} AND r.id=${id}`);

  for (const stage of ['revision','adoption','plan','account','replay','window']){
    await test('G04-'+stage,async(o,ok)=>{
      const entity_id=await entity(A.T);
      const payload={entity_id,revision:stage==='revision'?1:0,
        account_definition_ref:DEF_A,effective_from:'2027-01-01'};
      const k=key('g04'), window=stage==='window', replay=stage==='replay';
      const who=window?'accountant':'nogrant';
      const end=await deadline();
      let ap;
      if (window){
        const request=await as(who,tx=>tx`SELECT * FROM api.request_action(${S(who)},${A.T},${A.R},
          ${action},${tx.json(payload)},'synthetic short review','{}'::uuid[],NULL::bigint,${end},${key('rq')})`.then(one));
        ap={request:request.request_id,review:(await approveT(request.request_id)).review_id};
      } else {
        await grant(end);
        ap=await approved(action,payload,who);
      }
      const q={...payload,review_id:ap.review};
      const call=()=>publish(who,q,k);
      const original=replay?await call():null;
      const before=await snapshot(ap.request);
      const result=await nw(async()=>{
        let pending;
        await admin.begin(async tx=>{
          if (stage==='plan' || window) await tx`LOCK TABLE fin.account_plan IN SHARE MODE`;
          else if (stage==='account') await tx`LOCK TABLE fin.account IN SHARE MODE`;
          else {
            const lock=replay?`fin.account_plan.key:${A.T}:${k}`:
              stage==='adoption'?`pol.action_request:${A.T}:${ap.request}`:`fin.account_plan:${A.T}:${entity_id}`;
            await tx`SELECT pg_advisory_xact_lock(hashtextextended(${lock},0))`;
          }
          pending=refusal(call);
          let pid;
          for (let i=0;i<240;i++){
            const [sample]=await tx`SELECT l.pid,clock_timestamp()<${end} AS live FROM pg_locks l
              WHERE NOT l.granted AND pg_backend_pid()=ANY(pg_blocking_pids(l.pid))`;
            if (sample?.live){pid=sample.pid;o.live=true;}
            else if (sample && sample.pid===pid){o.expired=true;break;}
            await sleep(25);
          }
        });
        return pending;
      });
      const after=await snapshot(ap.request);
      Object.assign(o,result,{unchanged:JSON.stringify(before)===JSON.stringify(after),state:after.state,uses:after.uses});
      ok(o.live && o.expired,'one writer blocked across the database deadline');
      ok(result.out===(window?'23514:review_window_closed':AUTH) && empty(result.changed),'exact denial and zero writes');
      ok(o.unchanged && after.uses===(replay?1:0) && after.state===(replay?'ADOPTED':'APPROVED'),
        'preserve entire request and original consumption count');
      if (result.out!==AUTH || stage==='revision') return;
      const renewed=await grant(null);
      const first=original??await call(), again=await call();
      const current=await snapshot(ap.request);
      const [row]=await admin`SELECT count(*)::int AS n FROM fin.account WHERE tenant_id=${A.T} AND entity_id=${entity_id}`;
      o.once=!first.replayed && again.replayed && first.account_plan_id===again.account_plan_id &&
        first.command_receipt_id===again.command_receipt_id && current.uses===1 && row.n===4;
      ok(o.once,'renewed grant, same approval and key produce one plan and four accounts');
      const books=()=>as(who,tx=>tx`SELECT kind,id,definition_id,revision,state,used,mine FROM
        api.ui_b04_books(${S(who)},${A.T},${A.R}) WHERE entity_id=${entity_id}`);
      const rows=await books();
      o.visible=rows.filter(r=>r.kind==='PLAN').length===1 &&
        rows.some(r=>r.kind==='PLAN' && r.id===first.account_plan_id && r.definition_id===DEF_A &&
          Number(r.revision)===0 && r.state==='PUBLISHED') &&
        rows.filter(r=>r.kind==='ACCOUNT' && r.state==='ACTIVE').length===4 &&
        rows.some(r=>r.kind==='APPROVAL' && r.id===ap.request && r.used && r.mine);
      ok(o.visible,'Q08 Books returns only the published version and its original adoption for this entity');
      await admin`UPDATE iam.authority_grant SET revoked_at=clock_timestamp() WHERE id=${renewed}`;
      o.revokedRead=await nw(books);
      ok(o.revokedRead.out===AUTH && empty(o.revokedRead.changed),'Books denied after revocation');
    });
  }
}
