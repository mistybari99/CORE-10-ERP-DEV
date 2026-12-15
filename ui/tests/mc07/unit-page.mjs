// Verify the real mixed UI-04 limit without treating an omitted older unit as retired.
import assert from 'node:assert/strict';
import {uiHarness} from '../lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('mc07u',['owner','viewer'],{socketDir,database});
const {admin,w,verify}=H;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
try {
  const {A}=await H.setup({A:['owner','viewer']});
  await H.normalMode();
  await A.grant('owner','RegisterItem');
  await A.grant('owner','PublishConversion');
  const send=async(op,extra={},who='owner')=>route({method:'POST',path:'/api/v1/workspace/'+op,
    authorization:await H.bearer(who),body:{tenant_id:A.T,scope_id:A.R,...extra}});
  const seed=async(a,b)=>admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'mc07-'||n,'COUNT',0) AS id
    FROM generate_series(${a}::int,${b}::int) n`;
  const [first]=await seed(1,1);
  const item=await send('register_item',{input:{item_name:'Synthetic unit limit',item_kind:'GOODS',base_uom_id:first.id},
    idempotency_key:H.key('item')});
  assert.equal(item.body.status,'COMMITTED');
  await seed(2,1998);
  for(const total of [1999,2000,2001]){
    if(total>1999) await seed(total-1,total-1);
    await H.test('IR-UI-01-page-'+total,async o=>{
      const before=await H.census();
      const [items,units,denied]=await Promise.all([send('items'),send('units'),send('items',{},'viewer')]);
      assert.equal(denied.status,403);
      assert.equal(items.status,200);
      assert.deepEqual(items,units);
      const rows=items.body.rows;
      assert.equal(rows.length,Math.min(2000,total));
      const product=rows.find(r=>r.kind==='ITEM');
      assert.equal(product.base_uom_id,first.id);
      const listed=rows.some(r=>r.kind==='UNIT'&&r.id===first.id);
      assert.equal(listed,total<=2000);
      const [saved]=await admin`SELECT count(*)::int n, bool_or(id=${first.id}::uuid) present
        FROM mdm.unit WHERE tenant_id=${A.T}::uuid`;
      assert.equal(saved.n,total-1);
      assert(saved.present);
      assert.deepEqual(H.delta(before,await H.census()),{});
      Object.assign(o,{total,returned:rows.length,originalListed:listed,originalStored:saved.present});
    });
  }
} finally {
  if(!await H.finish('mc07_unit_page'))process.exitCode=1;
}
