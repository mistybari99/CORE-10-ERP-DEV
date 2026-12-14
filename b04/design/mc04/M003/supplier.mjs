// Only C21 creates party and role facts. No supplier qualification or evidence fixture.
import {harness, uuid, one} from '../../../../tests/lib-b04.mjs';
const H = await harness('m003',['buyer']);
const {admin,S,as,nw,test,key} = H;
const {A,B} = await H.setup({A:['buyer'],B:['buyer']});
await H.normalMode();
await A.grant('buyer','RegisterParty');
const register = (name,roles,k=key('party'))=>as('buyer',tx=>tx`SELECT * FROM api.register_party(
  ${S('buyer')},${A.T},${tx.json({party_name:name,party_kind:'ORGANIZATION',roles})},${k})`.then(one));
const roles = ['customer','supplier'].map(role_key=>({scope_id:A.R,role_key}));
const k = key('source');
const original = await register('Synthetic mixed roles',roles,k);
const [customer,supplier] = original.role_ids;
const check = ({tenant=A.T,scope=A.R,party=original.party_id,role=supplier,version=1,
                until=new Date(Date.now()+60000)}={})=>admin`SELECT pur._qualification_party(
    ${tenant},${scope},${party},${role},${version},${until}) AS receipt`.then(one);
const held = '55000:supplier_scope_held';
await test('M003-registered-source',async(o,ok)=>{
  const replay=await register('Synthetic mixed roles',roles,k);
  const source=await check();
  o.bound = replay.replayed && source.receipt===original.command_receipt_id &&
    source.receipt===replay.command_receipt_id && replay.role_ids[1]===supplier;
  ok(o.bound,'source is original C21 role receipt');
  const other=await register('Synthetic second supplier',[roles[1]]);
  const future=await register('Future supplier',[{...roles[1],valid_from:new Date(Date.now()+300000).toISOString()}]);
  for(const [name,args] of Object.entries({customer:{role:customer},other:{role:other.role_ids[0]},
    future:{party:future.party_id,role:future.role_ids[0]},tenant:{tenant:B.T},scope:{scope:B.R},
    version:{version:2},missing:{role:uuid()},expired:{until:new Date(Date.now()-1000)},nullUntil:{until:null}})){
    const r=o[name]=await nw(()=>check(args));
    ok(r.out===held && !Object.keys(r.changed).length,name+' denied without writes');
  }
});
await test('M003-after-lock',async(o,ok)=>{
  const [{until}]=await admin`SELECT clock_timestamp()+interval '3 seconds' AS until`;
  const r=await nw(async()=>{
    let pending;
    await admin.begin(async tx=>{
      await tx`SELECT id FROM mdm.party WHERE tenant_id=${A.T} AND id=${original.party_id} FOR UPDATE`;
      pending=check({until}).then(()=>'OK',e=>e.code+':'+e.message);
      let pid;
      for(let i=0;i<200;i++){
        const [row]=await tx`SELECT pid,clock_timestamp()<${until} live FROM pg_locks
          WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))`;
        if(row?.live){pid=row.pid;o.live=true;}
        else if(row && row.pid===pid){o.expired=true;break;}
        await new Promise(resolve=>setTimeout(resolve,25));
      }
    });
    return pending;
  });
  Object.assign(o,r);
  ok(o.live && o.expired && r.out===held && !Object.keys(r.changed).length,'expiry during supplier wait');
  ok((await check()).receipt===original.command_receipt_id,'original role remains intact');
});
await H.finish('party_source');
