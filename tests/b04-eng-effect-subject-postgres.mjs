// B04 engine, the document of a money approval (migration 133 PROVISIONAL; Center K-156, ruled 2026-12-25), receipt key b04_ef_postgres: what is
// approved is kept with the request, so the reviewer and the person who asked can read it back. Real PostgreSQL, SYNTHETIC data only, a throwaway
// database migrated through the whole chain (tests/postgres.py B04 loop, key ef).
//   EF-01  structure: forced row security, the definer only, append-only, the private guard and one command for the application.
//   EF-02  asking: the server works out amount, currency and digest; the document, the request and the stage are written together.
//   EF-03  the stored document finishes the job: read back after the approval and sent as it is, the command accepts it; changed, it does not.
//   EF-04  who may ask: no right, another workspace, a place below the root, no signed subject: refused and nothing written.
//   EF-05  what cannot be asked: a wrong form, an action without an effect basis, a refused document, an expired window: nothing written.
//   EF-06  the same key: the same answer, another person or another content refused, two at once give one request.
//   EF-07  a document only for its own request: the guard refuses another action, amount, currency, digest or person, and a request already decided.
//   EF-08  a workspace with a setting: the setting's two reviewers, the same document.
//   EF-09  a request without a document still works as before.
//   EF-10  NOT_RUN: what waits for other cards.
// The action is PublishCreditPolicy (095), the money command whose whole path exists on the main line.
// Usage: node tests/b04-eng-effect-subject-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,one,AUTH,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';

const [, , , socketDir, database]=process.argv;
const H=await harness('b04ef',['clerk','clerk2','nob','leaf']);
const {admin,P,S,key,as,nw,test,notRun,setup,finish}=H;
const ACT='PublishCreditPolicy',HEAD='ReserveHeadroom',hex=c=>c.repeat(64),empty=d=>Object.keys(d).length===0;
const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const worlds=await setup({a:[...ROUTE_MEMBERS,'clerk','clerk2','nob','leaf'],b:[...ROUTE_MEMBERS,'clerk']},{beforePin:async o=>{await entity(o.b);await o.b.grant('clerk',ACT);return H.routePolicy(o.b,ACT);}});
const A=worlds.a,B=worlds.b,EA=await entity(A);
const mode=await H.normalMode();
for(const [k,a] of [['clerk',ACT],['clerk2',ACT],['clerk','RegisterParty'],['rev1','ReviewAction'],['rev2','ReviewAction'],['clerk',HEAD]])await A.grant(k,a);
await B.grant('clerk','RegisterParty');
const partyOf=async X=>(await as('clerk',tx=>tx`SELECT * FROM api.register_party(${S('clerk')},${X.T}::uuid,${tx.json({party_name:'Synthetic Customer',party_kind:'ORGANIZATION',roles:[{scope_id:X.R,role_key:'customer'}]})},${key('party')})`).then(one)).party_id;
const PA=await partyOf(A),PB=await partyOf(B);
const doc=(over={})=>({party_id:PA,credit_limit:'1000',currency:'XTS',valid_from:new Date(Date.now()+3600_000).toISOString(),...over});
const ask=(who,X,d,{k=key('ask'),action=ACT,until=new Date(Date.now()+DAY),scope=X.R,conn}={})=>as(who,tx=>tx`SELECT * FROM api.request_effect_review(${S(who)},${X.T}::uuid,${scope}::uuid,${action}::text,${d===null?null:tx.json(d)}::jsonb,${until}::timestamptz,${k}::text)`.then(one),conn);
const vote=(who,X,id,decision='APPROVE')=>as(who,tx=>tx`SELECT * FROM api.cast_review(${S(who)},${X.T}::uuid,${id}::uuid,${decision},'synthetic independent review')`.then(one));
const publish=(who,X,d)=>as(who,tx=>tx`SELECT * FROM api.publish_credit_policy(${S(who)},${X.T}::uuid,${tx.json(d)},${key('cp')})`.then(one));
const row=id=>admin`SELECT * FROM pol.effect_subject WHERE request_id=${id}`.then(one);
const reviewOf=id=>admin`SELECT id FROM pol.review_decision WHERE request_id=${id} AND decision='APPROVE' ORDER BY reviewed_at DESC LIMIT 1`.then(r=>r[0].id);
let FIRST;

