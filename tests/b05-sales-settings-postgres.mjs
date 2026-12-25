// L2-sale, sales settings (migration 168 PLACEHOLDER; Center D-03, H-20.3, H-21.34), receipt key b05_sales_settings_postgres: the walk-in customer of a
// business and its choices about selling. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain.
//   SS-01  structure: the command and the read, the private helpers, K-1 SUPPORTED NONMONETARY and K-5; both tables: forced row security,
//          producer guard, append-only, both policies, every foreign key led by an index; the application has nothing on the schema.
//   SS-02  no live marker: a wrong request 23514, a right one is HELD; nothing written.
//   SS-03  the read before anything is set: revision 0 and the defaults; a sale would be HELD by name.
//   SS-04  the first revision: only the walk-in customer named, every other setting takes its default; one row, receipt, occurrence, audit row.
//   SS-05  a later revision changes what it names and keeps the rest, the list of places too; both ways of every option are stored and read.
//   SS-06  the walk-in customer: unknown, another tenant's, a supplier only, a role that has ended, of another entity; one per business.
//   SS-07  where a site sells from: unknown, of another site, of another business; the read shows the only location, the chosen one, or neither.
//   SS-08  revision rule, nothing-changed rule and every malformed member: 23514 with the member in DETAIL; nothing written.
//   SS-09  authorization before field refusal: unbound, no grant, another business only, unknown and foreign business: 42501.
//   SS-10  replay, changed payload, another actor; two calls at once with one key and with two keys.
//   SS-11  a change waits for a command that has read the settings, and the other way round.
//   SS-12  tenant isolation of rows and read; the owner's own insert and a change of history are refused.
// Usage: node tests/b05-sales-settings-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,UNBOUND,AUTH} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {salesFixtures,withDetail,empty,iso} from './b05-sales-fixtures.mjs';

const H=await harness('b05ss',['boss','boss2','seller','nob','other']),database=process.argv[4];
const {admin,P,S,key,as,unbound,nw,test,setup,finish}=H,F=salesFixtures(H,'b05ss');
const T4=['com.sales_setting','ops.command_receipt','ops.occurrence','aud.audit_record'],effect=c=>[...T4,'com.sales_setting_site'].filter(t=>c[t]).map(t=>t+':'+c[t]).join(),ONE=T4.map(t=>t+':1').join(),NONE='';
const INVALID='23514:sales_settings_request_invalid',MISSING='55000:HELD: SALES_SETTINGS_MISSING: the business has no sales settings yet; re-entry SetSalesSettings';
const worlds=await setup({a:['maker','boss','boss2','seller','nob','owner'],b:['other','owner']},{});
const A=worlds.a,B=worlds.b,set=F.settings;
const read=(who,X,b)=>as(who,tx=>tx`SELECT * FROM api.sales_settings(${S(who)},${X.T}::uuid,${b}::uuid)`).then(r=>r[0]);

await test('SS-01',async(o,ok)=>{
  for(const s of ['api.set_sales_settings(text,uuid,jsonb,text)','api.sales_settings(text,uuid,uuid)']){o[s]=await F.fn(s);ok(F.isPublic(o[s]),s+': definer-owned, pinned search_path, EXECUTE for the application writer only');}
  for(const s of ['api._sales_business_scope(uuid,uuid)','api._sales_reader(text,uuid,uuid,text[])','api._is_customer_of(uuid,uuid,uuid,timestamptz)','api._sales_setting_at_work(uuid,uuid)','api._has_effect_rule(uuid,text,timestamptz)','api._effect_rule(uuid,text,timestamptz)'])ok(F.isPrivate(await F.fn(s)),s+': private');
  o.k1=await F.k1('SetSalesSettings');ok(o.k1.s==='SUPPORTED'&&o.k1.sk==='NONMONETARY'&&o.k1.h==='set_sales_settings'&&!o.k1.f&&o.k1.k5==='MANDATORY:{set_sales_settings}','K-1 SUPPORTED NONMONETARY, no default grant, K-5 MANDATORY');
  for(const [t,n] of [['com.sales_setting',6],['com.sales_setting_site',3]]){const x=o[t]=await F.table(t);ok(x.good&&x.fks===n,t+': row security, guards, policies, indexes');}
  const [u]=await admin`SELECT has_schema_privilege('c10_app_writer','com','USAGE') OR has_schema_privilege('c10_app_reader','com','USAGE') a`;ok(!u.a,'the application has nothing on the schema');
});

