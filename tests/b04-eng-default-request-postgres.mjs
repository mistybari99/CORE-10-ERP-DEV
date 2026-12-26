// B04 engine, the default approval route for four changes without an amount, and a refusal without a reason (migration 164 PROVISIONAL; Center K-165, K-176 (2), K-179 (1)
// and K-164 (8), ruled 2026-12-25), receipt key b04_en_postgres. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the
// whole chain (tests/postgres.py B04 loop, key en).
//   EN-01  structure: the four functions keep their owner, their pinned search_path and who may call them.
//   EN-02  a refusal for a missing right is the same for a member without the right, a member with it elsewhere, an outsider and an unknown place:
//          42501 with one text and no detail; api.resolve_scope still tells a caller why.
//   EN-03  a workspace without any setting: a change of an account role goes to one independent reviewer; the queue and the replay name the route;
//          the requester does not review; one approval is enough and is used once.
//   EN-04  what it does not serve: another action without an amount, a place below the root, a payload that is not such a request, and an action
//          that is not registered. A new bank account is served as soon as its command is registered.
//   EN-05  a setting takes over: an approval given on the default route is no longer used, a new request goes to the setting's two reviewers, and
//          when the setting has ended nothing goes back to the default.
//   EN-06  an approval on the default route stands for 24 hours; under a setting the request's own time counts, as before.
//   EN-07  the storage refuses a default stage for a request the default does not serve.
//   EN-08  two first requests at once share one route row.
//   EN-09  an option of a business (C-321) in a workspace without any setting: a looser value with one independent reviewer, a stricter one without.
// Usage: node tests/b04-eng-default-request-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,AUTH,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';

const H=await harness('b04en',['acct','acct2','nob','other','revoker']);
const database=process.argv[4];
const {admin,P,S,key,as,nw,unbound,test,setup,finish,K}=H;
const one=r=>r[0],empty=c=>Object.keys(c).length===0,ROLE='SetAccountRole',BANK='RegisterBankAccount',ROUTE='23514:review_route_unavailable';
const now=(ms=0)=>new Date(Date.now()+ms).toISOString();
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const grantAt=(X,who,scope,action=ROLE)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
const askIn=(tx,who,X,q,{action=ROLE,scope=X.R,ik=key('ask'),days=3}={})=>tx`SELECT * FROM api.request_action(${S(who)},${X.T}::uuid,${scope}::uuid,${action}::text,${tx.json(q)}::jsonb,'synthetic change'::text,
  '{}'::uuid[],NULL::bigint,${new Date(Math.ceil(Date.now()/DAY)*DAY+days*DAY)}::timestamptz,${ik}::text)`.then(one);
