// The three tenant links of 202_b04_tenant_links.sql (N-195, card #140; K-081, K-115, K-122): another tenant's conversion or journal line is refused by
// the database itself, whoever writes. SYNTHETIC data only, a throwaway database; every row is rolled back.
// Usage: node tests/b04-eng-tenant-links-postgres.mjs local <unix-socket-dir> <database>
import postgres from 'postgres';
import {randomUUID as uuid} from 'node:crypto';
const [mode,host,database]=process.argv.slice(2);
if(mode!=='local'||!host||!database)throw new Error('usage: local <socket-dir> <database>');
const sql=postgres({host,user:'postgres',database,max:2,onnotice:()=>{}});
const out={};
const test=async(id,f)=>{const observed={},failed=[];try{await f(observed,(c,l)=>{if(!c)failed.push(l);});}catch(e){failed.push('exception: '+(e.code?`${e.code}:`:'')+e.message);}
  out[id]={status:failed.length?'FAIL':'PASS',observed,...(failed.length?{failed}:{})};};

// the three links themselves, with real rows: another tenant's parent is refused by the key, the own tenant's is accepted
await test('TNL-01',async(o,ok)=>{
  const ROLL=new Error('rollback'),A=uuid(),B=uuid();
  const FRESH=new Set(['invoice_line_id','receipt_line_id','return_id','movement_ref']);      // each attempt is a row of its own, so no unique key answers first
  const BASE=uuid(),NONE={'pur.invoice_receipt_allocation':'OK','pur.supplier_return_line':'OK'};      // 143 and 256: no conversion exactly in the base unit; the third must name one
  const CASES=[
    ['pur.invoice_receipt_allocation','conversion_version_ref','mdm.conversion',{invoice_line_id:uuid(),receipt_line_id:uuid(),base_qty:'1',base_uom_id:BASE,uom_id:uuid(),occurrence_id:uuid()}],
    ['pur.supplier_return_line','conversion_version_ref','mdm.conversion',{return_id:uuid(),receipt_line_id:uuid(),qty:'1',unit_id:uuid(),line_no:1,movement_ref:uuid(),base_qty:'1',base_uom_id:BASE,value:'1'}],
    ['fin.period_allocation_schedule','source_basis_id','fin.journal_line',{entity_id:uuid(),schedule_version:1,currency:'XTS',approved_amount:'1',method_version_id:uuid(),basis_digest:'a'.repeat(64),review_id:uuid()}],
  ];
  for(const [t,col,parent,row] of CASES){const n=t.split('.')[1],r={};
    try{await sql.begin(async tx=>{
      // only this key is in question: the physical hold, the other keys and the triggers are set aside in a transaction that is rolled back
      await tx.unsafe(`ALTER TABLE ${t} DROP CONSTRAINT IF EXISTS ${n}_unadmitted`);
      for(const {c} of await tx`SELECT conname c FROM pg_constraint WHERE conrelid=${t}::regclass AND contype='f' AND NOT (conkey @> ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=${t}::regclass AND attname=${col})])`)
        await tx.unsafe(`ALTER TABLE ${t} DROP CONSTRAINT "${c}"`);
      await tx.unsafe(`ALTER TABLE ${t} DISABLE TRIGGER USER`);
      const p={A:uuid(),B:uuid()};
      const req=await tx`SELECT a.attname::text c, format_type(a.atttypid,a.atttypmod) ty FROM pg_attribute a WHERE a.attrelid=${parent}::regclass AND a.attnum>0 AND NOT a.attisdropped AND a.attnotnull AND NOT a.atthasdef AND a.attname NOT IN ('id','tenant_id')`;
      for(const {c} of await tx`SELECT conname c FROM pg_constraint WHERE conrelid=${parent}::regclass AND contype='c'`)await tx.unsafe(`ALTER TABLE ${parent} DROP CONSTRAINT "${c}"`);
      await tx`SET LOCAL session_replication_role=replica`;
      const val=ty=>ty==='uuid'?'gen_random_uuid()':/^(numeric|bigint|integer|smallint)/.test(ty)?'1':/^timestamp|^date/.test(ty)?'now()':ty==='boolean'?'false':/^char/.test(ty)?"repeat('a',1)":ty==='jsonb'?"'{}'":"'x'";
      for(const [k,T] of [['A',A],['B',B]])await tx.unsafe(`INSERT INTO ${parent} (id,tenant_id${req.map(q=>','+q.c).join('')}) VALUES ('${p[k]}','${T}'${req.map(q=>','+val(q.ty)).join('')})`);
      await tx`SET LOCAL session_replication_role=origin`;
      const put=async(ref,more={})=>{await tx`SAVEPOINT p`;try{await tx`INSERT INTO ${tx(t)} ${tx({id:uuid(),tenant_id:A,[col]:ref,...Object.fromEntries(Object.entries(row).map(([k,v])=>[k,FRESH.has(k)?uuid():v])),...more})}`;await tx`RELEASE SAVEPOINT p`;return 'OK';}
        catch(e){await tx`ROLLBACK TO SAVEPOINT p`;return `${e.code}:${e.constraint_name??''}`;}};
      r.other_tenant=await put(p.B);r.unknown=await put(uuid());r.own=await put(p.A);r.none=await put(null,row.uom_id?{uom_id:BASE}:row.unit_id?{unit_id:BASE}:{});
      throw ROLL;});}catch(e){if(e!==ROLL)throw e;}
    o[t]=r;const want=`23503:${n}_${col}_fkey`;
    ok(r.other_tenant===want,`${t}: another tenant's ${parent} is refused`);ok(r.unknown===want,`${t}: an unknown one is refused`);ok(r.own==='OK',`${t}: the own tenant's is accepted (got ${r.own})`);
    ok(r.none===(NONE[t]??'23502:'),`${t}: none at all (got ${r.none})`);}
  const [h]=await sql`SELECT count(*)::int n FROM pg_constraint WHERE conname IN ('supplier_return_line_conversion_version_ref_fkey','supplier_return_line_identity','period_allocation_schedule_unadmitted')`;
  ok(h.n===3,'the hold, the key and the rule are back after the rollback');
});

// each foreign key of the three tables is led by an index
await test('TNL-02',async(o,ok)=>{
  const bare=await sql`SELECT c.conname::text n FROM pg_constraint c WHERE c.contype='f' AND c.conrelid IN ('pur.invoice_receipt_allocation'::regclass,'pur.supplier_return_line'::regclass,'fin.period_allocation_schedule'::regclass)
    AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.conrelid AND i.indisvalid AND (i.indkey::int2[])[0:cardinality(c.conkey)-1] @> c.conkey)`;
  o.bare=bare.map(x=>x.n);ok(bare.length===0,'every key has a leading index: '+o.bare.join());
});
await sql.end();
const failed=Object.values(out).some(t=>t.status==='FAIL');
console.log(JSON.stringify({b04_tnl_postgres:failed?'fail':'pass',synthetic:true,tests:out}));
process.exitCode=failed?1:0;
