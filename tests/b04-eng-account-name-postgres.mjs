// B04 engine, the name of an account in three languages (migration 201 PROVISIONAL, Center K-189 (5)), receipt key b04_an_postgres. H-20.3.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (key an).
//   AN-01  structure: the table behind its guard, one command and one read for the application, the reader for other reads private, the registry.
//   AN-02  before a live marker: HELD.
//   AN-03  who may name: at the entity of the account; authority first and alike for what exists and what does not; a stopped tenant; the resource gate.
//   AN-04  the request: its shape; all three languages; text a person can read.
//   AN-05  a first name and a second one: one row each, no money, no approval; the first stays readable; again with its key.
//   AN-06  one name, one account: in every language, whatever the capitals, spaces and joiners; free again; another company has its own names.
//   AN-07  at the same time: two names for one account, one name for two accounts, the same command twice.
//   AN-08  who reads the names, and what the reader for other reads answers; below the command nothing is written, changed or removed.
//   AN-09  NOT_RUN: what this card leaves open, with its re-entry.
// Fixture rows that no admitted writer can produce here (legal entities, their scopes) are direct synthetic rows, disclosed here. The accounts come from
// their synthetic producer (084).
// Usage: node tests/b04-eng-account-name-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {harness,uuid,refusal,fmt,one,UNBOUND,AUTH} from './lib-b04.mjs';