await F.profileVersion();await A.grant('owner','CreateSite');await A.grant('owner','CreateLocation');await B.grant('other','CreateSite');await B.grant('other','CreateLocation');
const EA=await F.entity(A),EA2=await F.entity(A),EB=await F.entity(B);
const BA=await F.business(A,EA.E),BA2=await F.business(A,EA.E),BX=await F.business(A,EA2.E),BB=await F.business(B,EB.E);
const S1=await F.site(A,'owner',BA,'A one'),S2=await F.site(A,'owner',BA,'B two'),S3=await F.site(A,'owner',BA,'C none'),SX=await F.site(A,'owner',BA2),L1=await F.location(A,'owner',S1),L2=await F.location(A,'owner',S2),L2b=await F.location(A,'owner',S2),LX=await F.location(A,'owner',SX);
for(const b of [BA,BA2,BX])for(const k of ['boss','boss2'])await F.grantAt(A,k,'SetSalesSettings',b.scope);await F.grantAt(B,'other','SetSalesSettings',BB.scope);await F.grantAt(A,'nob','SetSalesSettings',BA2.scope);
await A.grant('boss','RegisterParty');await B.grant('other','RegisterParty');
const Q=(b,party,rev=0,over={})=>({business_id:b.id,expected_revision:rev,...(party?{walk_in_customer_id:party}:{}),...over});

await test('SS-02',async(o,ok)=>{
  ok(!(await admin`SELECT foundation.live_synthetic_marker() m`)[0].m,'the database is not armed yet');
  const a=await nw(()=>set('boss',A,{...Q(BA,uuid()),note:'x'}));o.shape=a.out;ok(a.out===INVALID&&empty(a.changed),'a wrong request: 23514');
  const b=await nw(()=>set('boss',A,Q(BA,uuid())));o.valid=b.out;ok(b.out==='55000:HELD: SYNTHETIC_MARKER_REQUIRED: sales settings are synthetic-only until the marker rule changes'&&effect(b.changed)===NONE,'no live marker: HELD, nothing written');
});
await provisionIsolation(admin,database);
const C1=await F.party('boss',A),C2=await F.party('boss',A),CX=await F.party('boss',A),CB=await F.party('other',B);

await test('SS-03',async(o,ok)=>{
  const r=o.read=await read('boss',A,BA.id);
  ok(r.setting_id===null&&r.revision==='0'&&r.walk_in_customer_id===null&&r.price_needs_second_person===false&&r.max_discount_percent==='0'&&r.customer_credit_allowed===false&&r.walk_in_unpaid_stops_next_sale===true&&r.cash_only_into_own_drawer===true,'revision 0 and the defaults');
  const x=await refusal(()=>F.inside(A.T,tx=>tx`SELECT api._sales_setting_at_work(${A.T}::uuid,${BA.id}::uuid)`));o.sale=x;ok(x===MISSING,'a sale finds no settings: HELD by name');
});

