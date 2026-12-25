// Shared SYNTHETIC fixtures of the L2-sale suites (tests/b05-sales-settings, -price-list, -counter-sale, -cash-tender: *-postgres.mjs). Not a
// suite: it runs nothing by itself. It is the b04-eng-issue shape in one place: what an admitted command can make is made by that command
// (parties, items, conversions, profiles, account roles, sales settings, price lists); legal entity, business, site, location, fiscal period,
// account, unit and the valuation method are direct synthetic rows or the synthetic publishers, disclosed here as in the suites it follows.
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {uuid,fmt} from './lib-b04.mjs';
import {decideFor} from './lib-settings-flow.mjs';

export const sleep=ms=>new Promise(r=>setTimeout(r,ms)),sha=s=>createHash('sha256').update(s).digest('hex'),empty=c=>Object.keys(c).length===0;
export const iso=(ms=0)=>new Date(Date.now()+ms).toISOString();
export const withDetail=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
export const CFG='{"search_path=pg_catalog, pg_temp"}';
const one=r=>r[0],FROM=new Date('2025-01-01T00:00:00Z');

export function salesFixtures(H,tag){
  const {admin,w,P,S,key,as}=H,[, , , socketDir, database]=process.argv;
  const session=()=>postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
  const until=async(f,ms=8000)=>{const t=Date.now();while(Date.now()-t<ms){if(await f())return true;await sleep(50);}return false;};
  // is a backend waiting for an advisory lock of this database
  const waiting=()=>until(async()=>(await admin`SELECT count(*)::int n FROM pg_locks l WHERE l.locktype='advisory' AND NOT l.granted AND l.database=(SELECT oid FROM pg_database WHERE datname=current_database())`)[0].n>0);
  // K-158 (1): a chain that has the default approval route serves a tenant without a setting
  const hasDefaultRoute=async()=>(await admin`SELECT to_regprocedure('pol.default_route_applies(uuid,text)') IS NOT NULL AS a`)[0].a;
  // The adopted setting of an action is not in force while f runs: its policy version ends by hand, inside this throwaway database, and is put back
  const outOfForce=async(X,action,f)=>{const [v]=await admin`SELECT x.policy_version_id p, pv.effective_to::text t FROM pol.effective_approval_settings(${X.T}::uuid,${X.R}::uuid,${action},clock_timestamp()) x JOIN pol.policy_version pv ON pv.id=x.policy_version_id`;
    const end=t=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE pol.policy_version SET effective_to=${t}::timestamptz WHERE id=${v.p}`;});
    await end(new Date(Date.now()-1000).toISOString());
    try{const [r]=await admin`SELECT count(*)::int n, (SELECT count(*)::int FROM pol.settings_adoption a WHERE a.tenant_id=${X.T} AND a.action_key=${action}) adopted FROM pol.effective_approval_settings(${X.T}::uuid,${X.R}::uuid,${action},clock_timestamp())`;
      return {ended:r.n===0&&r.adopted>0,out:await f()};}finally{await end(v.t);}};
  const PROFILE=uuid();
  const profileVersion=()=>admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${tag+'-'+PROFILE.slice(0,8)},
    ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
      parameters:{profile_key:tag+'-'+PROFILE.slice(0,8),required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
  const entity=async(X,currency='XTS')=>{const E=uuid(),L=uuid();
    await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
      VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,${currency},'ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '600 days')`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${L},${X.T},'ENTITY',${E},now()-interval '600 days')`;return {E,L};};
  const business=async(X,E,name='Synthetic business')=>{const Bz=uuid(),SC=uuid();
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${Bz},${X.T},1,now(),now(),${name},${PROFILE},'ACTIVE',${'setup-'+tag+'-'+Bz.slice(0,8)})`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${uuid()},${X.T},1,now(),now(),${Bz},${E},${FROM},NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${SC},${X.T},'BUSINESS',${E},${Bz},${FROM},NULL)`;});
    return {id:Bz,scope:SC,E};};
  const site=async(X,who,Bz,name='Synthetic shop')=>{const SI=uuid(),SC=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');
    await admin`INSERT INTO org.site (id,tenant_id,version,created_at,updated_at,business_id,site_code,name,site_kind,state,effective_from,actor_id,authority_decision_id,idempotency_key,payload_hash)
      VALUES (${SI},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${Bz.id},${tag+'-'+SI.slice(0,8)},${name},'SHOP','ACTIVE',now()-interval '10 minutes',${P[who]},${d},${'k-'+tag+'-'+SI.slice(0,8)},${'0'.repeat(64)})`;
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,valid_from,valid_to) VALUES (${SC},${X.T},'SITE',${Bz.E},${Bz.id},${SI},now()-interval '10 minutes',NULL)`;return {id:SI,scope:SC,B:Bz.id};};
  const location=async(X,who,SI)=>{const L=uuid(),O=uuid(),d=await decideFor(admin,X,P)(who,'CreateLocation');
    await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${X.T},1,now(),now(),'org.location',${O},${'0'.repeat(64)},${P[who]},now(),now(),'RECORDED')`;
    await admin`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
      VALUES (${L},${X.T},1,now()-interval '10 minutes',now()-interval '10 minutes',${SI.id},${'L-'+L.slice(0,8)},'STORE','ACTIVE',NULL,now()-interval '10 minutes',${P[who]},${d},${O})`;return L;};
  const grantAt=(X,who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${uuid()},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;
  const party=(who,X,roles=[{role_key:'customer'}],name='Synthetic walk-in customer')=>as(who,tx=>tx`SELECT * FROM api.register_party(${S(who)},${X.T}::uuid,${tx.json({party_name:name,party_kind:'ORGANIZATION',roles:roles.map(r=>({scope_id:X.R,...r}))})},${key('party')})`).then(r=>r[0].party_id);
  const unit=(X,c,d,p)=>admin`SELECT api._publish_synthetic_unit(${X.T}::uuid,${c},${d},${p}::integer) AS id`.then(r=>r[0].id);
  const item=(who,X,name,uom)=>as(who,tx=>tx`SELECT * FROM api.register_item(${S(who)},${X.T}::uuid,${tx.json({item_name:name,item_kind:'GOODS',base_uom_id:uom})},${key('i')})`).then(r=>r[0].item_id);
  const conv=(who,X,from,to,n,d,over={})=>as(who,tx=>tx`SELECT * FROM api.publish_conversion(${S(who)},${X.T}::uuid,${tx.json({from_uom_id:from,to_uom_id:to,numerator:n,denominator:d,rounding:'HALF_EVEN',effective_from:iso(-1000),...over})},${key('c')})`);
  // SetBusinessItemProfile is HELD at birth (115); it is promoted inside this throwaway database only
  const profilesOn=async()=>{const [{n,s}]=await admin`SELECT handler_migration n, state s FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    if(s==='HELD')await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'999')`;};
  const setProfile=(who,X,q)=>as(who,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(who)},${X.T}::uuid,${tx.json(q)},${key('p')})`);
  const profile=(who,X,b,it,uom,over={})=>setProfile(who,X,{business_id:b.id,item_id:it,expected_revision:0,effective_from:iso(300),roles:['SELLABLE'],can_buy:true,can_sell:true,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,
    accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:uom,purchase_uom_id:uom,sales_uom_id:uom,...over});
  const period=async(X,E,months=[0])=>{const n=new Date(),d=(k,z)=>new Date(Date.UTC(n.getUTCFullYear(),n.getUTCMonth()+k,z)).toISOString().slice(0,10);
    for(const k of months)await admin`SELECT api._publish_synthetic_fiscal_period(${X.T}::uuid,${E.E}::uuid,${d(k,1)}::date,${d(k+1,0)}::date)`;};
  const account=(X,E,code,kind='ASSET',cur=null)=>admin`SELECT api._publish_synthetic_account(${X.T}::uuid,${E.E}::uuid,${code},${kind},${cur}::text) AS id`.then(r=>r[0].id);
  const role=(who,X,E,role_key,account_id,over={})=>as(who,tx=>tx`SELECT * FROM api.set_account_role(${S(who)},${X.T}::uuid,${tx.json({entity_id:E.E,role_key,account_id,expected_revision:0,effective_from:iso(-1000),...over})},${key('role')})`);
  const method=async(X,version='moving-average/1',from='2025-01-01T00:00:00Z')=>{const id=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
      VALUES (${id},${X.T},'method_version_ref',${version},${X.R},'v1',${uuid()},${'d'.repeat(64)},${uuid()},${from},NULL)`;});return id;};
  const stockIn=async(X,{E,B,loc,inv,eq,uom,policy,method:m,item:it,qty,value,...over})=>{const id=uuid();
    await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${X.T},1,now(),now(),'inv.movement',${id},${'0'.repeat(64)},${P.maker},now(),now(),'RECORDED')`;
    return (await admin`SELECT api._post_stock_movement(${X.T}::uuid,${id}::uuid,'m1',${policy}::uuid,now(),${admin.json({direction:'RECEIPT',entity_id:E.E,business_id:B.id,location_id:loc,item_id:it,qty:String(qty),uom_id:uom,inventory_account_id:inv,
      offset_account_id:eq,method_version_ref:m,value:String(value),...over})}::jsonb,NULL::uuid) AS id`)[0].id;};
  // ---- the commands of the lane
  const command=fn=>(who,X,q,ik=key(fn.slice(0,6)),conn=w)=>as(who,tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[S(who),X.T,tx.json(q),ik]).then(one),conn);
  const settings=command('set_sales_settings'),prepare=command('prepare_price_list'),approve=command('approve_price');
  const sell=command('commit_order'),tender=command('record_cash_tender'),cancel=command('cancel_order'),refund=command('record_verified_refund'),accept=command('accept_return'),useAdvance=command('allocate_open_item');
  // C-268 needs an approval of exactly this request: the server says what is asked (ui_b04_effect_basis), other people vote until it is approved
  const askReturn=async(who,X,q)=>{const action=q.refund_id?'RecordVerifiedRefund':q.return_lines?'AcceptReturn':'CancelOrder';   // the rest of an advance (176) is asked for in the same way
    const b=await as(who,tx=>tx`SELECT * FROM api.ui_b04_effect_basis(${S(who)},${X.T}::uuid,${X.R}::uuid,${action},${tx.json(q)})`.then(one));
    return as(who,tx=>tx`SELECT * FROM api.request_effect_approval(${S(who)},${X.T}::uuid,${X.R}::uuid,${action},${b.amount},${b.currency},${b.effect_digest},${iso(864e5)}::timestamptz,NULL)`.then(one)).then(r=>r.request_id);};
  const vote=(who,X,id,d='APPROVE')=>as(who,tx=>tx`SELECT * FROM api.cast_review(${S(who)},${X.T}::uuid,${id}::uuid,${d},'synthetic independent review')`.then(one));
  const approveReturn=async(who,X,q,voters=['rev1','rev2'])=>{const id=await askReturn(who,X,q);for(const v of voters)if((await vote(v,X,id)).request_state==='APPROVED')break;return id;};
  const takeBack=async(who,X,q,voters)=>{await approveReturn(who,X,q,voters);return cancel(who,X,q);};
  const takePart=async(who,X,q,voters)=>{await approveReturn(who,X,q,voters);return accept(who,X,q);};   // some of the goods (169), a whole sale above (165)
  const timezone=async(X,who,Bz,tz='Asia/Dhaka')=>{const O=uuid(),d=await decideFor(admin,X,P)(who,'CreateSite');await admin.begin(async tx=>{
    await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${X.T},1,now(),now(),'org.locale_policy',${O},${'0'.repeat(64)},${P[who]},now(),now(),'RECORDED')`;
    await tx`INSERT INTO org.locale_policy (id,tenant_id,occurrence_id,version,created_at,state,scope_id,business_id,entity_id,locale,timezone,currency,jurisdiction,effective_from,review_id,language_profile_key,language_resource_manifest_digest,
        terminology_bundle_digest,fallback_profile_keys,change_mode,prior_id,actor_id,authority_decision_id)
      SELECT ${uuid()},${X.T},${O},1,now(),'EFFECTIVE',${Bz.scope},${Bz.id},${Bz.E},p.formatter,${tz},'XTS','XX',${FROM},NULL,p.profile_key,p.manifest_digest,p.terminology_bundle_digest,p.fallback_profile_keys,
        'BOOTSTRAP',NULL,${P[who]},${d} FROM org.language_profile p ORDER BY p.profile_key LIMIT 1`;});};
  const lot=(X,item_id,code,expiry=null)=>inside(X.T,async tx=>{const id=uuid();await tx`INSERT INTO inv.stock_lot (id,tenant_id,version,created_at,updated_at,item_id,lot_code,expiry_date,state) VALUES (${id},${X.T},1,now(),now(),${item_id},${code},${expiry},'ACTIVE')`;return id;});
  const occurrence=async(X,ns='pay.cash_shift')=>{const id=uuid();await admin`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${id},${X.T},1,now(),now(),${ns},${id},${'0'.repeat(64)},${P.maker},now(),now(),'RECORDED')`;return id;};
  const proofs=new Map();   // one synthetic counting sheet per tenant stands under every shift event
  const proof=async X=>{if(!proofs.has(X.T))proofs.set(X.T,(await H.seedEvidence(X.T,X.R,X.vf,{key:'sheet-'+uuid().slice(0,8),body:JSON.stringify({synthetic_cash_count:uuid()})})).artifact);return proofs.get(X.T);};
  // the private shift engine (156); its public command belongs to C10-PURCHASE
  const shiftAct=async(X,s,who,action,{by=who,amount='0',basis={}}={})=>(await admin`SELECT api._record_cash_shift_action(${X.T}::uuid,${await occurrence(X)}::uuid,${P[by]}::uuid,${admin.json({site_id:s.id,custodian_id:P[who],action,actual_at:iso(-1),
    ...(['OPEN','CLOSE'].includes(action)?{counted_amount:amount}:{}),currency:'XTS',evidence_id:await proof(X)})}::jsonb,${admin.json(basis)}::jsonb) r`)[0].r;
  // K-155 (4): a cashier who opens with another amount than their own last count is held until another person releases the drawer by its id
  const openShift=async(X,s,who,cash,amount='100')=>{const r=await shiftAct(X,s,who,'OPEN',{amount,basis:{cash_ledger_account_id:cash}});
    if(r.state==='HELD')await shiftAct(X,s,who,'RELEASE',{by:'owner',basis:{cash_shift_id:r.cash_shift_id}});return r.cash_shift_id;};
  const position=(X,id)=>inside(X.T,tx=>tx`SELECT api._cash_shift_position(${X.T}::uuid,${id}::uuid) r`).then(r=>r[0].r);
  const owed=(X,item)=>inside(X.T,tx=>tx`SELECT trim_scale(api._order_unpaid(${X.T}::uuid,${item}::uuid))::text r`).then(r=>r[0].r);
  const balance=async(acct,s=null)=>(await admin`SELECT trim_scale(coalesce(sum(debit_base-credit_base),0))::text b FROM fin.journal_line WHERE account_id=${acct} AND (${s}::uuid IS NULL OR site_id=${s})`)[0].b;
  const onHand=async(it,loc)=>(await admin`SELECT trim_scale(coalesce(sum(CASE WHEN m.to_account_id=a.id THEN m.qty ELSE -m.qty END),0))::text q FROM inv.stock_account a JOIN inv.movement m ON a.id IN (m.to_account_id,m.from_account_id) WHERE a.item_id=${it} AND a.location_id=${loc}`)[0].q;
  // one business that can sell: accounts and roles, one shop with one shelf, goods on it, a walk-in customer, a price list in force
  const shop=async(X,{boss,owner,policy,name='Synthetic sweets',entity:E0,code='10',tz='Asia/Dhaka'})=>{const E=E0??await entity(X);if(!E0){await period(X,E,[-1,0,1]);await grantAt(X,boss,'SetAccountRole',E.L);}
    const Bz=await business(X,E.E,name),s=await site(X,owner,Bz),loc=await location(X,owner,s);if(tz)await timezone(X,owner,Bz,tz);
    for(const a of ['SetSalesSettings','PreparePriceList','ApprovePrice','SetBusinessItemProfile'])await grantAt(X,boss,a,Bz.scope);
    const a={};for(const [k,c,kind] of [['CASH','00','ASSET'],['INVENTORY','10','ASSET'],['CUSTOMER_RECEIVABLE','20','ASSET'],['EQUITY','30','EQUITY'],['SALES_REVENUE','40','INCOME'],['SALES_DISCOUNT','45','EXPENSE'],['COST_OF_GOODS','50','EXPENSE'],['CASH2','01','ASSET']])a[k]=await account(X,E,code+c,kind);
    for(const k of ['COST_OF_GOODS','CUSTOMER_RECEIVABLE','SALES_REVENUE','SALES_DISCOUNT'])await role(boss,X,E,k,a[k],{business_id:Bz.id,effective_from:iso(300)});await sleep(400);   // a role of one business never starts in the past
    const walkIn=await party(boss,X);await settings(boss,X,{business_id:Bz.id,expected_revision:0,walk_in_customer_id:walkIn});
    const x={E,B:Bz,S:s,L:loc,a,walkIn,policy,m:X.method??=await method(X),rev:0,price:null};
    x.stock=(it,uom,qty,value,over={})=>stockIn(X,{E,B:Bz,loc,inv:a.INVENTORY,eq:a.EQUITY,uom,policy,method:x.m,item:it,qty,value,...over});
    x.publish=async(ls,over={})=>{const d=await prepare(boss,X,{scope_id:Bz.scope,expected_revision:x.rev,lines:ls.map(([item_id,uom_id,unit_price])=>({item_id,uom_id,unit_price}))});
      await approve(boss,X,{scope_id:Bz.scope,price_rule_id:d.price_rule_id,proof_id:d.proof_id,effective_from:iso(x.rev?150:-1000),...over});x.rev++;x.price=d.price_rule_id;await sleep(200);return d.price_rule_id;};
    x.set=(over,who=boss)=>admin`SELECT max(revision)::int n FROM com.sales_setting WHERE business_id=${Bz.id}`.then(([{n}])=>settings(who,X,{business_id:Bz.id,expected_revision:n,...over}));
    x.order=(shift,ls,over={})=>({customer_id:x.walkIn,price_version_id:x.price,cash_shift_id:shift,currency:'XTS',channel:'COUNTER',delivery_method:'HAND_OVER',
      order_lines:ls.map(([item_id,uom_id,qty,requested_price],i)=>({line_key:'l'+(i+1),item_id,uom_id,qty:String(qty),...(requested_price===undefined?{}:{requested_price})})),...over});
    return x;};
  // ---- structure checks used by every suite
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  const isPublic=c=>c.def&&c.owner==='c10_definer'&&c.cfg===CFG&&c.app&&!c.reader&&!c.pub,isPrivate=c=>!c.def&&c.owner==='c10_definer'&&c.cfg===CFG&&!c.app&&!c.reader&&!c.pub;
  const table=async (t,more=[])=>{const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins,
      has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege('c10_definer',c.oid,'UPDATE') upd,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT') OR has_any_column_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE') app,
      (SELECT array_agg(t.tgname::text||':'||t.tgenabled::text ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) trg,
      (SELECT array_agg(p.polname::text||':'||pg_get_userbyid(p.polroles[1])||':'||(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%')::text ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid) pol,
      (SELECT array_agg(k.conname::text) FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f' AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.oid
        AND ((i.indkey::int2[])[0:array_length(k.conkey,1)-1] @> k.conkey))) unindexed, (SELECT count(*)::int FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f') fks
    FROM pg_class c WHERE c.oid=${t}::regclass`;
    return {...x,good:x.rls&&x.ins&&!x.upd&&!x.app&&x.trg.join()===['guard_com_producer:O','preserve_history:O',...more].sort().join()&&x.pol.join()==='c10_definer_insert:c10_definer:true,c10_definer_select:c10_definer:true'&&x.unindexed===null};};
  const k1=async a=>one(await admin`SELECT g.subject_kind sk, g.handler h, g.state s, g.first_owner_default f, (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5
    FROM iam.grantable_action g WHERE g.action_key=${a}`);
  const inside=(T,f)=>admin.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${T},true)`;await tx`SET LOCAL ROLE c10_definer`;return f(tx);});
  // The items of H-21.5 a B05 card owes (b05/design/contracts.json): each is proved by the cases of the suite named beside it, all of them PASS.
  const integrity=async map=>{for(const [id,cases] of Object.entries(map))await H.test(id,async(o,ok)=>{o.proved_by=cases;ok(cases.length>0,'no case named');for(const c of cases)ok(H.OUT[c]?.status==='PASS',c+' did not pass');});};
  return {hasDefaultRoute,outOfForce,integrity,session,until,waiting,profileVersion,entity,business,site,location,grantAt,party,unit,item,conv,profilesOn,setProfile,profile,period,account,role,method,stockIn,sell,tender,cancel,refund,useAdvance,askReturn,vote,approveReturn,takeBack,accept,takePart,timezone,lot,occurrence,proof,shiftAct,openShift,position,owed,balance,onHand,shop,command,settings,prepare,approve,fn,isPublic,isPrivate,table,k1,inside};
}
