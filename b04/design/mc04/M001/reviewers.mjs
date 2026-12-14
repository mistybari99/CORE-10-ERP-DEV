// Real two-person POL route. Only the private FIN predicate runs as the database owner.
import {harness, ROUTE_MEMBERS, one, uuid} from '../../../../tests/lib-b04.mjs';

const H = await harness('m001', ['clerk','short']);
const {admin, as, S, P, test, nw} = H;
const action = 'PublishBudget';
const {A} = await H.setup({A:[...ROUTE_MEMBERS,'clerk','short']},
  {beforePin:({A})=>H.routePolicy(A,action)});
await A.grant('clerk', action);
await H.normalMode();
await A.grant('owner','RegisterRoleKey');
await A.grant('owner','AssignRoleKey');
const role='fixture.reviewer';
await as('owner',tx=>tx`SELECT * FROM api.register_role_key(
  ${S('owner')},${A.T},${role},'REVIEWER',${H.key('reviewer')})`);
const assign = (who,version=0)=>as('owner',tx=>tx`SELECT * FROM api.assign_role_key(
  ${S('owner')},${A.T},${A.R},${role},${P[who]},${version===1?'REVOKE':'ASSIGN'},
  ${version},NULL,${version===1?'synthetic revocation':null},${H.key('role')})`);
await assign('rev1');
await assign('short');
const open = async (end=new Date(Date.now()+3600000)) => one(await as('clerk', tx=>tx`
  SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T},${A.R},${action},
    '12.5','XTS',${uuid().replaceAll('-','').repeat(2)},${end},NULL)`)).request_id;
const vote = (id,who)=>as(who,tx=>tx`SELECT * FROM api.cast_review(
    ${S(who)},${A.T},${id},'APPROVE','synthetic individual review')`);
const check = (id, actor=P.clerk)=>admin`SELECT fin._manual_reviewers(${A.T},${id},${A.R},${actor})`;
const held = '42501:manual_reviewer_held';
const inspect = (id,o,ok)=>async (key, actor, expected)=>{
    const r = o[key] = await nw(()=>check(id,actor));
    ok(r.out===expected && Object.keys(r.changed).length===0,key);
};
await test('M001-quorum',async(o,ok)=>{
  const id = await open();
  const probe = inspect(id,o,ok);
  await vote(id,'rev1');
  await probe('partial',P.clerk,held);
  await vote(id,'rev2');
  await probe('missingRole',P.clerk,held);
  await assign('rev2');
  await probe('retroactiveRole',P.clerk,held);
});
await test('M001-current',async(o,ok)=>{
  const id=await open();
  await vote(id,'rev1');
  await vote(id,'rev2');
  const probe = inspect(id,o,ok);
  await probe('independent',P.clerk,'OK');
  await probe('differentRequester',P.owner,held);
  await probe('nullActor',null,held);
  await probe('self',P.rev1,held);
  await assign('rev2',1);
  await probe('revokedRole',P.clerk,held);
  await assign('rev2',2);
  await probe('replacementRole',P.clerk,held);
  const fresh=await open();
  await vote(fresh,'rev1');
  await vote(fresh,'rev2');
  await check(fresh);
  await admin`UPDATE iam.authority_grant SET revoked_at=now()
    WHERE tenant_id=${A.T} AND membership_id=${A.m.rev2} AND action_key='ReviewAction'`;
  const revoked = o.revoked = await nw(()=>check(fresh));
  ok(revoked.out===held && !Object.keys(revoked.changed).length,'revoked grant');
});
await test('M001-review-window',async(o,ok)=>{
  const [{until}] = await admin`SELECT clock_timestamp()+interval '3 seconds' AS until`;
  await A.grant('short','ReviewAction');
  const id = await open(until);
  await vote(id,'rev1');
  await vote(id,'short');
  await check(id);
  const r = await nw(async()=>{
    let run;
    await admin.begin(async tx=>{
      await tx`SELECT id FROM pol.action_request WHERE tenant_id=${A.T} AND id=${id} FOR UPDATE`;
      run = check(id).then(()=>'OK',e=>e.code+':'+e.message);
      let waiter;
      for(let i=0;i<200;i++){
        const [row] = await tx`SELECT pid,clock_timestamp()<${until} AS live FROM pg_locks
          WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))`;
        if (row?.live) { waiter=row.pid; o.live=true; }
        else if (row && row.pid===waiter) { o.expired=true; break; }
        await new Promise(resolve=>setTimeout(resolve,25));
      }
    });
    return run;
  });
  Object.assign(o,r);
  ok(o.live && o.expired && r.out===held && !Object.keys(r.changed).length,
    'intent must still be live after the locked request becomes available');
});
await H.finish('reviewers');