let V1;
await test('SS-04',async(o,ok)=>{
  const x=await nw(async()=>{V1=await set('boss',A,Q(BA,C1));});o.out=x.out;ok(x.out==='OK'&&effect(x.changed)===ONE,'one revision, one receipt, one occurrence, one audit row');
  const r=await read('boss',A,BA.id);ok(r.setting_id===V1.setting_id&&r.revision==='1'&&r.walk_in_customer_id===C1&&r.walk_in_customer_name==='Synthetic walk-in customer'&&r.max_discount_percent==='0'&&!r.price_needs_second_person&&!r.customer_credit_allowed&&r.walk_in_unpaid_stops_next_sale&&r.cash_only_into_own_drawer,'the defaults');
  const [c]=await admin`SELECT c.action_key a, c.state s, c.scope_id=${BA.scope} sc, c.actor_id p, c.effect_refs::text e, x.origin_id oi FROM ops.command_receipt c JOIN ops.occurrence x ON x.id=c.occurrence_id WHERE c.id=${V1.command_receipt_id}`;
  ok(c.a==='SetSalesSettings'&&c.s==='RECORDED'&&c.sc&&c.p===P.boss&&c.e==='[]'&&c.oi===V1.setting_id&&V1.revision==='1'&&V1.replayed===false,'the receipt is at the scope of the business');
  const au=await admin`SELECT seq::text s FROM aud.audit_record WHERE subject_id=${V1.setting_id}`;ok(au.length===1&&au[0].s===String(V1.audit_seq),'one audit row');
  const g=await F.inside(A.T,tx=>tx`SELECT (api._sales_setting_at_work(${A.T}::uuid,${BA.id}::uuid)).walk_in_customer_id c`);ok(g[0].c===C1,'a sale finds them');
});

await test('SS-05',async(o,ok)=>{
  await set('boss',A,Q(BA,null,1,{price_needs_second_person:true,max_discount_percent:'12.5',customer_credit_allowed:true,walk_in_unpaid_stops_next_sale:false,cash_only_into_own_drawer:false,sell_from:[{site_id:S2.id,location_id:L2b}]}));
  let r=await read('boss',A,BA.id);ok(r.revision==='2'&&r.walk_in_customer_id===C1&&r.price_needs_second_person&&r.max_discount_percent==='12.5'&&r.customer_credit_allowed&&!r.walk_in_unpaid_stops_next_sale&&!r.cash_only_into_own_drawer,'every option the other way, the customer kept');
  await set('boss2',A,Q(BA,null,2,{max_discount_percent:'100.00'}));r=o.read=await read('boss',A,BA.id);
  ok(r.revision==='3'&&r.max_discount_percent==='100'&&r.price_needs_second_person&&r.customer_credit_allowed&&!r.walk_in_unpaid_stops_next_sale&&!r.cash_only_into_own_drawer&&r.sell_from.find(x=>x.site_id===S2.id).location_id===L2b,'one member changed, the rest and the places kept');
  await set('boss',A,Q(BA,C2,3,{sell_from:[],price_needs_second_person:false,max_discount_percent:'0',customer_credit_allowed:false,walk_in_unpaid_stops_next_sale:true,cash_only_into_own_drawer:true}));r=await read('boss',A,BA.id);
  ok(r.revision==='4'&&r.walk_in_customer_id===C2&&!r.price_needs_second_person&&r.max_discount_percent==='0'&&!r.customer_credit_allowed&&r.walk_in_unpaid_stops_next_sale&&r.cash_only_into_own_drawer&&r.sell_from.every(x=>!x.chosen),'and back again; an empty list clears the places');
  const h=await admin`SELECT count(*)::int n, count(predecessor_id)::int p FROM com.sales_setting WHERE business_id=${BA.id}`;ok(h[0].n===4&&h[0].p===3,'four revisions, a chain');
});