await test('EF-01',async(o,ok)=>{
  o.mode=mode.optional;
  o.table=one(await admin`SELECT c.relrowsecurity rls, c.relforcerowsecurity forced, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE') upd,
      has_table_privilege('c10_definer',c.oid,'DELETE') del, has_table_privilege('c10_app_writer',c.oid,'SELECT') app, has_table_privilege('c10_app_reader',c.oid,'SELECT') reader,
      (SELECT string_agg(p.polname||':'||p.polcmd::text||':'||coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)),' | ' ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid) pol FROM pg_class c WHERE c.oid='pol.effect_subject'::regclass`);
  ok(o.table.rls&&o.table.forced&&o.table.ins&&!o.table.upd&&!o.table.del&&!o.table.app&&!o.table.reader,'forced row security; the definer reads and inserts, nobody else');
  ok(o.table.pol==='c10_definer_insert:a:(tenant_id = aud.rls_tenant()) | c10_definer_select:r:(tenant_id = aud.rls_tenant())','both policies keep to the workspace in work');
  o.fns=await admin`SELECT p.oid::regprocedure::text f, p.prosecdef def, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid::regprocedure::text ~ '^(pol\\.guard_effect_subject_insert|api\\.request_effect_review)\\(' ORDER BY 1`;
  ok(o.fns.length===2&&o.fns.every(f=>!f.pub&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&f.app===f.f.startsWith('api.')&&f.def===f.f.startsWith('api.')),'one command for the application, one private guard');
  o.unindexed=(await admin`SELECT c.conname n FROM pg_constraint c WHERE c.contype='f' AND c.conrelid='pol.effect_subject'::regclass
      AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.conrelid AND (i.indkey::int2[])[0:cardinality(c.conkey)-1] @> c.conkey)`).map(r=>r.n);
  o.fks=one(await admin`SELECT count(*)::int n FROM pg_constraint WHERE contype='f' AND conrelid='pol.effect_subject'::regclass`).n;ok(o.fks===2&&o.unindexed.length===0,'two foreign keys, each with an index');
});

