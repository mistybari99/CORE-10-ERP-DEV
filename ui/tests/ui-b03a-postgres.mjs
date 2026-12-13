// UI slice B03-A (parties and roles, items, units and conversions, barcodes): UI-04 reads and the console route over the REAL 060/062
// writers. Real PostgreSQL, an ACTUAL restricted LOGIN role (member of c10_app_writer), SYNTHETIC data only. Units have no workspace
// writer (061: private genesis under the live synthetic marker only), so the suite publishes four synthetic units as FIXTURE setup, exactly
// as tests/b03-exit-postgres.mjs does; everything after that goes through the console route.
//   UD-01 parties: a RegisterParty holder reads the list; a member without it and a non-member are refused 42501; an organisation with one
//         role commits with a receipt, the same key replays it, the list shows it with the role in force; a malformed role is refused with
//         the rule named; a person, alias or contact is held before the database; nothing is written by a refusal.
//   UD-02 items and units: the item read lists the four units; an item on a unit commits (receipt with tracking UNKNOWN) and is listed with
//         its base unit; an unknown unit is refused with the rule named; a variant, alias or retirement is held before the database.
//   UD-03 conversions: a conversion commits and is listed with exact factors (no float) and "not in effect yet", then in effect after its
//         start; the same pair and start again is refused as a conflict with the rule named; a cross-dimension global rule is refused.
//   UD-04 barcodes: a barcode commits on the plain branch at the workspace root and is listed with its item; the same code for another item
//         is refused as a collision (nothing written); the scheme, pack and variant branches are held before the database.
// Usage: node ui/tests/ui-b03a-postgres.mjs <unix-socket-dir> <database>
import {uiHarness} from './lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('uda',['owner','staff','outsider'],{socketDir,database});
const {admin,w,census,delta,test,setup,finish,bearer,verify,key}=H;
const empty=d=>Object.keys(d).length===0;
const onlyDecisions=d=>Object.keys(d).every(t=>t==='iam.scope_decision');
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let ok=false;
try{
  const {A}=await setup({A:['owner','staff'],B:['outsider']});
  await H.normalMode();
  for(const a of ['RegisterParty','RegisterItem','PublishConversion','RegisterBarcode'])await A.grant('owner',a);
  const base={tenant_id:A.T,scope_id:A.R};
  const U={};
  for(const [c,d,p] of [['kg','MASS',3],['g','MASS',0],['pc','COUNT',0],['box','COUNT',0]])
    U[c]=(await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,${c},${d},${p}::integer) AS id`)[0].id;
  const held=async(op,reason,o)=>{const c=await census();const r=await call('owner',op,{...base,input:{},idempotency_key:key('h')});
    o[op]=r.body;return r.status===403&&r.body.code==='held'&&r.body.reason===reason&&empty(delta(c,await census()));};

  await test('UD-01',async(o,ok)=>{
    const c0=await census();
    const r=await call('owner','parties',base);o.first=r.body;
    ok(r.status===200&&Array.isArray(r.body.rows)&&r.body.rows.length===0,'holder reads an empty list');
    o.staff=(await call('staff','parties',base)).body;ok(o.staff?.code==='not_authorized','member without RegisterParty refused');
    o.outsider=(await call('outsider','parties',base)).body;ok(o.outsider?.code==='not_authorized','non-member refused');
    ok(empty(delta(c0,await census())),'reads write nothing');
    const input={party_name:'Synthetic Wholesaler',role_key:'supplier'},k=key('party');
    const p=await call('owner','register_party',{...base,input,idempotency_key:k});o.register=p.body;
    ok(p.status===200&&p.body.status==='COMMITTED'&&typeof p.body.receipt?.party_id==='string'&&p.body.receipt.role_ids?.length===1,'organisation committed with its role');
    const c1=await census();
    const again=await call('owner','register_party',{...base,input,idempotency_key:k});o.replay=again.body.status;
    ok(again.body.status==='REPLAYED'&&again.body.receipt?.party_id===p.body.receipt?.party_id,'same key replays');
    ok(onlyDecisions(delta(c1,await census())),'replay writes nothing but the decision record');
    const l=await call('owner','parties',base);const row=l.body.rows?.find(x=>x.id===p.body.receipt?.party_id);o.row=row;
    ok(row?.name==='Synthetic Wholesaler'&&row.party_kind==='ORGANIZATION'&&JSON.stringify(row.roles)==='["supplier"]'&&row.party_code?.startsWith('P-'),'listed with its role in force');
    const c2=await census();
    o.badRole=(await call('owner','register_party',{...base,input:{party_name:'Synthetic X',role_key:'Supplier'},idempotency_key:key('party')})).body;
    ok(o.badRole.code==='refused_invalid'&&o.badRole.reason==='party_request_invalid','malformed role refused, rule named');
    ok(onlyDecisions(delta(c2,await census())),'the refusal wrote nothing');
    for(const [op,r] of [['register_party_person','PARTY_KIND_HELD'],['register_party_alias','PARTY_ALIAS_HELD'],['register_party_contact','CONTACT_CONSENT_HELD'],
      ['publish_master_attribute','ATTRIBUTE_PUBLICATION_HELD']])ok(await held(op,r,o),`${op} held (${r}) before the database`);
  });

  let ITEM,ITEM2;
  await test('UD-02',async(o,ok)=>{
    const l=await call('owner','items',base);o.units=l.body.rows?.filter(x=>x.kind==='UNIT').map(x=>`${x.code}:${x.dimension}:${x.unit_precision}`).sort();
    ok(l.status===200&&JSON.stringify(o.units)==='["box:COUNT:0","g:MASS:0","kg:MASS:3","pc:COUNT:0"]','the four synthetic units are listed');
    o.staff=(await call('staff','items',base)).body;ok(o.staff?.code==='not_authorized','member without item authority refused');
    const r=await call('owner','register_item',{...base,input:{item_name:'Synthetic Rice 5kg',item_kind:'GOODS',base_uom_id:U.pc},idempotency_key:key('item')});o.item=r.body;
    ok(r.status===200&&r.body.status==='COMMITTED'&&r.body.receipt?.tracking_state==='UNKNOWN'&&r.body.receipt?.variant_id===null,'item committed; tracking UNKNOWN, no variant');
    ITEM=r.body.receipt?.item_id;
    ITEM2=(await call('owner','register_item',{...base,input:{item_name:'Synthetic Lentils',item_kind:'GOODS',base_uom_id:U.kg},idempotency_key:key('item')})).body.receipt?.item_id;
    const row=(await call('owner','items',base)).body.rows?.find(x=>x.kind==='ITEM'&&x.id===ITEM);o.row=row;
    ok(row?.label==='Synthetic Rice 5kg'&&row.base_unit==='pc'&&row.item_kind==='GOODS'&&row.code?.startsWith('I-'),'listed with its base unit');
    const c=await census();
    o.unknownUnit=(await call('owner','register_item',{...base,input:{item_name:'Synthetic Y',item_kind:'GOODS',base_uom_id:'00000000-0000-4000-8000-000000000000'},idempotency_key:key('item')})).body;
    ok(o.unknownUnit.code==='refused_invalid'&&o.unknownUnit.reason==='unit_unknown','unknown unit refused, rule named');
    ok(onlyDecisions(delta(c,await census())),'nothing written');
    for(const [op,r] of [['register_item_variant','VARIANT_BRANCH_HELD'],['register_item_alias','ITEM_ALIAS_HELD'],['retire_master_identity','RETIREMENT_EVIDENCE_PAIR_NOT_ADMITTED'],
      ['publish_unit','UNIT_REGISTRY_NOT_ADMITTED']])ok(await held(op,r,o),`${op} held (${r}) before the database`);
  });

  await test('UD-03',async(o,ok)=>{
    const start=new Date(Date.now()+1500).toISOString();
    const input={from_uom_id:U.box,to_uom_id:U.pc,numerator:'12',denominator:'1',rounding:'HALF_EVEN',effective_from:start};
    const r=await call('owner','publish_conversion',{...base,input,idempotency_key:key('conv')});o.publish=r.body;
    ok(r.status===200&&r.body.status==='COMMITTED'&&r.body.receipt?.state==='ACTIVE','conversion committed');
    const row0=(await call('owner','units',base)).body.rows?.find(x=>x.kind==='CONVERSION'&&x.id===r.body.receipt?.conversion_id);o.before=row0;
    ok(row0?.from_unit==='box'&&row0.to_unit==='pc'&&row0.numerator==='12'&&row0.denominator==='1'&&row0.in_effect===false,'listed: exact factors, not in effect yet');
    await sleep(1800);
    const row1=(await call('owner','units',base)).body.rows?.find(x=>x.kind==='CONVERSION'&&x.id===r.body.receipt?.conversion_id);o.after=row1?.in_effect;
    ok(row1?.in_effect===true,'in effect after its start');
    const c=await census();
    o.again=(await call('owner','publish_conversion',{...base,input:{...input,numerator:'10'},idempotency_key:key('conv')})).body;
    ok(o.again.code==='conflict'||o.again.code==='refused_invalid','same pair and start refused');
    ok(['conversion_exists','conversion_not_later'].includes(o.again.reason),'rule named');
    o.cross=(await call('owner','publish_conversion',{...base,input:{...input,from_uom_id:U.kg,to_uom_id:U.pc,effective_from:new Date(Date.now()+60_000).toISOString()},idempotency_key:key('conv')})).body;
    ok(o.cross.code==='refused_invalid'&&o.cross.reason==='conversion_dimension_mismatch','global rule across dimensions refused, rule named');
    ok(onlyDecisions(delta(c,await census())),'refusals wrote nothing');
  });

  await test('UD-04',async(o,ok)=>{
    const input={item_id:ITEM,code:'2000000000017',scheme:'EAN13'};
    const r=await call('owner','register_barcode',{...base,input,idempotency_key:key('bc')});o.register=r.body;
    ok(r.status===200&&r.body.status==='COMMITTED'&&r.body.receipt?.state==='ACTIVE','barcode committed');
    const row=(await call('owner','barcodes',base)).body.rows?.find(x=>x.kind==='BARCODE'&&x.id===r.body.receipt?.barcode_id);o.row=row;
    ok(row?.code==='2000000000017'&&row.scheme==='EAN13'&&row.item_id===ITEM&&row.item_label==='Synthetic Rice 5kg'&&row.scope_id===A.R,'listed with its item at the workspace root');
    const c=await census();
    o.collision=(await call('owner','register_barcode',{...base,input:{...input,item_id:ITEM2},idempotency_key:key('bc')})).body;
    ok(o.collision.code==='conflict'&&o.collision.reason==='barcode_collision','same code for another item: collision, rule named');
    ok(onlyDecisions(delta(c,await census())),'nothing written');
    for(const [op,r] of [['register_barcode_scheme','BARCODE_SCHEME_BRANCH_HELD'],['register_barcode_pack','BARCODE_PACK_BRANCH_HELD'],
      ['register_barcode_variant','BARCODE_VARIANT_BRANCH_HELD']])ok(await held(op,r,o),`${op} held (${r}) before the database`);
  });
  ok=true;
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+String(e?.stack??e)]};}
process.exitCode=(await finish('ui_b03a_postgres'))&&ok?0:1;