await test('SS-06',async(o,ok)=>{
  const sup=await F.party('boss',A,[{role_key:'supplier'}]),ended=await F.party('boss',A);
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE mdm.party_role SET valid_from=now()-interval '2 days', valid_to=now()-interval '1 day' WHERE party_id=${ended}`;});
  const elsewhere=await F.party('boss',A);await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE mdm.party_role SET scope_id=${EA2.L} WHERE party_id=${elsewhere}`;});
  for(const [k,p,want] of [['unknown',uuid(),'23503:walk_in_customer_unknown'],['foreign',CB,'23503:walk_in_customer_unknown'],['supplier',sup,'23514:walk_in_customer_not_a_customer'],['ended',ended,'23514:walk_in_customer_not_a_customer'],
    ['other_entity',elsewhere,'23514:walk_in_customer_not_a_customer'],['of_another_business',C2,'23514:walk_in_customer_of_another_business']]){const x=await nw(()=>set('boss',A,Q(BA2,p)));o[k]=x.out;ok(x.out===want&&effect(x.changed)===NONE,k+': '+want);}
  const y=await nw(()=>set('boss',A,Q(BX,elsewhere)));o.own_entity=y.out;ok(y.out==='OK','a customer of the entity is a customer of its business');
  const z=await nw(()=>set('boss',A,Q(BA2,C1)));o.freed=z.out;ok(z.out==='OK','a party another business used before is free again');
  const n=await nw(()=>set('boss',A,Q(BA2,null,1,{max_discount_percent:'1'})));o.named_none=n.out;ok(n.out==='OK','the party is judged when it is named');
  // two businesses name one party at once: one of them is refused
  const r=await Promise.all([refusal(()=>set('boss',A,Q(BA,CX,4))),refusal(()=>set('boss2',A,Q(BA2,CX,2)))]);o.race=r.sort();ok(o.race.join()==='23514:walk_in_customer_of_another_business,OK','two at once: one party never serves two businesses');
});

await test('SS-07',async(o,ok)=>{
  let r=await read('boss',A,BA.id);const rev=Number(r.revision),at=(x,s)=>x.sell_from.find(y=>y.site_id===s.id);o.before=r.sell_from;
  ok(r.sell_from.length===3&&at(r,S1).location_id===L1&&!at(r,S1).chosen&&at(r,S2).location_id===null&&at(r,S2).locations===2&&at(r,S3).location_id===null&&at(r,S3).locations===0,'the only location by itself; two or none: neither');
  for(const [k,s,l] of [['unknown',S1.id,uuid()],['of_another_site',S1.id,L2],['of_another_business',SX.id,LX],['unknown_site',uuid(),L1]]){const x=await nw(()=>set('boss',A,Q(BA,null,rev,{sell_from:[{site_id:s,location_id:l}]})));o[k]=x.out;ok(x.out==='23503:sell_from_unknown'&&effect(x.changed)===NONE,k+': 23503');}
  const d=await withDetail(()=>set('boss',A,Q(BA,null,rev,{sell_from:[{site_id:S1.id,location_id:L1},{site_id:S2.id,location_id:L1}]})));ok(d==='23503:sell_from_unknown ['+S2.id+']','the site is named');
  await set('boss',A,Q(BA,null,rev,{sell_from:[{site_id:S2.id,location_id:L2}]}));r=await read('boss',A,BA.id);ok(at(r,S2).location_id===L2&&at(r,S2).chosen&&at(r,S1).location_id===L1,'the chosen one');
});