await test('EF-02',async(o,ok)=>{
  const d=doc({note:'not a member of this command'}),k=key('ask'),until=new Date(Date.now()+DAY);
  const x=await nw(async()=>{FIRST={...(await ask('clerk',A,d,{k,until})),d,k,until};return 'OK';});o.changed=x.changed;
  ok(x.out==='OK'&&x.changed['pol.effect_subject']===1&&x.changed['pol.action_request']===1&&x.changed['pol.approval_stage_assignment']===1,'one request, its stage and its document');
  const basis=one(await as('clerk',tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S('clerk')},${A.T}::uuid,${A.R}::uuid,${ACT},${tx.json(d)}::jsonb)`)),r=await row(FIRST.request_id),q=one(await admin`SELECT * FROM pol.action_request WHERE id=${FIRST.request_id}`);
  const same=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());
  ok(FIRST.amount==='1000'&&FIRST.currency==='XTS'&&FIRST.effect_digest===basis.effect_digest&&FIRST.required_reviewers===1&&FIRST.replayed===false&&FIRST.valid_until.getTime()===until.getTime(),'the server answers with its own amount, currency and digest; one reviewer');
  ok(same(q.payload,{amount:'1000',currency:'XTS',effect_digest:basis.effect_digest})&&q.requested_by===P.clerk,'the request itself is the ordinary one');
  ok(same(r.document,basis.request)&&!('note' in r.document)&&r.document.scope_id===A.R,'the document is the command\'s request as the server reads it: a member the command does not know is left out');
  ok(r.action_key===ACT&&r.requested_by===P.clerk&&r.amount==='1000'&&r.currency==='XTS'&&r.effect_digest===basis.effect_digest&&r.idempotency_key===k,'the row names the action, the person and the basis');
  o.context=await as('clerk',async tx=>{await tx`SELECT set_config('c10.aud_tenant','before',true)`;await tx`SELECT * FROM api.request_effect_review(${S('clerk')},${A.T}::uuid,${A.R}::uuid,${ACT},${tx.json(doc())}::jsonb,${until}::timestamptz,${key('ctx')})`;
    return (await tx`SELECT current_setting('c10.aud_tenant',true) v`)[0].v;});ok(o.context==='before','the audit context is left as it was');
});

await test('EF-03',async(o,ok)=>{
  o.self=await refusal(()=>vote('clerk',A,FIRST.request_id));ok(o.self!=='OK','the person who asked does not review');
  FIRST.stored=(await row(FIRST.request_id)).document;const early=await refusal(()=>publish('clerk',A,{...FIRST.stored,review_id:uuid()}));o.early=early;ok(early!=='OK','without an approval nothing happens');
  o.state=(await vote('rev1',A,FIRST.request_id)).request_state;const review_id=await reviewOf(FIRST.request_id);
  o.changed_doc=await refusal(()=>publish('clerk',A,{...FIRST.stored,credit_limit:'1001',review_id}));ok(o.changed_doc!=='OK','another amount than the document says is refused');
  const p=await publish('clerk',A,{...FIRST.stored,review_id});o.published=p.state;ok(p.state==='ACTIVE','the stored document, sent as it is, is accepted');
  const c=one(await admin`SELECT credit_limit::numeric::text l, review_id r FROM tre.credit_policy WHERE id=${p.credit_policy_id}`);ok(Number(c.l)===1000&&c.r===review_id,'and does what was approved');
});

await test('EF-04',async(o,ok)=>{
  const cases={no_right:()=>ask('nob',A,doc()),other_workspace:()=>ask('clerk2',B,doc({party_id:PB})),below_root:()=>ask('clerk',A,doc(),{scope:EA.L}),root_of_another:()=>ask('clerk',A,doc(),{scope:B.R}),
    unbound:()=>H.unbound(tx=>tx`SELECT * FROM api.request_effect_review(${S('clerk')},${A.T}::uuid,${A.R}::uuid,${ACT},${tx.json(doc())}::jsonb,${new Date(Date.now()+DAY)}::timestamptz,${key('u')})`),
    replay_without_right:()=>ask('nob',A,FIRST.d,{k:FIRST.k,until:FIRST.until})};
  for(const [n,f] of Object.entries(cases)){const x=await nw(f);o[n]=x.out;ok(x.out.startsWith('42501:')&&empty(x.changed),n+': 42501, nothing written');}
  ok(o.no_right===AUTH&&o.replay_without_right===AUTH,'an unknown right learns nothing about a stored request');
});

await test('EF-05',async(o,ok)=>{
  const INV='23514:effect_review_request_invalid',big=doc({note:'x'.repeat(262200)});
  const cases={no_document:[()=>ask('clerk',A,null),INV],array:[()=>ask('clerk',A,[doc()]),INV],text:[()=>ask('clerk',A,'x'),INV],too_big:[()=>ask('clerk',A,big),INV],no_time:[()=>ask('clerk',A,doc(),{until:null}),INV],
    endless:[()=>ask('clerk',A,doc(),{until:'infinity'}),INV],no_key:[()=>ask('clerk',A,doc(),{k:null}),INV],bad_key:[()=>ask('clerk',A,doc(),{k:'a b'}),INV],long_key:[()=>ask('clerk',A,doc(),{k:'k'.repeat(161)}),INV],no_action:[()=>ask('clerk',A,doc(),{action:null}),INV],
    past:[()=>ask('clerk',A,doc(),{until:new Date(Date.now()-1000)}),'23514:review_request_invalid'],member:[()=>ask('clerk',A,{party_id:PA}),'23514:effect_basis_request_invalid'],
    other_action:[()=>ask('clerk',A,doc(),{action:'RegisterParty'}),'23514:effect_basis_request_invalid'],foreign_money:[()=>ask('clerk',A,doc({currency:'XXA'})),'23514:review_currency_not_the_entitys']};
  const iso=session();await iso`SET default_transaction_isolation='serializable'`;const s=await nw(()=>ask('clerk',A,doc(),{conn:iso}));await iso.end();o.isolation=s.out;
  ok(s.out.startsWith('C1E03:')&&empty(s.changed),'only under read committed');
  for(const [n,[f,want]] of Object.entries(cases)){const x=await nw(f);o[n]=x.out;ok(x.out===want&&empty(x.changed),n+': '+want+', nothing written');}
});

await test('EF-06',async(o,ok)=>{
  const x=await nw(()=>ask('clerk',A,FIRST.d,{k:FIRST.k,until:FIRST.until}).then(r=>{o.replay=[r.request_id===FIRST.request_id,r.stage_id===FIRST.stage_id,r.replayed,r.amount,r.required_reviewers,r.effect_digest===FIRST.effect_digest];return 'OK';}));
  ok(x.out==='OK'&&o.replay.join()==='true,true,true,1000,1,true'&&empty(x.changed),'the same request again: the same answer, although it was approved and used since');
  o.other=[await refusal(()=>ask('clerk2',A,FIRST.d,{k:FIRST.k,until:FIRST.until})),await refusal(()=>ask('clerk',A,doc({credit_limit:'1001'}),{k:FIRST.k,until:FIRST.until})),await refusal(()=>ask('clerk',A,FIRST.d,{k:FIRST.k,until:new Date(FIRST.until.getTime()+1000)})),await refusal(()=>ask('clerk',A,FIRST.d,{k:FIRST.k,until:FIRST.until,action:HEAD}))];
  ok(o.other[0]==='23505:idempotency_key_reused_by_another_actor'&&o.other[1]==='23505:idempotency_key_reused_with_different_payload'&&o.other[2]===o.other[1]&&o.other[3]===o.other[1],'another person, another content, another time or another action with that key: refused');
  const n=()=>admin`SELECT count(*)::int n FROM pol.effect_subject`.then(r=>r[0].n),before=await n(),k=key('two'),d=doc(),until=new Date(Date.now()+DAY),cs=[session(),session(),session()],two=await Promise.all(cs.map(conn=>ask('clerk',A,d,{k,until,conn})));await Promise.all(cs.map(c=>c.end()));
  o.together=[new Set(two.map(r=>r.request_id)).size,two.filter(r=>!r.replayed).length,(await n())-before];ok(o.together.join()==='1,1,1','three at once: one request');
  // the second one arrives while the first is still open: it waits and gets the first one's answer
  const kw=key('wait'),c1=session(),c2=session();let second;
  const first=await as('clerk',async tx=>{const f=one(await tx`SELECT * FROM api.request_effect_review(${S('clerk')},${A.T}::uuid,${A.R}::uuid,${ACT}::text,${tx.json(d)}::jsonb,${until}::timestamptz,${kw}::text)`);
    second=ask('clerk',A,d,{k:kw,until,conn:c2}).catch(e=>e);await new Promise(z=>setTimeout(z,700));return f;},c1);
  second=await second;await c1.end();await c2.end();o.waited=[second.request_id===first.request_id,second.replayed,second.message];ok(o.waited.join()==='true,true,','a second one waits for the first and repeats its answer');
  // the key belongs to the workspace: the same text in another workspace is another key
  const b=await ask('clerk',B,doc({party_id:PB}),{k:FIRST.k,until:FIRST.until});ok(b.replayed===false,'the same key in another workspace is free');
});

await test('EF-07',async(o,ok)=>{
  const q=(await as('clerk',tx=>tx`SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T}::uuid,${A.R}::uuid,${ACT},'7','XTS',${hex('a')},${new Date(Date.now()+DAY)},NULL)`)).at(0).request_id;
  const put=(over={},role=true,tenant=A.T)=>admin.begin(async tx=>{if(role)await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${tenant},true)`;const r={tenant_id:A.T,request_id:q,action_key:ACT,requested_by:P.clerk,document:{a:1},amount:'7',currency:'XTS',effect_digest:hex('a'),idempotency_key:key('put'),payload_hash:hex('b'),...over};
    await tx`INSERT INTO pol.effect_subject ${tx({...r,document:tx.json(r.document)})}`;throw new Error('fits');});
  const NOT='23514:effect_subject_not_of_this_request',msg=async f=>{try{await f();return 'OK';}catch(e){return e.message==='fits'?'fits':e.code+':'+e.message;}};
  o.fits=await msg(()=>put());ok(o.fits==='fits','its own document fits');
  o.wrong={};for(const [n,v] of Object.entries({action_key:HEAD,amount:'8',currency:'XXA',effect_digest:hex('c'),requested_by:P.clerk2,request_id:uuid()})){o.wrong[n]=await msg(()=>put({[n]:v}));ok(o.wrong[n]===NOT,n+' of another request: refused');}
  o.role=await msg(()=>put({},false));ok(o.role.startsWith('55000:HELD: EFFECT_SUBJECT_PRODUCER_ONLY'),'nobody else produces it');
  o.tenant=await msg(()=>put({},true,B.T));ok(o.tenant!=='fits'&&o.tenant!=='OK','not outside the workspace in work');
  o.form=[await msg(()=>put({document:[1]})),await msg(()=>put({document:{a:'x'.repeat(262150)}}))];ok(o.form.every(x=>x.startsWith('23514:')&&x.includes('effect_subject_document_form')),'a document is an object of at most 256 KiB');
  await vote('rev1',A,q);o.decided=await msg(()=>put());ok(o.decided===NOT,'no document is added to a request that was decided');
  o.history=[await refusal(()=>admin`UPDATE pol.effect_subject SET amount='8'`),await refusal(()=>admin`DELETE FROM pol.effect_subject`),await refusal(()=>admin`TRUNCATE pol.effect_subject`)];ok(o.history.every(x=>x!=='OK'&&x!=='rolled back'),'never changed, never removed');
});