const voteIn=async(tx,who,X,id,decision='APPROVE')=>{const i=one(await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, coalesce(s.default_route_id,s.policy_version_id) route
    FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${id}`);
  return tx`SELECT * FROM api.review_action(${S(who)},${X.T}::uuid,${id}::uuid,${decision},'synthetic review','{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one);};
const ask=(who,X,q,o)=>as(who,tx=>askIn(tx,who,X,q,o)),vote=(who,X,id,d)=>as(who,tx=>voteIn(tx,who,X,id,d));
const set=(who,X,q,ik=key('set'))=>as(who,tx=>tx`SELECT * FROM api.set_account_role(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one));
const stage=id=>admin`SELECT * FROM pol.approval_stage_assignment WHERE request_id=${id}`.then(one);
const serves=(X,action,payload={family_key:'NONMONETARY_REQUEST'},scope=X.R)=>admin`SELECT pol.default_route_serves(${X.T}::uuid,${scope}::uuid,${action},${admin.json(payload)}::jsonb) v`.then(r=>r[0].v);
const whole=async f=>{try{await f();return 'OK';}catch(e){return [e.code,e.message,e.detail??'-',e.hint??'-'].join('|');}};

let EB;const early={};
const worlds=await setup({a:[...ROUTE_MEMBERS,'acct','acct2','nob'],b:[...ROUTE_MEMBERS,'acct','revoker'],c:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>{
  // world b: approved on the default route first, then the workspace adopts its first setting (for another action) through the real pipeline
  const X=o.b;EB=await entity(X);await X.grant('acct',ROLE);await X.grant('rev1','ReviewAction',{from:new Date(X.vf.getTime()+1000)});
  early.q={entity_id:EB.E,role_key:'STOCK_WASTE',account_id:uuid(),expected_revision:1,effective_from:now(3600_000)};
  early.r=await unbound(tx=>askIn(tx,'acct',X,early.q));early.d=await unbound(tx=>voteIn(tx,'rev1',X,early.r.request_id));early.stage=await stage(early.r.request_id);
  await H.routePolicy(X,'ApproveOpening');}});
const A=worlds.a,B=worlds.b,C=worlds.c,EA=await entity(A),EC=await entity(C);
for(const k of ['acct','acct2']){await A.grant(k,ROLE);await grantAt(A,k,EA.L);}
await grantAt(B,'acct',EB.L);await C.grant('other',ROLE);await grantAt(C,'other',EC.L);
for(const k of ['rev1','rev2'])await A.grant(k,'ReviewAction');
await provisionIsolation(admin,database);
let n=5000;const account=(X=A,E=EA.E)=>admin`SELECT api._publish_synthetic_account(${X.T}::uuid,${E}::uuid,${String(++n)},'EXPENSE',NULL::text) AS id`.then(r=>r[0].id);

await test('EN-01',async(o,ok)=>{
  o.fns=await admin`SELECT p.oid::regprocedure::text f, p.prosecdef def, pg_get_userbyid(p.proowner)='c10_definer' own, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p
    WHERE p.oid::regprocedure::text ~ '^(pol\\.default_route_serves|api\\.(request_action|_adopt_request|_prove_scoped))\\(' ORDER BY 1`;
  const f=k=>o.fns.find(x=>x.f.includes(k+'('));
  ok(o.fns.length===4&&o.fns.every(x=>x.cfg==='{"search_path=pg_catalog, pg_temp"}'&&!x.pub),'four functions, a pinned search_path, nothing for PUBLIC');
  ok(f('request_action').def&&f('request_action').own&&f('request_action').app,'the request stays a public command of the definer');
  ok(['_adopt_request','_prove_scoped','default_route_serves'].every(k=>!f(k).app&&!f(k).def),'the other three stay private and act with the caller\'s rights');
});

await test('EN-02',async(o,ok)=>{
  const q=E=>({entity_id:E,role_key:'STOCK_WASTE',account_id:uuid(),expected_revision:0,effective_from:now(1000)});
  await A.grant('nob',ROLE);   // at the root only, which does not carry down
  o.all={member_with_the_root:await whole(()=>set('nob',A,q(EA.E))),member_without:await whole(()=>set('rev1',A,q(EA.E))),outsider:await whole(()=>set('other',A,q(EA.E))),unknown_place:await whole(()=>set('acct',A,q(uuid()))),
    foreign_place:await whole(()=>set('acct',A,q(EC.E)))};
  ok(Object.values(o.all).every(x=>x==='42501|authority held|-|-'),'five different reasons, one answer: '+JSON.stringify(o.all));
  o.proof=await whole(()=>as('rev1',tx=>tx`SELECT * FROM api._prove_scoped(${S('rev1')},${A.T}::uuid,${EA.L}::uuid,${ROLE})`,admin));ok(o.proof==='42501|authority held|-|-','the proof the reads ask gives no reason either');
  o.why=(await as('nob',tx=>tx`SELECT fact FROM iam.resolve_scope_fact(${S('nob')},${A.T}::uuid,${EA.L}::uuid,${ROLE})`,admin)).map(r=>r.fact).join();ok(o.why==='ANCESTOR_GRANT_NOT_INHERITED','the reason itself is still worked out for the caller\'s own question');
  o.right=await whole(()=>as('acct',tx=>tx`SELECT * FROM api._prove_scoped(${S('acct')},${A.T}::uuid,${EA.L}::uuid,${ROLE})`,admin));ok(o.right==='OK','who has the right passes');
});

const a1=await account(),a2=await account(),a3=await account();
const change=(acct,rev,over={})=>({entity_id:EA.E,role_key:'STOCK_WASTE',account_id:acct,expected_revision:rev,effective_from:now(3600_000),...over});
await test('EN-03',async(o,ok)=>{
  o.settings=one(await admin`SELECT count(*)::int n FROM pol.settings_adoption WHERE tenant_id=${A.T}`).n;ok(o.settings===0,'the workspace never adopted a setting');
  await set('acct',A,change(a1,0,{effective_from:now(-1000)}));
  const q=change(a2,1),ik=key('first'),r=await ask('acct',A,q,{ik}),s=await stage(r.request_id),route=one(await admin`SELECT * FROM pol.default_approval_route WHERE tenant_id=${A.T}`);
  o.request={reviewers:r.required_reviewers,state:r.state,named:r.route_version_id===route.id};
  ok(r.required_reviewers===1&&r.state==='SUBMITTED'&&r.route_version_id===route.id&&s.default_route_id===route.id&&s.policy_version_id===null&&Number(s.required_reviewer_count)===1&&s.stage_key==='review.1','one reviewer, on the default route');
  const b=one(await admin`SELECT route_policy_digest::text d FROM pol.review_intent_binding WHERE request_id=${r.request_id}`);ok(b.d===route.route_digest,'the request is bound to the text of the route');
  const again=await ask('acct',A,q,{ik});ok(again.replayed&&again.request_id===r.request_id&&again.route_version_id===route.id&&again.required_reviewers===1,'a replay answers the same');
  const seen=(await as('rev1',tx=>tx`SELECT * FROM api.ui_review_queue(${S('rev1')},${A.T}::uuid,${A.R}::uuid)`)).find(x=>x.id===r.request_id);ok(seen?.route_version_id===route.id&&seen.required===1,'the reviewer sees it in the queue');
  o.unreviewed=await nw(()=>set('acct',A,{...q,review_id:uuid()}));ok(o.unreviewed.out==='23503:account_role_review_unknown'&&empty(o.unreviewed.changed),'without a review nothing changes');
  await A.grant('acct','ReviewAction');o.self=await refusal(()=>vote('acct',A,r.request_id));ok(o.self!=='OK'&&(await stage(r.request_id)).state==='PENDING','the requester does not review');
  o.no_right=await refusal(()=>vote('nob',A,r.request_id));ok(o.no_right==='42501:authority held'||o.no_right.startsWith('42501:'),'nor does a person without the right to review');
  const d=await vote('rev1',A,r.request_id);ok((await stage(r.request_id)).state==='APPROVED','one approval is enough');
  o.other=await nw(()=>set('acct2',A,{...q,review_id:d.review_id}));ok(o.other.out==='42501:adopter_not_requester'&&empty(o.other.changed),'only the person who asked carries it out');
  const x=await set('acct',A,{...q,review_id:d.review_id});ok(x.revision==='2','the change is made');
  o.twice=await nw(()=>set('acct',A,{...q,review_id:d.review_id}));ok(o.twice.out==='23505:request_already_adopted'&&empty(o.twice.changed),'an approval is used once');
  const rj=await ask('acct',A,change(a3,2)),v=await vote('rev2',A,rj.request_id,'REJECT');o.rejected=await nw(()=>set('acct',A,{...change(a3,2),review_id:v.review_id}));
  ok(o.rejected.out==='23514:review_not_an_approval'&&empty(o.rejected.changed),'a rejection changes nothing');
});

await test('EN-04',async(o,ok)=>{
  // the command behind it not registered (the registry row taken away in a rolled back transaction): no default
  const unregistered=async a=>{let v;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`DELETE FROM iam.grantable_action WHERE action_key=${a}`;
    v=one(await tx`SELECT pol.default_route_serves(${A.T}::uuid,${A.R}::uuid,${a},'{"family_key":"NONMONETARY_REQUEST"}'::jsonb) v`).v;throw new Error('back');}).catch(e=>{if(e.message!=='back')throw e;});return v;};
  o.serves={role:await serves(A,ROLE),attribute:await serves(A,'PublishMasterAttribute'),bank_without_command:await unregistered(BANK),entity:await serves(A,ROLE,undefined,EA.L),money:await serves(A,ROLE,{amount:'1',currency:'XTS',effect_digest:'a'.repeat(64)}),
    other_family:await serves(A,ROLE,{family_key:'APPROVAL'}),no_family:await serves(A,ROLE,{}),setting:await serves(B,ROLE),other_root:await serves(A,ROLE,undefined,C.R)};
  ok(o.serves.role===true&&Object.entries(o.serves).filter(([k])=>k!=='role').every(([,v])=>v===false),'a change of an account role, as an ordinary request, at this workspace\'s root, and nothing else: '+JSON.stringify(o.serves));
  // also when somebody registered the action below the root, where it then has a kind
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`INSERT INTO pol.action_subject_kind SELECT (jsonb_populate_record(k,jsonb_build_object('id',${uuid()}::text,'tenant_id',${A.T}::text,'scope_id',${EA.L}::text,'action_key',${ROLE}::text,'subject_kind','NONMONETARY'))).* FROM pol.action_subject_kind k LIMIT 1`;
    o.registered_below=one(await tx`SELECT pol.action_kind_in_force(${A.T}::uuid,${EA.L}::uuid,${ROLE}) k, pol.default_route_serves(${A.T}::uuid,${EA.L}::uuid,${ROLE},'{"family_key":"NONMONETARY_REQUEST"}'::jsonb) v`);throw new Error('back');}).catch(e=>{if(e.message!=='back')throw e;});
  ok(o.registered_below.k==='NONMONETARY'&&o.registered_below.v===false,'nor below the root when the action is registered there');
  for(const a of ['PublishMasterAttribute','SetBusinessItemProfile'])await A.grant('acct',a);
  o.typed=[];for(const a of ['PublishMasterAttribute','SetBusinessItemProfile'])o.typed.push(await refusal(()=>ask('acct',A,{x:1},{action:a})));ok(o.typed.every(x=>x===ROUTE),'other requests without money still need a setting');
  o.below=await refusal(()=>ask('acct',A,change(a3,2),{scope:EA.L}));ok(o.below!=='OK','below the root there is no default');
  // the actions K-176 (2) and K-179 (1) add: at the root of a workspace without a setting, once their command is there, and nowhere else
  o.added={};for(const a of ['SetBusinessOption','CorrectLotExpiry','ReverseStockMovement']){const there=one(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE action_key=${a}`).n===1;
    o.added[a]={there,root:await serves(A,a),gone:await unregistered(a),entity:await serves(A,a,undefined,EA.L),setting:await serves(B,a),no_family:await serves(A,a,{})};ok(o.added[a].root===there&&['gone','entity','setting','no_family'].every(k=>o.added[a][k]===false),a+': '+JSON.stringify(o.added[a]));}
  ok(o.added.SetBusinessOption.there,'the command of the options is there');
  await A.grant('acct',BANK).catch(()=>{});
  o.bank=one(await admin`SELECT pol.default_route_serves(${A.T}::uuid,${A.R}::uuid,${BANK},'{"family_key":"NONMONETARY_REQUEST"}'::jsonb) a, pol.default_route_serves(${A.T}::uuid,${EA.L}::uuid,${BANK},'{"family_key":"NONMONETARY_REQUEST"}'::jsonb) b,
    pol.default_route_serves(${B.T}::uuid,${B.R}::uuid,${BANK},'{"family_key":"NONMONETARY_REQUEST"}'::jsonb) c`);ok(o.bank.a===true&&o.bank.b===false&&o.bank.c===false,'a new bank account: served at the root of a workspace without a setting');
});