const H=await harness('b04an',['namer','second','elsewhere','nob','root','other']);
const {admin,w,P,S,key,as,delta,census,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,sleep=ms=>new Promise(r=>setTimeout(r,ms)),ACT='SetAccountName';
const withDetail=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const value=async f=>{try{return await f();}catch(e){return fmt(e);}};
const ROLL=new Error('rollback'),BAD='23514:set_account_name_request_invalid',UNREAD='23514:account_name_not_readable',USED='23505:account_name_in_use',STALE='23514:account_name_revision_conflict';
const worlds=await setup({a:['owner','namer','second','elsewhere','nob','root'],b:['other']}),A=worlds.a,B=worlds.b;
const entity=async X=>{const E=uuid(),L=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
const EA=await entity(A),EA2=await entity(A),EB=await entity(B);
const grantAt=(X,who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
  VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
await grantAt(A,'namer',ACT,EA.L);await grantAt(A,'second',ACT,EA.L);await grantAt(A,'elsewhere',ACT,EA2.L);await grantAt(B,'other',ACT,EB.L);await A.grant('root',ACT);

const [, , , socketDir, database]=process.argv,session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const name=(who,X,q,ik=key('an'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.set_account_name(${S(who)},${X.T}::uuid,${tx.json(q)},${ik})`.then(one),conn);
const list=(who,X,E,conn=w)=>as(who,tx=>tx`SELECT * FROM api.account_names(${S(who)},${X.T}::uuid,${E}::uuid)`.then(r=>[...r]),conn);
const N=(bn,en,eb)=>({BN:bn,EN:en,ENG_BNG:eb}),RENT=N('দোকান ভাড়া','Shop rent','Dokan bhara'),POWER=N('বিদ্যুৎ','Electricity','Bidyut');
const Q=(account_id,names,expected_revision=0,over={})=>({account_id,names,expected_revision,...over});
const refused=async(ok,o,cases)=>{for(const [k,[f,want]] of Object.entries(cases)){const x=await nw(f);o[k]=x.out;ok((want.endsWith(':')?x.out.startsWith(want):x.out===want||x.out.startsWith(want+':'))&&empty(x.changed),`${k}: ${want} (${x.out})`);}};
const rows=async id=>[...await admin`SELECT revision::int r, name_bn, name_en, name_eng_bng FROM fin.account_name WHERE account_id=${id} ORDER BY revision`];

await test('AN-01',async(o,ok)=>{
  const CFG='{"search_path=pg_catalog, pg_temp"}',fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  for(const sig of ['api.set_account_name(text,uuid,jsonb,text)','api.account_names(text,uuid,uuid)']){const f=await fn(sig);ok(f.def&&f.owner==='c10_definer'&&f.cfg===CFG&&f.app&&!f.reader&&!f.pub,sig+': the application writer only');}
  {const f=await fn('api._account_names(uuid,uuid)');ok(!f.def&&f.owner==='c10_definer'&&f.cfg===CFG&&!f.app&&!f.reader&&!f.pub,'the reader for other reads: private');}
  for(const sig of ['fin.account_name_text(text)','fin.account_name_key(text)','fin.guard_account_name_insert()']){const f=await fn(sig);ok(!f.def&&f.cfg===CFG&&!f.app&&!f.reader&&!f.pub,sig+': nothing for the application');}
  const [t]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege('c10_definer',c.oid,'UPDATE') upd,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_any_column_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE') app,
      (SELECT array_agg(regexp_replace(t.tgname::text,'^preserve_.*','preserve')||':'||t.tgenabled::text ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) trg,
      (SELECT array_agg(p.polcmd::text||':'||pg_get_userbyid(p.polroles[1])||':'||(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%')::text ORDER BY p.polcmd) FROM pg_policy p WHERE p.polrelid=c.oid) pol,
      (SELECT count(*)::int FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f' AND k.convalidated) fks FROM pg_class c WHERE c.oid='fin.account_name'::regclass`;o.table=t;
  ok(t.rls&&t.ins&&!t.upd&&!t.app&&t.trg.join()==='guard_b04_producer:O,preserve:O'&&t.pol.join()==='a:c10_definer:true,r:c10_definer:true'&&t.fks===4,'the names: forced row security, one guarded writer, no change and no removal, nothing for the application');
  const [g]=await admin`SELECT subject_kind k, handler h, state s, first_owner_default f, (SELECT work_class FROM sas.action_work_class WHERE action_key=${ACT}) c FROM iam.grantable_action WHERE action_key=${ACT}`;o.registry=g;
  ok(g.k==='NONMONETARY'&&g.h==='set_account_name'&&g.s==='SUPPORTED'&&!g.f&&g.c==='MANDATORY','the registry');
  // a name maps and posts nothing: only its own functions know the table
  const who=(await admin`SELECT p.oid::regproc::text n FROM pg_proc p WHERE p.prosrc ~ 'account_name\\M' AND p.prosrc ~ 'fin\\.account_name\\M' ORDER BY 1`).map(x=>x.n);o.users=who;
  ok(who.join()==='api._account_names,api.account_names,api.set_account_name,fin.guard_account_name_insert','no engine reads a name');
});

await test('AN-02',async(o,ok)=>{
  await refused(ok,o,{held:[()=>name('namer',A,Q(uuid(),RENT)),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED']});
});
await H.normalMode();
const account=async(X,E,code,kind='EXPENSE')=>(await admin`SELECT api._publish_synthetic_account(${X.T}::uuid,${E.E}::uuid,${code},${kind},NULL) id`)[0].id;
const AC={rent:await account(A,EA,'5500'),power:await account(A,EA,'5510'),car:await account(A,EA,'5520'),a:await account(A,EA,'5530'),b:await account(A,EA,'5540'),c:await account(A,EA,'5550'),d:await account(A,EA,'5560'),e:await account(A,EA,'5570'),
  far:await account(A,EA2,'5500'),foreign:await account(B,EB,'5500')};

await test('AN-03',async(o,ok)=>{
  const q=Q(AC.rent,RENT);const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.set_account_name(${S('namer')},${A.T}::uuid,'[]'::jsonb,${key('u')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'an unbound subject, before the shape');
  await refused(ok,o,{no_grant:[()=>name('nob',A,q),AUTH],unknown_no_grant:[()=>name('nob',A,Q(uuid(),RENT)),AUTH],unknown_with_grant:[()=>name('namer',A,Q(uuid(),RENT)),AUTH],another_entity:[()=>name('elsewhere',A,q),AUTH],account_of_another_entity:[()=>name('namer',A,Q(AC.far,RENT)),AUTH],
    other_company:[()=>name('other',A,q),AUTH],into_other_company:[()=>name('namer',B,Q(AC.foreign,RENT)),AUTH],account_of_another_company:[()=>name('namer',A,Q(AC.foreign,RENT)),AUTH],at_the_root_only:[()=>name('root',A,q),AUTH]});
  const inside=async(prep,want,k)=>{let r;await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await prep(tx);await tx`SET LOCAL session_replication_role=origin`;
    r=await refusal(async()=>{await as('namer',z=>z`SELECT * FROM api.set_account_name(${S('namer')},${A.T}::uuid,${z.json(q)},${key('t')})`,{begin:f=>tx.savepoint(f)});});throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});o[k]=r;ok(r.startsWith(want),k+': '+want);};
  await inside(tx=>tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${A.T}`,'55000:HELD: tenant not ACTIVE','stopped');
  await inside(tx=>tx`DELETE FROM sas.action_work_class WHERE action_key=${ACT}`,'55000:HELD: resource admission','no_class');
  await inside(tx=>tx`UPDATE iam.scope_registry SET valid_to=now()-interval '1 day' WHERE id=${EA.L}`,AUTH,'entity_ended');
  await inside(tx=>tx`UPDATE fin.account SET state='CLOSED' WHERE id=${AC.rent}`,'OK','account_no_longer_active');
});

await test('AN-04',async(o,ok)=>{
  const C=over=>()=>name('namer',A,{...Q(AC.rent,RENT),...over}),T=(over,b=RENT)=>()=>name('namer',A,Q(AC.rent,{...b,...over}));
  await refused(ok,o,{list:[()=>name('namer',A,[Q(AC.rent,RENT)]),BAD],member:[C({note:'x'}),BAD],no_account:[C({account_id:undefined}),BAD],account_text:[C({account_id:'5500'}),BAD],no_names:[C({names:undefined}),BAD],names_text:[C({names:'Rent'}),BAD],names_list:[C({names:['a','b','c']}),BAD],
    two_languages:[T({ENG_BNG:undefined}),BAD],a_fourth:[T({HI:'x'}),BAD],another_third:[T({ENG_BNG:undefined,HI:'x'}),BAD],a_number:[T({EN:5}),BAD],a_null:[T({BN:null}),BAD],
    no_revision:[C({expected_revision:undefined}),BAD],revision_text:[C({expected_revision:'0'}),BAD],revision_minus:[C({expected_revision:-1}),BAD],revision_part:[C({expected_revision:0.5}),BAD],key:[()=>name('namer',A,Q(AC.rent,RENT),'a key'),BAD],no_key:[()=>name('namer',A,Q(AC.rent,RENT),null),BAD]});
  for(const l of ['BN','EN','ENG_BNG'])await refused(ok,o,{['empty_'+l]:[T({[l]:''}),UNREAD],['blank_'+l]:[T({[l]:' \u00a0\u3000 '}),UNREAD],['long_'+l]:[T({[l]:'x'.repeat(81)}),UNREAD]});
  // what hides text, turns it round or shows nothing
  await refused(ok,o,{line:[T({EN:'a\nb'}),UNREAD],control:[T({EN:'a\u0085b'}),UNREAD],hidden:[T({EN:'re\u200bnt'}),UNREAD],turned:[T({EN:'\u202etner'}),UNREAD],isolate:[T({EN:'a\u2066b'}),UNREAD],mark:[T({EN:'\ufeffRent'}),UNREAD],soft:[T({EN:'re\u00adnt'}),UNREAD],
    line_sep:[T({EN:'a\u2028b'}),UNREAD],signs_only:[T({EN:'--- ...'}),UNREAD],dashes:[T({EN:'\u2014 \u2014'}),UNREAD],joiner_only:[T({BN:'\u200d'}),UNREAD]});
  o.snapshot=(await nw(()=>name('namer',A,Q(AC.rent,RENT),key('s'),{begin:f=>w.begin('ISOLATION LEVEL REPEATABLE READ',f)}))).out;ok(o.snapshot.startsWith('C1E03:'),'an older snapshot is refused');
  o.full=(await nw(()=>name('namer',A,Q(AC.e,N('ক'.repeat(80),'x'.repeat(80),'k'.repeat(80)))))).out;ok(o.full==='OK','80 characters are taken in every language');
});

await test('AN-05',async(o,ok)=>{
  const k=key('once'),q=Q(AC.rent,N('  দোকান   ভাড়া ',' Shop\u00a0 rent','Dokan bhara'));let v;const x=await nw(async()=>{v=await name('namer',A,q,k);});o.out=x.out;o.changed=x.changed;
  ok(x.out==='OK'&&v.replayed===false&&v.revision==='1'&&x.changed['fin.account_name']===1&&x.changed['ops.command_receipt']===1&&x.changed['ops.occurrence']===1&&Object.keys(x.changed).every(t=>['fin.account_name','ops.command_receipt','ops.occurrence','aud.audit_record','iam.scope_decision','iam.authority_decision'].includes(t)),'one name and nothing else ('+Object.keys(x.changed).join(',')+')');
  const [r]=await admin`SELECT x.id=${v.result_id} i, x.name_bn, x.name_en, x.name_eng_bng, x.predecessor_id p, c.id=${v.command_receipt_id} c, c.actor_id=${P.namer} who, c.scope_id=${EA.L} sc, (SELECT count(*)::int FROM aud.audit_record a WHERE a.subject_table='fin.account_name' AND a.subject_id=x.id AND a.actor_id=${P.namer} AND a.seq=${v.audit_seq}) au
    FROM fin.account_name x JOIN ops.command_receipt c ON c.id=x.command_receipt_id WHERE x.account_id=${AC.rent}`;o.row=r;
  ok(r.i&&r.name_bn==='দোকান ভাড়া'.normalize('NFC')&&r.name_en==='Shop rent'&&r.name_eng_bng==='Dokan bhara'&&r.p===null&&r.c&&r.who&&r.sc&&r.au===1,'the name in one form, its receipt and its audit say who');
  let z;const y=await nw(async()=>{z=await name('namer',A,Q(AC.rent,RENT),k);});ok(y.out==='OK'&&z.replayed&&z.result_id===v.result_id&&z.revision==='1'&&z.command_receipt_id===v.command_receipt_id&&z.audit_seq===v.audit_seq&&!y.changed['fin.account_name']&&!y.changed['ops.command_receipt'],'again with its key: the stored answer, however the spaces were typed');
  // the replay answers before anything is written, so no later check would refuse an old snapshot
  o.snapshot=(await nw(()=>name('namer',A,q,k,{begin:f=>w.begin('ISOLATION LEVEL REPEATABLE READ',f)}))).out;ok(o.snapshot.startsWith('C1E03:'),'an older snapshot is refused, also for a replay');
  await refused(ok,o,{key_other:[()=>name('namer',A,Q(AC.rent,POWER),k),'23505:idempotency_key_reused_with_different_payload'],key_person:[()=>name('second',A,q,k),'23505:idempotency_key_reused_by_another_actor'],stale:[()=>name('namer',A,Q(AC.rent,POWER)),STALE],ahead:[()=>name('namer',A,Q(AC.rent,POWER,2)),STALE],
    same:[()=>name('namer',A,Q(AC.rent,RENT,1)),'23514:account_name_unchanged'],same_spaced:[()=>name('second',A,Q(AC.rent,N('দোকান  ভাড়া','Shop rent ','Dokan bhara'),1)),'23514:account_name_unchanged']});
  const NEW=N('শোরুম ভাড়া','Shop rent','Showroom bhara'),v2=await name('second',A,Q(AC.rent,NEW,1));ok(v2.revision==='2'&&(await rows(AC.rent)).map(x=>x.r+x.name_eng_bng).join()==='1Dokan bhara,2Showroom bhara','a second name keeps the first; one language alone may change');
  const old=await name('namer',A,q,k);ok(old.replayed&&old.revision==='1','the first command still answers with its own revision');
  const row=(await list('namer',A,EA.E)).find(x=>x.account_id===AC.rent);o.read={...row,history:row.history.map(h=>[h.revision,h.ENG_BNG,h.named_by===P.namer?'namer':h.named_by===P.second?'second':'?',Boolean(h.named_at)])};
  ok(row.names.ENG_BNG==='Showroom bhara'&&row.names.EN==='Shop rent'&&Object.keys(row.names).sort().join()==='BN,EN,ENG_BNG'&&row.revision==='2'&&JSON.stringify(o.read.history)===JSON.stringify([[2,'Showroom bhara','second',true],[1,'Dokan bhara','namer',true]]),'the name in force, and those before it with person and moment');
  const [m]=await admin`SELECT (SELECT count(*)::int FROM fin.journal) j, (SELECT count(*)::int FROM fin.account WHERE id=${AC.rent} AND account_code='5500' AND version=1) a, (SELECT count(*)::int FROM pol.action_request) q`;ok(m.j===0&&m.a===1&&m.q===0,'no money, no change of the account, no request');
});

await test('AN-06',async(o,ok)=>{
  await name('namer',A,Q(AC.power,POWER));const F=N('অন্য ক','Other a','Onno ka'),T=(over,id=AC.car)=>()=>name('namer',A,Q(id,{...F,...over}));
  await refused(ok,o,{bn:[T({BN:'বিদ্যুৎ'}),USED],en:[T({EN:'Electricity'}),USED],eng_bng:[T({ENG_BNG:'Bidyut'}),USED],capitals:[T({EN:'ELECTRICITY'}),USED],spaces:[T({EN:'  Electricity '}),USED],joiner:[T({BN:'বিদ্\u200dযুৎ'}),USED],joiner_non:[T({BN:'বিদ্\u200cযুৎ'}),USED]});
  o.detail=await withDetail(T({EN:'Electricity'}));ok(o.detail===USED+' [account 5510]','the answer says which account has it');
  // ড় and য় are one letter each, and a keyboard writes them in two ways
  await name('namer',A,Q(AC.car,N('গা\u09dcি ভা\u09dcা ও ব্য\u09df','Transport','Gari bhara')));await refused(ok,o,{two_spellings:[T({BN:'গা\u09a1\u09bcি ভা\u09a1\u09bcা ও ব্য\u09af\u09bc'},AC.a),USED]});
  ok((await rows(AC.car))[0].name_bn==='গা\u09a1\u09bcি ভা\u09a1\u09bcা ও ব্য\u09af\u09bc','stored in one form');
  o.cross=(await nw(()=>name('namer',A,Q(AC.a,N('Transport','Gari bhara','Electricity'))))).out;ok(o.cross==='OK','the same word in another language is no clash');
  await name('second',A,Q(AC.power,N('বিদ্যুৎ বিল','Power bill','Bidyut bill'),1));o.free=(await nw(()=>name('namer',A,Q(AC.b,POWER)))).out;ok(o.free==='OK','a name that was given up is free again');
  await refused(ok,o,{back:[()=>name('second',A,Q(AC.power,POWER,2)),USED]});
  o.far=(await nw(()=>name('elsewhere',A,Q(AC.far,POWER)))).out;o.other=(await nw(()=>name('other',B,Q(AC.foreign,POWER)))).out;ok(o.far==='OK'&&o.other==='OK','another entity and another company have their own names');
  o.bangla=(await nw(()=>name('namer',A,Q(AC.power,N('র\u200d্যাক','Rack','Rack'),2)))).out;ok(o.bangla==='OK'&&(await rows(AC.power)).at(-1).name_bn==='র\u200d্যাক','the joiner that Bangla needs is kept as typed');
});

await test('AN-07',async(o,ok)=>{
  // one command holds its transaction open; the other waits for it, and then sees what it did
  const waits=async(hold,then)=>{const a=session(),b=session();let done=false,free,ready_;const gate=new Promise(r=>free=r),started=new Promise(r=>ready_=r);
    try{const first=a.begin(async tx=>{await hold({begin:f=>tx.savepoint(f)});ready_();await gate;}).then(()=>'OK',e=>{ready_();return fmt(e);});await started;const second=value(()=>then(b)).then(v=>{done=true;return typeof v==='string'?v:'OK';});await sleep(700);const early=done;free();return [early?'did not wait':'waited',await first,await second].join('|');}finally{await Promise.all([a.end(),b.end()]);}};
  o.one_account=await waits(s=>name('namer',A,Q(AC.c,N('গ এক','C one','Ga ek')),key('r'),s),s=>name('second',A,Q(AC.c,N('গ দুই','C two','Ga dui')),key('r'),s));ok(o.one_account==='waited|OK|'+STALE,'two names for one account: one, and the other is told that it changed');
  o.one_name=await waits(s=>name('namer',A,Q(AC.d,N('ঘ','D','Gha')),key('r'),s),s=>name('second',A,Q(AC.c,N('ঘ','D','Gha'),1),key('r'),s));ok(o.one_name==='waited|OK|'+USED,'one name for two accounts: the first has it');
  const k=key('same'),q=Q(AC.d,N('ঘ দুই','D two','Gha dui'),1),tw=[session(),session()];try{o.same=(await Promise.all(tw.map(c=>value(()=>name('namer',A,q,k,c)).then(v=>v.replayed===undefined?v:String(v.replayed))))).sort();}finally{await Promise.all(tw.map(c=>c.end()));}
  ok(o.same.join()==='false,true'&&(await rows(AC.d)).length===2,'the same command twice at once: one name');
});

await test('AN-08',async(o,ok)=>{
  const none=await account(A,EA,'5990'),all=await list('namer',A,EA.E),bare=all.find(x=>x.account_id===none);o.codes=all.map(x=>x.account_code);
  ok(all.length===9&&o.codes.join()===[...o.codes].sort().join()&&all.every(x=>x.account_kind==='EXPENSE'&&x.state==='ACTIVE')&&bare.names===null&&bare.revision==='0'&&bare.history.length===0,'every account of the entity, also one without a name');
  o.closed=[await refusal(()=>list('nob',A,EA.E)),await refusal(()=>list('elsewhere',A,EA.E)),await refusal(()=>list('root',A,EA.E)),await refusal(()=>list('other',A,EA.E)),await refusal(()=>list('namer',B,EB.E)),await refusal(()=>list('namer',A,EB.E)),await refusal(()=>list('namer',A,uuid()))];ok(o.closed.every(x=>x===AUTH),'nobody else, and nothing about what is not there');
  o.unbound=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.account_names(${S('namer')},${A.T}::uuid,${EA.E}::uuid)`));ok(o.unbound===UNBOUND,'an unbound subject');
  // the Owner of this synthetic workspace is not a member of it, so a member without this right takes that place in a rolled back transaction
  await as('nob',async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET bootstrap_principal_id=${P.nob} WHERE id=${A.T}`;await tx`SET LOCAL session_replication_role=origin`;
    o.owner=(await tx`SELECT * FROM api.account_names(${S('nob')},${A.T}::uuid,${EA.E}::uuid)`).length;throw ROLL;},admin).catch(e=>{if(e!==ROLL)throw e;});ok(o.owner===9,'the Owner reads them without a grant');
  // what a read of another lane gets, as the function owner with the company in its context
  const inner=(T,id)=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${T},true)`;await tx`SET LOCAL ROLE c10_definer`;return (await tx`SELECT api._account_names(${T}::uuid,${id}::uuid) n`)[0].n;});
  o.inner=[await inner(A.T,AC.rent),await inner(A.T,none),await inner(A.T,AC.foreign),await inner(B.T,AC.rent)];ok(o.inner[0]?.EN==='Shop rent'&&o.inner[0]?.ENG_BNG==='Showroom bhara'&&o.inner.slice(1).every(x=>x===null),'the name in force, and only of that company');
  const [c]=await admin`SELECT * FROM fin.account_name WHERE account_id=${AC.rent} AND revision=2`,fresh={account_id:none,revision:1,predecessor_id:null},raw=async(over,guard=false)=>{let x;await admin.begin(async tx=>{if(!guard)await tx`ALTER TABLE fin.account_name DISABLE TRIGGER guard_b04_producer`;
    x=await tx.savepoint(z=>z`INSERT INTO fin.account_name ${z({...c,id:uuid(),...over})}`).then(()=>'WRITTEN',e=>e.constraint_name??fmt(e));throw ROLL;}).catch(e=>{if(e!==ROLL)throw e;});return x;};
  const [f1]=await admin`SELECT id FROM ops.command_receipt r WHERE r.tenant_id=${A.T} AND NOT EXISTS (SELECT FROM fin.account_name x WHERE x.command_receipt_id=r.id) LIMIT 1`;o.spare=Boolean(f1);
  o.raw={guard:await raw({...fresh,command_receipt_id:uuid()},true),receipt:await raw(fresh),revision:await raw({command_receipt_id:uuid()}),successor:await raw({revision:3,command_receipt_id:uuid()}),chain:await raw({...fresh,revision:2,command_receipt_id:uuid()}),start:await raw({...fresh,predecessor_id:c.id,command_receipt_id:uuid()}),
    other_account:await raw({account_id:none,revision:2,predecessor_id:c.id,command_receipt_id:uuid()}),blank:await raw({...fresh,name_en:' ',command_receipt_id:uuid()}),spaced:await raw({...fresh,name_bn:'a  b',command_receipt_id:uuid()}),hidden:await raw({...fresh,name_eng_bng:'a\u200bb',command_receipt_id:uuid()}),nowhere:await raw({...fresh,account_id:uuid(),command_receipt_id:uuid()})};
  ok(o.raw.guard.startsWith('55000:HELD: ACCOUNT_NAME_PRODUCER_ONLY')&&o.raw.receipt==='acn_one_receipt'&&o.raw.revision==='acn_one_revision'&&o.raw.successor==='acn_one_successor'&&o.raw.chain==='acn_chain'&&o.raw.start==='acn_chain','one writer; one receipt, one revision, one successor, an unbroken chain');
  ok(/^acn_(one_successor|predecessor_fkey)$/.test(o.raw.other_account)&&[o.raw.blank,o.raw.spaced,o.raw.hidden].every(x=>x==='acn_text')&&/^acn_.*_fkey$/.test(o.raw.nowhere),'the chain of one account, readable text, a real account');
  o.keep=[await refusal(()=>admin`UPDATE fin.account_name SET name_en='x' WHERE id=${c.id}`),await refusal(()=>admin`DELETE FROM fin.account_name WHERE id=${c.id}`),await refusal(()=>as('namer',tx=>tx`SELECT * FROM fin.account_name`))];ok(o.keep.every(x=>x!=='OK'),'nothing changed, nothing removed, nothing read past the command');
});

notRun('AN-09','not built by this card',[
  'the names on the pages: every read that shows an account code asks api._account_names (C10-CONNECT, C10-PURCHASE, C10-SALES) and the pages show the name beside the code (C10-SCREENS)',
  'names for the accounts of the demo workspace: with the right SetAccountName on screen, or a demo seed (C10-FLOW)',
  'a name given together with a new account: with the chart of accounts of a real workspace, K-189 (2)']);
await finish('b04_an_postgres');
