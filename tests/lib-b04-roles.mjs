// SetAccountRole (migration 122, C-312) as the engine suites use it. Giving a role its first account needs nobody else; a change of what is
// already there is reviewed by other people through the 052 route: the request without review_id at the tenant's scope, two APPROVE votes
// (rev1, rev2 of ROUTE_MEMBERS), then the same request with review_id by the person who asked. SYNTHETIC data only. The world needs one
// routePolicy (tests/lib-b04.mjs), which gives it its reviewers.
import {one,DAY} from './lib-b04.mjs';

export function accountRoles(H){
  const {admin,w,S,key,as}=H;
  // once per world: SetAccountRole is a NONMONETARY action of the tenant, and these people may ask for a change
  const open=async(X,people)=>{await as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${X.T}::uuid,${X.R}::uuid,'SetAccountRole'::text,'NONMONETARY'::text)`);
    for(const k of people)await X.grant(k,'SetAccountRole');};
  const set=(who,X,q,ik=key('ar'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.set_account_role(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
  const ask=(who,X,q,action='SetAccountRole')=>as(who,tx=>tx`SELECT * FROM api.request_action(${S(who)},${X.T}::uuid,${X.R}::uuid,${action}::text,${tx.json(q)}::jsonb,'synthetic change of an account role'::text,
    '{}'::uuid[],NULL::bigint,${new Date(Date.now()+DAY)}::timestamptz,${key('ar-ask')}::text)`.then(one));
  const vote=async(who,X,id,decision='APPROVE')=>{const [i]=await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.policy_version_id route FROM pol.action_request r
      JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${id}`;
    return as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${X.T}::uuid,${id}::uuid,${decision},'synthetic review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('ar-rv')})`.then(one));};
  // the same request with the review of two other people
  const approved=async(who,X,q)=>{const r=await ask(who,X,q);await vote('rev1',X,r.request_id);return {...q,review_id:(await vote('rev2',X,r.request_id)).review_id};};
  const change=async(who,X,q,ik)=>set(who,X,await approved(who,X,q),ik);
  return {open,set,ask,vote,approved,change};
}