await test('EN-05',async(o,ok)=>{
  o.early={reviewers:early.r.required_reviewers,state:early.d.request_status,default:early.stage.default_route_id!==null};ok(o.early.reviewers===1&&o.early.state==='APPROVED'&&o.early.default,'an approval was given on the default route');
  const b1=await account(B,EB.E),b2=await account(B,EB.E);await set('acct',B,{...early.q,account_id:b1,expected_revision:0,effective_from:now(-1000)});
  // the account of the early request did not exist then; put it there now so that nothing but the route stands in the way
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE fin.account SET id=${early.q.account_id} WHERE id=${b2}`;});
  o.stale=await nw(()=>set('acct',B,{...early.q,review_id:early.d.review_id}));ok(o.stale.out.startsWith('55000:HELD: APPROVAL_ROUTE_SUPERSEDED')&&empty(o.stale.changed),'after a setting is adopted, for any action, that approval is not used');
  const r=await ask('acct',B,early.q),s=await stage(r.request_id);ok(r.required_reviewers===2&&s.default_route_id===null&&r.route_version_id===s.policy_version_id,'a new request goes to the setting: two reviewers, its policy named');
  await vote('rev1',B,r.request_id);const d=await vote('rev2',B,r.request_id),x=await set('acct',B,{...early.q,review_id:d.review_id});ok(x.revision==='2','and is carried out under it');
  for(const k of [K.REVOKE,K.RESUME])await B.grant('revoker',k);
  const end=kind=>as('revoker',tx=>tx`SELECT * FROM api.end_settings(${S('revoker')},${B.T}::uuid,${B.R}::uuid,'ApproveOpening',${kind},'synthetic')`);
  const next={...early.q,account_id:b1,expected_revision:2,effective_from:now(7200_000)};
  await end('SUSPEND');o.suspended=await refusal(()=>ask('acct',B,next));await end('RESUME');await end('REVOKE');o.revoked=await refusal(()=>ask('acct',B,next));
  ok(o.suspended===ROUTE&&o.revoked===ROUTE,'when the setting is suspended or revoked nothing goes back to the default');
});

await test('EN-06',async(o,ok)=>{
  const q=change(a1,2),r=await ask('acct',A,q),d=await vote('rev1',A,r.request_id),good={...q,review_id:d.review_id};
  const older=ms=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pol.review_decision SET reviewed_at=clock_timestamp()-make_interval(secs=>${ms/1000}) WHERE id=${d.review_id}`;});
  await older(DAY+60_000);o.late=await nw(()=>set('acct',A,good));ok(o.late.out==='23514:review_window_closed'&&empty(o.late.changed),'after 24 hours the approval is over, although the request itself runs for days');
  await older(DAY-600_000);o.in_time=(await set('acct',A,good)).revision;ok(o.in_time==='3','within 24 hours it counts');
});