await test('SS-08',async(o,ok)=>{
  const rev=Number((await read('boss',A,BA.id)).revision),g=Q(BA,C1,rev);
  const cases={conflict:[Q(BA,C1,rev-1),'23514:sales_settings_revision_conflict'],future:[Q(BA,C1,rev+1),'23514:sales_settings_revision_conflict'],unchanged:[Q(BA,null,rev),'23514:sales_settings_unchanged'],
    same_places:[Q(BA,null,rev,{sell_from:[{site_id:S2.id,location_id:L2}],max_discount_percent:'0.00'}),'23514:sales_settings_unchanged']};
  for(const [k,[q,want]] of Object.entries(cases)){const x=await nw(()=>set('boss',A,q));o[k]=x.out;ok(x.out===want&&effect(x.changed)===NONE,k+': '+want);}
  const fresh=await F.business(A,EA.E);await F.grantAt(A,'boss','SetSalesSettings',fresh.scope);const x=await nw(()=>set('boss',A,Q(fresh,null)));o.first=x.out;ok(x.out==='23514:sales_settings_walk_in_required'&&effect(x.changed)===NONE,'the first revision names the customer');
  o.shape={};const bad=[['note',{note:'x'}],['expected_revision',{expected_revision:'1'}],['expected_revision',{expected_revision:-1}],['expected_revision',{expected_revision:1.5}],['walk_in_customer_id',{walk_in_customer_id:'me'}],['walk_in_customer_id',{walk_in_customer_id:null}],
    ['price_needs_second_person',{price_needs_second_person:'yes'}],['customer_credit_allowed',{customer_credit_allowed:1}],['walk_in_unpaid_stops_next_sale',{walk_in_unpaid_stops_next_sale:null}],['cash_only_into_own_drawer',{cash_only_into_own_drawer:'no'}],['max_discount_percent',{max_discount_percent:5}],['max_discount_percent',{max_discount_percent:'100.01'}],
    ['max_discount_percent',{max_discount_percent:'-1'}],['max_discount_percent',{max_discount_percent:'1.234'}],['max_discount_percent',{max_discount_percent:'05'}],['sell_from',{sell_from:{}}],['sell_from',{sell_from:['x']}],['sell_from',{sell_from:[{site_id:S1.id}]}],
    ['sell_from',{sell_from:[{site_id:S1.id,location_id:L1,x:1}]}],['sell_from',{sell_from:[{site_id:S1.id,location_id:L1},{site_id:S1.id,location_id:L1}]}]];
  let n=0;for(const [k,over] of bad){const d=await withDetail(()=>set('boss',A,{...g,...over}));o.shape[k+(++n)]=d;ok(d===INVALID+' ['+k+']',JSON.stringify(over)+': names '+k);}
  for(const q of [[],'x',{},{...g,business_id:'x'}]){const y=await nw(()=>set('boss',A,q));ok(y.out===INVALID&&empty(y.changed),'not a request: 23514');}
});

await test('SS-09',async(o,ok)=>{
  const wrong={business_id:BA.id,note:'x'};
  for(const [k,f,want] of [['unbound',()=>unbound(tx=>tx`SELECT * FROM api.set_sales_settings(${S('boss')},${A.T}::uuid,${tx.json(Q(BA,C1))},${key('u')})`),UNBOUND],['no_grant',()=>set('seller',A,wrong),AUTH],['other_business_only',()=>set('nob',A,wrong),AUTH],
    ['unknown_business',()=>set('boss',A,Q({id:uuid()},C1)),AUTH],['foreign_business',()=>set('boss',A,Q(BB,C1)),AUTH],['foreign_tenant',()=>set('other',A,Q(BA,C1)),AUTH],['read_no_grant',()=>read('seller',A,BA.id),AUTH],['read_foreign',()=>read('boss',A,BB.id),AUTH],
    ['read_other_business_only',()=>read('nob',A,BA.id),AUTH]]){const x=await nw(f);o[k]=x.out;ok(x.out===want&&empty(x.changed),k+': '+want);}
  const r=await refusal(()=>read('maker',A,BA.id));o.owner=r;ok(r==='OK','the tenant\'s owner reads without a grant (114)');const x=await nw(()=>set('maker',A,Q(BA,C1)));ok(x.out===AUTH&&empty(x.changed),'and writes only with one');
});