await test('EF-08',async(o,ok)=>{
  const d=doc({party_id:PB}),r=await ask('clerk',B,d),s=one(await admin`SELECT * FROM pol.approval_stage_assignment WHERE id=${r.stage_id}`);o.stage=[r.required_reviewers,s.default_route_id,s.policy_version_id===worlds.extra.policyVersionId];
  ok(r.required_reviewers===2&&s.default_route_id===null&&o.stage[2],'the setting decides: its two reviewers');
  const x=await row(r.request_id);ok(x.document.party_id===PB&&x.tenant_id===B.T,'with the document of that workspace');
  o.limit=await refusal(()=>vote('clerk',B,r.request_id));ok(o.limit!=='OK','the requester is not one of them');
});

await test('EF-09',async(o,ok)=>{
  const x=await nw(()=>as('clerk',tx=>tx`SELECT * FROM api.request_effect_approval(${S('clerk')},${A.T}::uuid,${A.R}::uuid,${ACT},'5','XTS',${hex('e')},${new Date(Date.now()+DAY)},NULL)`).then(()=>'OK'));
  o.changed=x.changed;ok(x.out==='OK'&&x.changed['pol.action_request']===1&&!x.changed['pol.effect_subject'],'the earlier way still opens a request, without a document');
});
notRun('EF-10','Not possible in this suite',['the reads that show a document to its reviewers and its requester: C10-CONNECT (K-156 (5))','the order, the receipt, the waste, the count and the payment: with the effect basis of each command','a money action without a document is refused: before Operational Activation (K-156 (4))']);
await finish('b04_ef_postgres');