await test('EN-07',async(o,ok)=>{
  const route=one(await admin`SELECT id FROM pol.default_approval_route WHERE tenant_id=${B.T}`).id,r=one(await admin`SELECT id FROM pol.action_request WHERE tenant_id=${B.T} AND action_key=${ROLE} ORDER BY created_at DESC LIMIT 1`).id;
  o.beside=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pol.action_request SET state='SUBMITTED' WHERE id=${r}`;await tx`SET LOCAL session_replication_role=origin`;
    await tx`INSERT INTO pol.approval_stage_assignment (id,tenant_id,request_id,stage_key,stage_order,required_reviewer_count,policy_version_id,genesis_route_id,default_route_id,state) VALUES (${uuid()},${B.T},${r},'review.1',1,1,NULL,NULL,${route},'PENDING')`;}));
  ok(o.beside.startsWith('23514:a default review stage requires'),'a default stage beside an adopted setting is refused by the storage');
});

await test('EN-08',async(o,ok)=>{
  const ec=await account(C,EC.E),q=i=>({entity_id:EC.E,role_key:'STOCK_WASTE',account_id:ec,expected_revision:i,effective_from:now(3600_000)});
  const r=await Promise.all([1,2].map(i=>ask('other',C,q(i))));o.routes=one(await admin`SELECT count(*)::int n FROM pol.default_approval_route WHERE tenant_id=${C.T}`).n;
  ok(o.routes===1&&r[0].route_version_id===r[1].route_version_id&&r[0].request_id!==r[1].request_id,'two first requests at once share one route row');
});

await test('EN-09',async(o,ok)=>{
  const OPT='SetBusinessOption';await admin`INSERT INTO pol.option_definition (option_key,value_kind,default_value,none_allowed,loosens,place,handler_migration,purpose) VALUES ('test.en_limit','AMOUNT','100',true,'HIGHER','ENTITY','165','a synthetic option of the test suite')`;
  await A.grant('acct',OPT);await grantAt(A,'acct',EA.L,OPT);const put=q=>as('acct',tx=>tx`SELECT * FROM api.set_business_option(${S('acct')},${A.T}::uuid,${tx.json(q)},${key('opt')})`.then(one));
  const q={entity_id:EA.E,option_key:'test.en_limit',mode:'VALUE',value:'500',reason:'synthetic reason',expected_revision:0};
  o.alone=await nw(()=>put(q));ok(o.alone.out.startsWith('55000:HELD: ')&&empty(o.alone.changed),'a looser value alone: HELD ('+o.alone.out+')');
  const r=await ask('acct',A,q,{action:OPT}),s=await stage(r.request_id);ok(r.required_reviewers===1&&s.default_route_id===r.route_version_id&&s.policy_version_id===null,'one reviewer, on the default route');
  o.self=await refusal(()=>vote('acct',A,r.request_id));ok(o.self!=='OK','not the person who asked');
  const d=await vote('rev1',A,r.request_id),x=await put({...q,review_id:d.review_id});ok(String(x.revision)==='1','carried out');
  o.in_force=one(await admin`SELECT value v FROM pol.option_in_force(${A.T}::uuid,${EA.E}::uuid,NULL::uuid,'test.en_limit',clock_timestamp())`).v;ok(o.in_force==='500','in force');
  const y=await put({...q,value:'50',expected_revision:1});ok(String(y.revision)==='2','a stricter value needs nobody');
});

await finish('b04_en_postgres');