await test('SS-10',async(o,ok)=>{
  let rev=Number((await read('boss',A,BA.id)).revision);const k=key('once'),q=Q(BA,null,rev,{max_discount_percent:'5'}),v=await set('boss',A,q,k);rev++;
  const a=await nw(async()=>{const r=await set('boss',A,{...q,max_discount_percent:'5.00'},k);ok(r.replayed&&r.setting_id===v.setting_id&&String(r.audit_seq)===String(v.audit_seq)&&r.command_receipt_id===v.command_receipt_id,'the same request again: the stored result');});ok(a.out==='OK'&&effect(a.changed)===NONE,'the replay writes nothing');
  o.changed=await refusal(()=>set('boss',A,{...q,max_discount_percent:'6'},k));ok(o.changed==='23505:idempotency_key_reused_with_different_payload','another request under the key: 23505');
  o.actor=await refusal(()=>set('boss2',A,q,k));ok(o.actor==='23505:idempotency_key_reused_by_another_actor','another person under the key: 23505');
  const q2=Q(BA,null,rev,{max_discount_percent:'7'}),k2=key('race'),r=await Promise.all([1,2,3].map(()=>set('boss',A,q2,k2).then(x=>x.replayed?'replay':'set',fmt)));o.one_key=r.sort();ok(o.one_key.join()==='replay,replay,set','three at once with one key: one set, two replays');rev++;
  const z=await Promise.all(['8','9'].map(m=>refusal(()=>set('boss',A,Q(BA,null,rev,{max_discount_percent:m})))));o.two_keys=z.sort();ok(o.two_keys.join()==='23514:sales_settings_revision_conflict,OK','two at once with two keys: one revision');
});

await test('SS-11',async(o,ok)=>{
  const rev=Number((await read('boss',A,BA.id)).revision),s=F.session();let done=false,p;
  try{await s.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT api._sales_setting_at_work(${A.T}::uuid,${BA.id}::uuid)`;
      p=set('boss',A,Q(BA,null,rev,{max_discount_percent:'20'})).then(()=>{done=true;});o.waits=await F.waiting();ok(o.waits&&!done,'the change waits for the command that has read them');});
    await p;ok(done,'and goes on when it is finished');
    const free=await refusal(()=>s.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT api._sales_setting_at_work(${A.T}::uuid,${BA.id}::uuid)`;await set('boss2',A,Q(BA2,null,Number((await read('boss',A,BA2.id)).revision),{max_discount_percent:'33'}));}));
    o.other_business=free;ok(free==='OK','another business does not wait');}finally{await s.end();}
});

await test('SS-12',async(o,ok)=>{
  await set('other',B,Q(BB,CB));const r=await read('other',B,BB.id);ok(r.revision==='1'&&r.walk_in_customer_id===CB,'the other tenant has its own');
  const seen=await F.inside(B.T,tx=>tx`SELECT count(*)::int n FROM com.sales_setting`);ok(seen[0].n===1,'and sees only its own');
  const copy=tx=>tx`INSERT INTO com.sales_setting SELECT ${uuid()}::uuid,tenant_id,version,created_at,updated_at,business_id,revision+100,walk_in_customer_id,price_needs_second_person,max_discount_percent,customer_credit_allowed,walk_in_unpaid_stops_next_sale,cash_only_into_own_drawer,id,command_receipt_id,synthetic_marker_id FROM com.sales_setting WHERE id=${V1.setting_id}`;
  o.direct=await refusal(()=>admin.begin(copy));ok(o.direct.startsWith('55000:HELD: com.sales_setting is produced only by its B05 command'),'the database owner\'s own insert is refused');
  for(const t of ['com.sales_setting','com.sales_setting_site'])for(const s of [`UPDATE ${t} SET id=id`,`DELETE FROM ${t}`,`TRUNCATE ${t} CASCADE`]){const x=await refusal(()=>admin.begin(tx=>tx.unsafe(s)));o[s]=x;ok(x!=='OK',s+': refused');}
  o.app=await refusal(()=>H.w`SELECT count(*) FROM com.sales_setting`);ok(o.app.startsWith('42501'),'the application reads no table');
});
await finish('b05_sales_settings_postgres');
