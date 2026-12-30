// Card W2 #178 (lane L2, C10-PURCHASE): C-026 MatchSupplierInvoice r1 (migration 145) and ResolveInvoiceMatch r1 (146), the public commands in front of the
// invoice writer. PostgreSQL 17, synthetic data only, one throwaway database migrated through the whole chain. The orders, notes, receipts and bills are
// REAL: every one is made by its public command (tests/lib-b04.mjs says what is written directly).
//   PMC-01 structure   PMC-02 no live marker   PMC-03 the worked example   PMC-04 one key, one bill   PMC-05 authority   PMC-06 requests that are refused
//   PMC-07 a bill that does not agree   PMC-08 a number like another bill's: released by another person   PMC-09 withdrawn   PMC-10 judged again
//   PMC-11 accounts and approval basis   PMC-12 below the command   PMC-13 at the same time   PMC-14 the books at the end   PMC-15 NOT_RUN   PMC-16 an order approved without a setting
//   PMC-17 goods bought without an order
// Usage: node tests/b04-pur-match-command-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,fmt,one,AUTH,UNBOUND,ROUTE_MEMBERS,purchaseWorld,iso,sleep} from './lib-b04.mjs';

const H=await harness('b04pmc',['buyer','shop','clerk','chief','chief2','both','setter','nob','other']);
const {admin,w,P,S,key,as,nw,test,notRun,setup,finish}=H;
const empty=c=>Object.keys(c).length===0,same=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());
const why=async f=>{try{await f();return 'OK';}catch(e){return fmt(e)+(e?.detail?' ['+e.detail+']':'');}};
const READS=['iam.scope_decision','iam.authority_decision'],writes=c=>Object.fromEntries(Object.entries(c).filter(([k])=>!READS.includes(k)));
const DEFAULT=(await admin`SELECT to_regclass('pol.default_approval_route') IS NOT NULL d`)[0].d;
const worlds=await setup({a:[...ROUTE_MEMBERS,'buyer','shop','clerk','chief','chief2','both','setter','nob'],b:[...ROUTE_MEMBERS,'other']},
  {beforePin:async o=>{const pp=await H.routePolicy(o.a,'AuthorizePurchase');
    // tenant B never adopts an approval setting where the chain has the default route of K-158 (C10-ENGINE's card): its order is approved on that route
    if(DEFAULT)for(const r of ['rev1','rev2'])await o.b.grant(r,'ReviewAction');else await H.routePolicy(o.b,'AuthorizePurchase');return {pp};}});
const A=worlds.a,B=worlds.b,POL=worlds.extra.pp.policyVersionId;
const F=await purchaseWorld(H,A,B);
const MATCH='MatchSupplierInvoice',RESOLVE='ResolveInvoiceMatch';
for(const e of [F.EA,F.EA2]){await F.grantAt(A,'clerk',MATCH,e.L);await F.grantAt(A,'chief',RESOLVE,e.L);}
await F.grantAt(A,'chief2',RESOLVE,F.EA.L);await F.grantAt(A,'both',MATCH,F.EA.L);await F.grantAt(A,'both',RESOLVE,F.EA.L);
await A.grant('nob',MATCH);await A.grant('nob',RESOLVE);await F.grantAt(A,'nob',MATCH,F.EA2.L);                    // the tenant root and another entity: not this one
await F.grantAt(B,'other',MATCH,F.EB.L);await F.grantAt(B,'other',RESOLVE,F.EB.L);
const resolve=(who,X,req,ik=key('res'),conn=w)=>as(who,tx=>tx`SELECT * FROM api.resolve_invoice_match(${S(who)},${X.T}::uuid,${tx.json(req)},${ik})`.then(one),conn);
const release=(id,others,over={})=>({match_id:id,decision:'RELEASE',reason:'Synthetic: another bill of this supplier',other_bill_ids:others,...over});
const withdraw=(id,over={})=>({match_id:id,decision:'WITHDRAW',reason:'Synthetic: the same bill entered twice',...over});
const match=(req,who='clerk',X=A,ik=undefined)=>F.match(who,X,req,ik??key('bill'));
const bill=async v=>(await admin`SELECT m.state, m.hold_reason, m.occurrence_id, (SELECT count(*)::int FROM fin.journal j WHERE j.occurrence_id=m.occurrence_id) journals FROM pur.invoice_match m WHERE m.id=${v}`)[0];
const HELDBILL={'pur.invoice_match':1,'pur.invoice_match_line':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1};
const POSTED={'pur.invoice_match':1,'pur.invoice_match_line':1,'pur.invoice_receipt_allocation':1,'fin.journal':1,'fin.journal_line':2,'fin.open_item':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1};

// ======================================================================== structure
await test('PMC-01',async(o,ok)=>{
  const fn=async sig=>(await admin`SELECT p.prosecdef def, pg_get_userbyid(p.proowner) owner, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub, pg_get_function_result(p.oid) ret FROM pg_proc p WHERE p.oid=${sig}::regprocedure`)[0];
  const CFG='{"search_path=pg_catalog, pg_temp"}',RET='TABLE(result_id uuid, command_receipt_id uuid, audit_seq bigint, replayed boolean)';
  for(const sig of ['api.match_supplier_invoice(text,uuid,jsonb,text)','api.resolve_invoice_match(text,uuid,jsonb,text)']){const c=await fn(sig);
    ok(c.def&&c.owner==='c10_definer'&&c.cfg===CFG&&c.app&&!c.reader&&!c.pub&&c.ret===RET,sig+': the public shape, definer-owned, pinned search_path, EXECUTE for the application writer only');}
  for(const sig of ['api._supplier_invoice_scope(uuid,uuid)','api._supplier_invoice_as_sent(jsonb)','api._supplier_invoice_basis(uuid,jsonb,timestamptz)','pur.guard_invoice_resolution_insert()']){const c=await fn(sig);
    ok(c.cfg===CFG&&!c.app&&!c.reader&&!c.pub,sig+': private');}
  o.k1=await admin`SELECT g.action_key a, g.subject_kind sk, g.handler h, g.state s, g.first_owner_default f, (SELECT h.from_state||'>'||h.to_state||':'||h.from_migration FROM iam.grantable_action_history h WHERE h.action_key=g.action_key) hist,
      (SELECT c.work_class||':'||c.handlers::text FROM sas.action_work_class c WHERE c.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE g.action_key IN (${MATCH},${RESOLVE}) ORDER BY 1`;
  const [m,r]=o.k1;ok(m.s==='SUPPORTED'&&m.sk==='MONETARY'&&!m.f&&m.hist==='HELD>SUPPORTED:073'&&m.k5==='MANDATORY:{match_supplier_invoice}','K-1 MatchSupplierInvoice promoted from 073, no default grant, K-5 MANDATORY');
  ok(r.s==='SUPPORTED'&&r.sk==='MONETARY'&&!r.f&&r.k5==='MANDATORY:{resolve_invoice_match}','K-1 ResolveInvoiceMatch SUPPORTED MONETARY, no default grant, K-5 MANDATORY');
  const [t]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('c10_definer',c.oid,'INSERT') ins, has_table_privilege('c10_definer',c.oid,'UPDATE,DELETE,TRUNCATE') upd,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT') OR has_any_column_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE') app,
      (SELECT array_agg(p.polname::text||':'||(coalesce(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) LIKE '%rls_tenant%live_synthetic_marker%')::text ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid) pol,
      (SELECT array_agg(t.tgname::text ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal AND t.tgenabled='O') trg FROM pg_class c WHERE c.oid='pur.invoice_match_resolution'::regclass`;o.table=t;
  ok(t.rls&&t.ins&&!t.upd&&!t.app&&t.pol.join()==='c10_definer_insert:true,c10_definer_select:true'&&t.trg.join()==='guard_b04_producer,preserve_invoice_resolution_history','the resolutions: forced row security bound to tenant and live marker, producer guard, append-only, nothing for the application');
});

// ======================================================================== no live marker
await test('PMC-02',async(o,ok)=>{
  o.armed=Boolean((await admin`SELECT foundation.live_synthetic_marker() m`)[0].m);ok(!o.armed,'the database is not armed yet');
  const q={po_id:uuid(),supplier_id:uuid(),invoice_number:'INV-1',invoice_date:iso().slice(0,10),currency:'XTS',receipt_ids:[uuid()],invoice_lines:[{po_line_id:uuid(),qty:'1',unit_price:'1',tax_amount:'0',receipt_allocations:[{receipt_line_id:uuid(),quantity:'1',uom_id:uuid()}]}]};
  for(const [k,f,want] of [['bill',()=>match(q),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: MatchSupplierInvoice'],['release',()=>resolve('chief',A,release(uuid(),[uuid()])),'55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: ResolveInvoiceMatch']]){
    const x=await nw(f);o[k]=x.out;ok(x.out.startsWith(want)&&empty(x.changed),k+': refused, nothing written');}
});
await H.normalMode();await F.open();
const {U,I,ACC}=F;

// ======================================================================== the worked example
let W;
await test('PMC-03',async(o,ok)=>{
  // 2 bags of 50 kg flour at 2500 a bag and 10 kg sugar at 90.5, received at two shops, billed in kilograms
  const po=await F.order([[I.flour,'2','2500',U.bag],[I.sugar,'10','90.5']]),r1=await F.receive(po,[[0,'1',U.bag],[1,'10']]),r2=await F.receive(po,[[0,'50']],{s:F.BRANCH});
  const req=F.bill(po,[r1,r2],[{line:0,qty:'2',price:'2500',alloc:[[r1.lines[0],'50'],[r2.lines[0],'50']]},{line:1,qty:'10',price:'90.5',alloc:[[r1.lines[1],'10']]}]),k=key('first');
  ok(await F.balance(ACC.a.GRNI)==='-5905'&&await F.balance(ACC.a.AP)==='0','before the bill: goods received not invoiced 5905, payable 0');
  let v;const t0=Date.now(),x=await nw(async()=>{v=await match(req,'clerk',A,k);});W={po,req,k,v};o.changed=x.changed;
  ok(x.out==='OK'&&v.replayed===false&&Number(v.audit_seq)>0,'recorded: '+x.out);
  ok(same(writes(x.changed),{'pur.invoice_match':1,'pur.invoice_match_line':2,'pur.invoice_receipt_allocation':3,'fin.journal':1,'fin.journal_line':4,'fin.open_item':2,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1}),
    'exactly: one match of 2 lines and 3 allocations, one journal, a payable for each shop, one command receipt, occurrence and audit row; no approval spent');
  ok(await F.balance(ACC.a.GRNI)==='0'&&await F.balance(ACC.a.AP)==='-5905','after it: goods received not invoiced 0, payable 5905');
  const p=o.projection=await F.projection(v);
  ok(p.match_id===v.result_id&&p.state==='MATCHED'&&p.hold_reason===null&&p.journal_ids.length===1&&p.open_item_ids.length===2&&p.totals.gross==='5905'&&p.due_date===req.invoice_date&&p.policy_version_id===POL&&!('request' in p)&&!('replayed' in p),
    'the stored result: the Master fields, the state, the due date (the bill\'s own date) and the policy version of the order\'s approval; a posted bill keeps no copy of its request');
  ok(p.open_items.map(i=>i.site_id+':'+i.amount).sort().join()===[F.MAIN.id+':3405',F.BRANCH.id+':2500'].sort().join(),'3405 owed by the main shop, 2500 by the branch');
  const [r]=await admin`SELECT o.origin_namespace ns, o.actor_id=${P.clerk} actor, c.scope_id=${F.EA.L} scope, c.occurrence_id=m.occurrence_id occ, c.contract_version cv, a.scope_id=${F.EA.L} ascope, a.seq::text seq, a.actor_id=${P.clerk} aactor, j.policy_version_id=${POL} pol,
      j.posted_at=o.occurred_at posted, extract(epoch FROM j.posted_at)*1000 ms, (SELECT array_agg(DISTINCT i.due_date::text) FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id WHERE l.journal_id=j.id) due,
      (SELECT array_agg(DISTINCT i.party_id) FROM fin.open_item i JOIN fin.journal_line l ON l.id=i.journal_line_id WHERE l.journal_id=j.id) party
    FROM pur.invoice_match m JOIN ops.occurrence o ON o.id=m.occurrence_id JOIN ops.command_receipt c ON c.id=${v.command_receipt_id} JOIN aud.audit_record a ON a.subject_id=m.id JOIN fin.journal j ON j.occurrence_id=m.occurrence_id WHERE m.id=${v.result_id}`;o.row=r;
  ok(r.ns==='pur.invoice_match'&&r.actor&&r.scope&&r.occ&&r.cv==='c26.match-supplier-invoice.synthetic.r1'&&r.ascope&&r.aactor&&r.seq===String(v.audit_seq)&&r.pol,'person, legal entity scope, occurrence, audit and policy version hang together');
  ok(r.posted&&Number(r.ms)>t0-2000&&Number(r.ms)<Date.now()+2000&&r.due.join()===req.invoice_date&&r.party.join()===po.supplier,'posted at the moment it was entered, due on the bill\'s date, owed to the supplier');
});

// ======================================================================== one key, one bill
await test('PMC-04',async(o,ok)=>{
  let v;const again=await nw(async()=>{v=await match(W.req,'clerk',A,W.k);});o.again=again.out;
  ok(again.out==='OK'&&v.replayed&&v.result_id===W.v.result_id&&v.command_receipt_id===W.v.command_receipt_id&&String(v.audit_seq)===String(W.v.audit_seq)&&empty(writes(again.changed)),'the same key and request: the stored answer, nothing written');
  const other=await nw(()=>match({...W.req,invoice_number:'INV-OTHER'},'clerk',A,W.k));o.payload=other.out;ok(other.out==='23505:idempotency_key_reused_with_different_payload'&&empty(writes(other.changed)),'the same key for another bill: refused');
  const actor=await nw(()=>match(W.req,'both',A,W.k));o.actor=actor.out;ok(actor.out==='23505:idempotency_key_reused_by_another_actor'&&empty(writes(actor.changed)),'the same key by another person: refused');
  const twice=await nw(()=>match(W.req));o.twice=twice.out;ok(twice.out==='23505:supplier_invoice_duplicate'&&empty(writes(twice.changed)),'the same bill under a new key: refused as a duplicate');
});

// ======================================================================== authority
await test('PMC-05',async(o,ok)=>{
  const d=await F.delivered(),q=d.bill();
  const u=await nw(()=>w.begin(tx=>tx`SELECT * FROM api.match_supplier_invoice(${S('clerk')},${A.T}::uuid,${tx.json(q)},${key('u')})`));o.unbound=u.out;ok(u.out===UNBOUND&&empty(u.changed),'an unbound subject: 42501');
  const cases={'a person with the right at the tenant root and at another entity only':()=>match(q,'nob'),'an unknown order':()=>match({...q,po_id:uuid()}),'another tenant\'s order':()=>F.match('other',B,q),
    'a person of another tenant':()=>F.match('other',A,q),'the receiver':()=>match(q,'shop')};
  for(const [k,f] of Object.entries(cases)){const x=await nw(f);o[k]=x.out;ok(x.out===AUTH&&empty(x.changed),k+': 42501 authority held, nothing written');}
  await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${uuid()},${A.T},1,${A.vf},${A.vf},${A.m.both},${MATCH},${A.R},NULL,NULL,${A.vf},NULL,NULL,'DENY')`;
  const deny=await nw(()=>match(q,'both'));o.deny=deny.out;ok(deny.out===AUTH&&empty(deny.changed),'a denial at the tenant root wins over the grant at the entity');
  const [x]=await admin`SELECT count(*)::int n FROM pur.invoice_match WHERE invoice_number=${q.invoice_number}`;ok(x.n===0,'none of them left a bill');
  // the tenant's own bill in tenant B
  const pb=await F.order([[F.IB,'5','10']],{X:B,who:'other',E:F.EB}),rb=await F.receive(pb,[[0,'5']]);const vb=await F.match('other',B,F.bill(pb,[rb],[{qty:'5',price:'10',alloc:[[rb.lines[0],'5']]}]));
  ok((await F.projection(vb)).totals.gross==='50','the other tenant bills its own order');
  const foreign=await nw(()=>resolve('chief',A,withdraw(vb.result_id)));o.foreign=foreign.out;ok(foreign.out===AUTH&&empty(foreign.changed),'a bill of another tenant cannot be resolved here: 42501');
});

// ======================================================================== requests that are refused
await test('PMC-06',async(o,ok)=>{
  const d=await F.delivered(),q=d.bill(),INV='23514:supplier_invoice_request_invalid';
  const bad={'not an object':['x','23514:match_supplier_invoice_request_invalid'],'an unknown field':[{...q,due_date:'2026-01-01'},INV+' [unknown field]'],'no lines':[{...q,invoice_lines:[]},INV+' [invoice_lines]'],'a price as a number':[{...q,invoice_lines:[{...q.invoice_lines[0],unit_price:60}]},INV+' [invoice_lines[1].unit_price]'],
    'dated the day after tomorrow':[{...q,invoice_date:iso(2*86_400_000+1000).slice(0,10)},'23514:supplier_invoice_date_in_future'],'another supplier':[{...q,supplier_id:F.TRADER},'23514:supplier_invoice_supplier_mismatch'],
    'an unknown receipt line':[{...q,invoice_lines:[{...q.invoice_lines[0],receipt_allocations:[{receipt_line_id:uuid(),quantity:'10',uom_id:U.kg}]}]},'23503:supplier_invoice_receipt_line_unknown'],'tax':[{...q,invoice_lines:[{...q.invoice_lines[0],tax_amount:'1'}]},'55000:HELD: INVOICE_TAX_HELD'],
    'more than 10000 allocations':[{...q,invoice_lines:Array.from({length:11},()=>({...q.invoice_lines[0],receipt_allocations:Array.from({length:1000},()=>q.invoice_lines[0].receipt_allocations[0])}))},'55000:HELD: INVOICE_SIZE_HELD']};
  for(const [k,[req,want]] of Object.entries(bad)){const x=await nw(()=>match(req).catch(e=>{throw e;})),s=await why(()=>match(req));o[k]=s.slice(0,120);ok(s.startsWith(want)&&empty(writes(x.changed)),k+': '+want+' | '+s.slice(0,160));}
  for(const [k,ik] of [['no key',null],['a key with a space','a b']]){const x=await nw(()=>as('clerk',tx=>tx`SELECT * FROM api.match_supplier_invoice(${S('clerk')},${A.T}::uuid,${tx.json(q)},${ik})`));ok(x.out==='23514:match_supplier_invoice_request_invalid'&&empty(x.changed),k+': refused');}
  const R='23514:resolve_invoice_match_request_invalid',id=uuid(),r=release(id,[uuid()]);
  const res={'not an object':'x','no match':{...r,match_id:undefined},'another decision':{...r,decision:'APPROVE'},'no reason':{...r,reason:''},'only spaces as reason':{...r,reason:' \n\t'},'a long reason':{...r,reason:'x'.repeat(501)},'a release that names no bill':{...r,other_bill_ids:[]},
    'a release without the member':{match_id:id,decision:'RELEASE',reason:'x'},'names as text':{...r,other_bill_ids:'x'},'a name that is no id':{...r,other_bill_ids:['x']},'101 names':{...r,other_bill_ids:Array.from({length:101},uuid)},'a withdrawal with names':{...withdraw(id),other_bill_ids:[uuid()]},'an unknown field':{...r,note:'x'}};
  for(const [k,req] of Object.entries(res)){const x=await nw(()=>resolve('chief',A,req));ok(x.out===R&&empty(x.changed),'resolve, '+k+': refused | '+x.out);}
  ok((await F.projection(await match(q))).state==='MATCHED','the sound bill of the same order is posted');
});

// ======================================================================== a bill that does not agree
await test('PMC-07',async(o,ok)=>{
  const d=await F.delivered(),cases={price:[d.bill({},{price:'61'}),'supplier_invoice_price_mismatch: invoice_lines[1]'],quantity:[d.bill({},{alloc:[[d.r.lines[0],'9']]}),'supplier_invoice_allocation_mismatch: invoice_lines[1]']};
  const ap=await F.balance(ACC.a.AP);o.held={};
  for(const [k,[q,reason]] of Object.entries(cases)){let v;const x=await nw(async()=>{v=await match(q);});const p=await F.projection(v),b=await bill(v.result_id);o.held[k]=[b.hold_reason,x.changed];
    ok(x.out==='OK'&&b.state==='HELD'&&b.hold_reason===reason&&b.journals===0&&same(writes(x.changed),HELDBILL),k+': stored HELD with its reason; no allocation, journal or payable');
    ok(p.state==='HELD'&&p.hold_reason===reason&&p.journal_ids.length===0&&p.open_item_ids.length===0&&p.due_date===null&&p.posted_at===null&&p.request.invoice_number===q.invoice_number,k+': the stored result says HELD and keeps the request');
    const [z]=await admin`SELECT api._supplier_invoice_request(api._supplier_invoice_as_sent(${admin.json(p.request)}::jsonb))=${admin.json(p.request)}::jsonb same, api._supplier_invoice_request(${admin.json(q)}::jsonb)=${admin.json(p.request)}::jsonb kept`;ok(z.same&&z.kept,k+': the kept request is the one that was sent, and normalizing it again changes nothing');
    const again=await nw(async()=>{v={first:v,again:await match(q,'clerk',A,key('x'))};});ok(again.out==='OK'&&v.again.result_id!==v.first.result_id,k+': entered again it is another HELD bill');
    const rel=await nw(()=>resolve('chief',A,release(v.first.result_id,[uuid()])));ok(rel.out.startsWith('55000:HELD: INVOICE_RELEASE_HELD: only a bill held for its number can be released; this one is held for '+reason.split(':')[0]+';')&&empty(writes(rel.changed)),k+': cannot be released in r1 | '+rel.out);
    const wd=await nw(()=>resolve('chief',A,withdraw(v.first.result_id)));ok(wd.out==='OK',k+': can be withdrawn');}
  ok(await F.balance(ACC.a.AP)===ap,'the payable account did not move');
  const v=await match(d.bill());ok((await bill(v.result_id)).state==='MATCHED','the corrected bill is posted: a HELD bill takes no quantity');
});

// ======================================================================== a number like another bill's
const similar=async(a,b)=>{const x=await F.delivered(),y=await F.delivered();const first=await match(x.bill({invoice_number:a})),held=await match(y.bill({invoice_number:b}));return {x,y,first:first.result_id,held:held.result_id,v:held};};
await test('PMC-08',async(o,ok)=>{
  const c=await similar('INV-1-21','INV-12-1');const h=await bill(c.held);o.hold=h.hold_reason;ok(h.state==='HELD'&&h.hold_reason==='supplier_invoice_number_similar: '+c.first&&h.journals===0,'INV-12-1 after INV-1-21: held, naming the bill it resembles');
  const refused=async(label,f,want)=>{const x=await nw(f);o[label]=x.out;ok(x.out.startsWith(want)&&empty(writes(x.changed)),label+': '+want+' | '+x.out);};
  await refused('a person without the right',()=>resolve('buyer',A,release(c.held,[c.first])),AUTH);
  await refused('the right at the tenant root only',()=>resolve('nob',A,release(c.held,[c.first])),AUTH);
  await refused('an unknown bill',()=>resolve('chief',A,release(uuid(),[c.first])),AUTH);
  await refused('a bill that is not held',()=>resolve('chief',A,withdraw(c.first)),'23514:invoice_match_not_held');
  await refused('names a bill it does not resemble',()=>resolve('chief',A,release(c.held,[c.first,W.v.result_id])),'23514:supplier_invoice_confirmation_mismatch');
  const own=await match((await F.delivered()).bill({invoice_number:'INV/1/21'}),'both').catch(e=>fmt(e));o.own=own;   // denied since PMC-05: 'both' has no right to enter any more
  let v;const k=key('rel'),x=await nw(async()=>{v=await resolve('chief',A,release(c.held.toUpperCase(),[c.first,c.first.toUpperCase()]),k);});o.changed=x.changed;
  ok(x.out==='OK'&&same(writes(x.changed),{...POSTED,'pur.invoice_match_resolution':1}),'released by another person: exactly one posted bill and one resolution | '+x.out);
  const p=o.projection=await F.projection(v),n=await bill(p.released_match_id);
  ok(p.resolution_id===v.result_id&&p.decision==='RELEASE'&&p.state==='MATCHED'&&p.match_id===c.held&&p.journal_ids.length===1&&p.totals.gross==='600'&&p.policy_version_id===POL&&n.state==='MATCHED'&&n.journals===1,'the result names the released bill, its journal and its payable of 600');
  const [r]=await admin`SELECT r.entered_by=${P.clerk} e, r.resolved_by=${P.chief} b, r.decision d, o.actor_id=${P.chief} actor, m.invoice_number num, (SELECT state FROM pur.invoice_match WHERE id=r.match_id) old, a.seq::text seq, a.scope_id=${F.EA.L} sc
    FROM pur.invoice_match_resolution r JOIN pur.invoice_match m ON m.id=r.released_match_id JOIN ops.occurrence o ON o.id=m.occurrence_id JOIN aud.audit_record a ON a.subject_id=r.id WHERE r.id=${v.result_id}`;o.row=r;
  ok(r.e&&r.b&&r.actor&&r.num==='INV-12-1'&&r.old==='HELD'&&r.seq===String(v.audit_seq)&&r.sc,'both persons are named, the HELD bill is unchanged, the released one is posted by the second person under the same number');
  const again=await nw(async()=>{v=await resolve('chief',A,release(c.held,[c.first]),k);});ok(again.out==='OK'&&v.replayed&&empty(writes(again.changed)),'the same key and request: the stored answer');
  await refused('the same key, another reason',()=>resolve('chief',A,release(c.held,[c.first],{reason:'other'}),k),'23505:idempotency_key_reused_with_different_payload');
  await refused('the same key, another person',()=>resolve('chief2',A,release(c.held,[c.first]),k),'23505:idempotency_key_reused_by_another_actor');
  await refused('a second answer',()=>resolve('chief2',A,withdraw(c.held)),'23505:invoice_match_already_resolved');
  const more=await F.delivered();await refused('the bill entered once more',()=>match(more.bill({invoice_number:'inv-12-1'})),'23505:supplier_invoice_duplicate');
});

// ======================================================================== never the person who entered it; withdrawn
await test('PMC-09',async(o,ok)=>{
  await F.grantAt(A,'chief',MATCH,F.EA.L);await match((await F.delivered()).bill({invoice_number:'WD-1-1'}));
  const y=await F.delivered(),held=await match(y.bill({invoice_number:'WD-11'}),'chief');const first=(await bill(held.result_id)).hold_reason.split(': ')[1];
  for(const [k,q] of [['release',release(held.result_id,[first])],['withdraw',withdraw(held.result_id)]]){const x=await nw(()=>resolve('chief',A,q));o[k]=x.out;ok(x.out==='42501:invoice_resolution_needs_another_person'&&empty(writes(x.changed)),k+' by the person who entered it: refused although that person holds the right');}
  let v;const x=await nw(async()=>{v=await resolve('chief2',A,withdraw(held.result_id));});o.changed=x.changed;const p=await F.projection(v);
  ok(x.out==='OK'&&same(writes(x.changed),{'pur.invoice_match_resolution':1,'ops.command_receipt':1,'ops.occurrence':1,'aud.audit_record':1})&&p.state==='WITHDRAWN'&&p.released_match_id===null&&p.journal_ids.length===0,'withdrawn by another person: the answer is recorded, nothing is posted');
  const late=await nw(()=>resolve('chief2',A,release(held.result_id,[first])));o.late=late.out;ok(late.out==='23505:invoice_match_already_resolved'&&empty(writes(late.changed)),'a withdrawn bill is not released later');
  ok((await bill((await match(y.bill({invoice_number:'WD-2'}))).result_id)).state==='MATCHED','the goods of the withdrawn bill can be billed');
});

// ======================================================================== judged again at the release
await test('PMC-10',async(o,ok)=>{
  const c=await similar('JA-1-1','JA-11');const z=await F.delivered(),more=await match(z.bill({invoice_number:'JA/11'}));   // held too: it resembles JA-1-1
  await resolve('chief',A,release(more.result_id,[c.first]));const third=(await admin`SELECT released_match_id id FROM pur.invoice_match_resolution WHERE match_id=${more.result_id}`)[0].id;
  const x=await nw(()=>resolve('chief',A,release(c.held,[c.first])));o.still=await why(()=>resolve('chief',A,release(c.held,[c.first])));
  ok(o.still==='55000:HELD: INVOICE_STILL_HELD: the bill is still held for supplier_invoice_number_similar; re-entry a release that names every bill it resembles, or a corrected bill [supplier_invoice_number_similar: '+third+']'&&empty(writes(x.changed)),'a bill posted meanwhile resembles it too and is not named: the release is refused as a whole | '+o.still);
  // the goods were billed under another number meanwhile
  const d=await similar('JB-1-1','JB-11');await match(d.y.bill({invoice_number:'JB-9'}));
  const gone=await nw(()=>resolve('chief',A,release(d.held,[d.first])));o.goods=gone.out;ok(gone.out==='23514:supplier_invoice_over_allocated'&&empty(writes(gone.changed)),'the goods are billed already: refused | '+gone.out);
  const ok2=await nw(()=>resolve('chief',A,release(c.held,[c.first,third])));o.named=ok2.out;ok(ok2.out==='OK','with every bill named it is released');
});

// ======================================================================== accounts and the approval behind the order
await test('PMC-11',async(o,ok)=>{
  const p=await F.delivered({s:F.STORE,E:F.EA2}),q=p.bill();const x=await nw(()=>match(q));o.unassigned=x.out;
  ok(x.out.startsWith('55000:HELD: ACCOUNT_ROLE_UNASSIGNED: SUPPLIER_PAYABLE')&&empty(writes(x.changed)),'the second legal entity named no payable account: held, nothing stored');
  await F.role('setter',A,F.EA2,'SUPPLIER_PAYABLE',ACC.a2.AP,{effective_from:iso(300)});await sleep(500);const v=await match(q);ok((await F.projection(v)).state==='MATCHED'&&await F.balance(ACC.a2.AP)==='-600','once it is named the bill is posted to it');
  // one order received at two businesses of the entity
  const po=await F.order([[I.flour,'20','60']]),r1=await F.receive(po,[[0,'10']]),r2=await F.receive(po,[[0,'10']],{s:F.SWEET});
  const both=(n,rs=[r1,r2])=>F.bill(po,rs,[{qty:String(10*rs.length),price:'60',alloc:rs.map(r=>[r.lines[0],'10'])}],{invoice_number:n});
  const AP2=await F.account(A.T,F.EA.E,'2010','LIABILITY');await F.roleReviewed('setter',F.EA,'SUPPLIER_PAYABLE',AP2,{business_id:F.SWEETS.id,effective_from:iso(1500)});await sleep(1700);
  const split=await nw(()=>match(both('SPLIT-1')));o.split=split.out;ok(split.out.startsWith('55000:HELD: INVOICE_PAYABLE_SPLIT_HELD')&&empty(writes(split.changed)),'two businesses with different payable accounts on one bill: held');
  await match(both('SPLIT-2',[r1]));await match(both('SPLIT-3',[r2]));o.sweets=await F.balance(AP2);ok(o.sweets==='-600','one bill for each business: the sweet shop\'s goes to its own account');
  // an order whose approval cannot be found
  const d=await F.delivered();const [{m}]=await admin`SELECT api._supplier_invoice_request(${admin.json(d.bill())}::jsonb) m`;
  const basis=hide=>refusal(()=>admin.begin(async tx=>{if(hide){await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE ops.command_receipt SET action_key='Other' WHERE action_key='AuthorizePurchase' AND result_projection->>'po_id'=${d.po.id}`;await tx`SET LOCAL session_replication_role=origin`;}
    await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT api._supplier_invoice_basis(${A.T}::uuid,${tx.json(m)}::jsonb,clock_timestamp())`;throw new Error('fine');}));
  o.basis=[await basis(false),await basis(true)];ok(o.basis[0]==='fine'&&o.basis[1].startsWith('55000:HELD: INVOICE_ORDER_BASIS_HELD'),'an order without the approval that allowed it: held');
});

// ======================================================================== below the command
await test('PMC-12',async(o,ok)=>{
  const c=await similar('BL-1-1','BL-11'),d=await similar('BL-2-2','BL-22');await resolve('chief',A,release(d.held,[d.first]));
  const [{released}]=await admin`SELECT released_match_id released FROM pur.invoice_match_resolution WHERE match_id=${d.held}`;const occOf=async id=>(await bill(id)).occurrence_id;
  const put=(over,role='c10_definer')=>refusal(()=>admin.begin(async tx=>{const O=uuid();
    await tx`INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state) VALUES (${O},${A.T},1,now(),now(),'pur.invoice_match_resolution',${O},${'0'.repeat(64)},${P.chief},now(),now(),'RECORDED')`;
    const [{m}]=await tx`SELECT sas.live_synthetic_marker() m`;const row={id:uuid(),tenant_id:A.T,version:1,created_at:new Date(),updated_at:new Date(),match_id:c.held,decision:'WITHDRAW',reason:'direct',released_match_id:null,entered_by:P.clerk,resolved_by:P.chief,occurrence_id:O,synthetic_marker_id:m,...over};
    await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;if(role)await tx.unsafe('SET LOCAL ROLE '+role);await tx`INSERT INTO pur.invoice_match_resolution ${tx(row)}`;throw new Error('fine');}));
  const NOT='23514:invoice_resolution_not_of_a_held_bill';
  for(const [k,over,want,role] of [['a sound row by the writer\'s role',{},'fine'],['the table owner',{},'55000:HELD: INVOICE_RESOLUTION_PRODUCER_ONLY',null],['the same person twice',{entered_by:P.chief},NOT],['another person named as the one who entered it',{entered_by:P.buyer},NOT],['another person than the occurrence\'s',{resolved_by:P.chief2},NOT],
    ['a bill that is not held',{match_id:c.first},NOT],['a release that names no bill',{decision:'RELEASE'},'23514:new row for relation "invoice_match_resolution" violates check constraint "imr_release_names_its_bill"'],['a release that names another bill',{decision:'RELEASE',released_match_id:c.first},NOT],
    ['a release that names a bill posted by another occurrence',{match_id:d.held,decision:'RELEASE',released_match_id:released},NOT]]){const r=await put(over,role===undefined?'c10_definer':role);o[k]=r;ok(r.startsWith(want),k+': '+want+' | '+r);}
  const [e]=await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conname='imr_another_person'`;ok(e.d==='CHECK ((entered_by <> resolved_by))','two different persons, also as a table rule');
  for(const [k,q] of [['update',"UPDATE pur.invoice_match_resolution SET reason='x'"],['delete','DELETE FROM pur.invoice_match_resolution']]){const r=await refusal(()=>admin.unsafe(q));o[k]=r;ok(r!=='OK','append-only, also for the owner: '+k);}
  o.app=await refusal(()=>w`SELECT count(*) FROM pur.invoice_match_resolution`);ok(o.app.startsWith('42501:'),'the application cannot read the table');
  // a bill the command did not enter keeps no request
  const sd=await F.delivered();await F.whileSuspended(A,async()=>{for(const [k,f] of [['a bill',()=>match(sd.bill())],['a release',()=>resolve('chief',A,release(c.held,[c.first]))]]){const x=await nw(f);o['suspended: '+k]=x.out;ok(x.out==='55000:HELD: tenant not ACTIVE'&&empty(x.changed),k+' in a suspended workspace: held | '+x.out);}});
  const occ=await occOf(c.held),rename=(from,to)=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE ops.command_receipt SET action_key=${to} WHERE occurrence_id=${occ} AND action_key=${from}`;});
  await rename('MatchSupplierInvoice','Other');try{const x=await nw(()=>resolve('chief',A,release(c.held,[c.first])));o.not_kept=x.out;ok(x.out.startsWith('55000:HELD: INVOICE_REQUEST_NOT_KEPT')&&empty(writes(x.changed)),'a held bill the command did not enter cannot be released | '+x.out);}finally{await rename('Other','MatchSupplierInvoice');}
  const m=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE ops.command_receipt SET action_key='Other' WHERE occurrence_id=${await occOf(c.held)}`;await tx`SET LOCAL session_replication_role=origin`;
    await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;await tx`SET LOCAL ROLE c10_definer`;const [x]=await tx`SELECT c.result_projection->'request' r FROM pur.invoice_match m LEFT JOIN ops.command_receipt c ON c.occurrence_id=m.occurrence_id AND c.action_key='MatchSupplierInvoice' WHERE m.id=${c.held}`;throw new Error(x.r===null?'none':'kept');}));ok(m==='none','without its command receipt a bill has no request to release');
});

// ======================================================================== at the same time
await test('PMC-13',async(o,ok)=>{
  const settle=ps=>Promise.all(ps.map(p=>p.then(v=>({v}),e=>({e:fmt(e)}))));
  const d=await F.delivered(),q=d.bill(),k=key('same'),r=await settle([match(q,'clerk',A,k),match(q,'clerk',A,k),match(q,'clerk',A,k)]);o.same=r.map(x=>x.e??x.v.replayed);
  ok(r.every(x=>x.v)&&new Set(r.map(x=>x.v.result_id)).size===1&&r.filter(x=>!x.v.replayed).length===1,'one key sent three times at once: one bill, two replays');
  const e=await F.delivered(),b=await settle([match(e.bill({invoice_number:'AT-1'})),match(e.bill({invoice_number:'AT-2'}))]);o.goods=b.map(x=>x.e??'OK').sort();ok(o.goods.join()==='23514:supplier_invoice_over_allocated,OK','two bills for the same goods at once: one is posted, the other refused | '+o.goods);
  const c=await similar('AT-3-1','AT-31'),s=await settle([resolve('chief',A,release(c.held,[c.first])),resolve('chief2',A,withdraw(c.held)),resolve('chief2',A,release(c.held,[c.first]))]);o.answers=s.map(x=>x.e??'OK').sort();
  ok(o.answers.join()==='23505:invoice_match_already_resolved,23505:invoice_match_already_resolved,OK','three answers at once: one counts | '+o.answers);
  // bills, receipts and releases of several orders, mixed: nobody deadlocks
  const pos=[];for(let i=0;i<3;i++)pos.push(await F.order([[I.flour,'40','60']]));const rs=[];for(const po of pos)rs.push([await F.receive(po,[[0,'10']]),await F.receive(po,[[0,'10']],{s:F.BRANCH})]);
  const jobs=[];pos.forEach((po,i)=>{rs[i].forEach((g,j)=>jobs.push(match(F.bill(po,[g],[{qty:'10',price:'60',alloc:[[g.lines[0],'10']]}],{invoice_number:'MIX-'+i+'Q'+j}))));jobs.push(F.receive(po,[[0,'5']]),F.receive(po,[[0,'5']],{s:F.BRANCH}));});
  const mix=await settle(jobs);o.mix=mix.map(x=>x.e??'OK');ok(mix.every(x=>x.v),'six bills and six receipts on three orders at once: all take effect | '+[...new Set(o.mix)]);
});

// PMC-18: the same tenant authority barrier protects both a new bill and access to a prior result.
await test('PMC-18',async(o,ok)=>{
  // As in b04-s7md, the fixture supplies the owner's administrative rights only.
  // The scoped right under test is issued and withdrawn through the bound writer.
  await A.grant('owner','GrantAuthority');
  await A.grant('owner','RevokeAuthority');
  const who='chief2';
  const issue=async()=>{
    const q={subject_id:P[who],action_key:MATCH,scope_id:F.EA.L,effect:'ALLOW',valid_from:iso(),valid_to:iso(3600000),
      delegable:false,record_selector_kind:'SCOPE_ALL',field_mode:'REGISTERED_ACTION_DEFAULT'};
    const g=await as('owner',tx=>tx`SELECT * FROM api.grant_authority(${S('owner')},${A.T},${tx.json(q)},${key('grant')})`.then(one));
    if(g.state!=='COMMITTED'||!g.grant_id||g.replayed)throw Error('native matcher grant unavailable');
    return g.grant_id;
  };

  // Compare whole rows, including identities, to catch in-place changes and count-neutral replacements.
  const tables=['inv.stock_account','inv.movement','inv.stock_lot','fin.cost_layer','fin.journal','fin.journal_line','fin.open_item',
    'pur.receipt_evidence','pur.receipt_line','pur.invoice_match','pur.invoice_match_line','pur.invoice_receipt_allocation',
    'pur.invoice_match_resolution','ops.command_receipt','ops.occurrence','aud.audit_record','iam.authority_command'];
  const snapshot=async()=>{
    const rows={};
    for(const t of tables)rows[t]=(await admin`SELECT encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') digest
      FROM ${admin(t)} r ORDER BY 1`).map(r=>r.digest);
    return rows;
  };
  const check=async(label,action,expected={},revocation=null)=>{
    const before=await snapshot(),answer=await action(),after=await snapshot(),added={};
    for(const t of tables){
      const prior=new Set(before[t]),current=new Set(after[t]);
      ok(before[t].every(h=>current.has(h)),label+': unchanged prior rows in '+t);
      const n=after[t].filter(h=>!prior.has(h)).length;
      if(n)added[t]=n;
    }
    o[label]={added};
    if(revocation){
      const r=revocation();
      const [proof]=await admin`SELECT c.state,c.actor_id,c.grant_id,g.revoked_at IS NOT NULL revoked
        FROM iam.authority_command c JOIN iam.authority_grant g ON g.id=c.grant_id
        JOIN ops.occurrence x ON x.id=c.occurrence_id AND x.origin_id=c.id::text AND x.origin_namespace='iam.authority_command'
        WHERE c.id=${r.command_id} AND c.action_key='RevokeAuthority' AND c.tenant_id=${A.T}`;
      ok(proof?.state==='COMMITTED'&&proof.actor_id===P.owner&&proof.grant_id===r.grant_id&&proof.revoked,label+': committed owner revocation');
      expected={...expected,'iam.authority_command':1,'ops.occurrence':(expected['ops.occurrence']??0)+1};
    }
    ok(same(added,expected),label+': exact changes '+JSON.stringify(added));
    return answer;
  };

  const race=async(first,grant,q,k)=>{
    const matcher=first==='matchFirst';
    const post=tx=>tx`SELECT * FROM api.match_supplier_invoice(${S(who)},${A.T},${tx.json(q)},${k})`.then(one);
    const revoke=tx=>tx`SELECT * FROM api.revoke_authority(${S('owner')},${A.T},${grant},'Synthetic invoice barrier',${key('revoke')})`.then(one);
    const pid=tx=>tx`SELECT pg_backend_pid() pid`.then(r=>r[0].pid);
    let pending,revoked;
    const action=async()=>{
      // Keep the first real command uncommitted until the second backend is blocked on this tenant's key (036).
      let held;
      try{
        held=await as(matcher?who:'owner',async tx=>{
          const holder=await pid(tx),result=await (matcher?post:revoke)(tx);
          const ready=Promise.withResolvers();
          pending=as(matcher?'owner':who,async other=>{
            ready.resolve(await pid(other));
            return (matcher?revoke:post)(other);
          }).then(value=>({value}),error=>{ready.reject(error);return {error};});
          const waiter=await ready.promise;
          for(let i=0;i<1000;i++){
            const [lock]=await admin`SELECT l.mode FROM pg_locks l
              WHERE l.pid=${waiter} AND NOT l.granted AND l.locktype='advisory' AND l.objsubid=1
                AND (l.classid::bigint<<32 | l.objid::bigint)=hashtextextended('authority|'||lower(${A.T}::text),0)
                AND ${holder}::int=ANY(pg_blocking_pids(l.pid))`;
            if(lock){
              o[first+'Wait']=lock.mode;
              ok(lock.mode===(matcher?'ExclusiveLock':'ShareLock'),first+': expected waiter mode');
              return result;
            }
          }
          throw Error(first+': no tenant barrier observed');
        });
      }finally{
        if(pending)await pending;
      }
      const second=await pending;
      if(matcher&&second.error)throw second.error;
      revoked=matcher?second.value:held;
      ok(revoked.state==='COMMITTED'&&!revoked.replayed&&revoked.grant_id===grant,first+': exact grant revoked once');
      if(!matcher)ok(second.error&&fmt(second.error)===AUTH,'blocked matcher must recheck and refuse authority');
      return matcher?held:fmt(second.error);
    };
    return check(first,action,matcher?POSTED:{},()=>revoked);
  };

  const q=(await F.delivered()).bill(),k=key('barrier');
  const v=await race('matchFirst',await issue(),q,k);
  const [link]=await admin`SELECT m.state FROM pur.invoice_match m JOIN ops.command_receipt c ON c.occurrence_id=m.occurrence_id
    JOIN aud.audit_record a ON a.occurrence_id=m.occurrence_id
    WHERE m.id=${v.result_id} AND c.id=${v.command_receipt_id} AND a.seq=${v.audit_seq} AND c.actor_id=${P[who]}
      AND a.actor_id=c.actor_id AND c.action_key=${MATCH} AND a.action_key=${MATCH} AND c.idempotency_key=${k}`;
  ok(!v.replayed&&link?.state==='MATCHED','match won: one linked bill, receipt and audit for the matcher');
  const retry=()=>match(q,who,A,k);
  o.revokedRetry=await check('revokedRead',()=>refusal(retry));
  ok(o.revokedRetry===AUTH,'a revoked matcher cannot retrieve even the committed result');
  const next=await issue();
  const replay=await check('restoredRead',retry);
  ok(replay.replayed&&replay.result_id===v.result_id&&replay.command_receipt_id===v.command_receipt_id&&
    String(replay.audit_seq)===String(v.audit_seq),'fresh authority for the same actor returns the original receipt');
  o.otherActor=await check('changedActor',()=>refusal(()=>match(q,'clerk',A,k)));
  ok(o.otherActor==='23505:idempotency_key_reused_by_another_actor','another authorized matcher cannot take the result');
  const fresh=(await F.delivered()).bill(),fk=key('withdrawn');
  o.denied=await race('revokeFirst',next,fresh,fk);
  ok(await check('deniedRetry',()=>refusal(()=>match(fresh,who,A,fk)))===AUTH,'retry after a lost race is still refused');
});

// ======================================================================== the books at the end
await test('PMC-14',async(o,ok)=>{
  const [b]=await admin`SELECT (SELECT count(*)::int FROM pur.invoice_match WHERE state='MATCHED') matched, (SELECT count(*)::int FROM pur.invoice_match WHERE state='HELD') held, (SELECT count(*)::int FROM pur.invoice_match_resolution) resolved,
      (SELECT count(*)::int FROM pur.invoice_match m WHERE (m.state='MATCHED')<>EXISTS(SELECT FROM fin.journal j WHERE j.occurrence_id=m.occurrence_id)) wrong,
      (SELECT count(*)::int FROM pur.invoice_match m WHERE NOT EXISTS(SELECT FROM ops.command_receipt c JOIN aud.audit_record a ON a.occurrence_id=c.occurrence_id WHERE c.occurrence_id=m.occurrence_id AND c.action_key IN (${MATCH},${RESOLVE}))) loose`;o.bills=b;
  ok(b.matched>15&&b.held>8&&b.resolved>6&&b.wrong===0&&b.loose===0,'every posted bill has its journal, no held bill has one, and each has its command receipt and audit row');
  o.books=await admin`SELECT e.id=${F.EB.E} b, trim_scale(coalesce(sum(l.credit_base-l.debit_base) FILTER (WHERE a.account_code LIKE '20%'),0))::text payable, trim_scale(coalesce(sum(l.credit_base-l.debit_base) FILTER (WHERE a.account_code='2100'),0))::text grni,
      (SELECT trim_scale(coalesce(sum(i.original_amount),0))::text FROM fin.open_item i WHERE i.entity_id=e.id) open,
      (SELECT trim_scale(coalesce(sum(rl.base_qty*pl.unit_price/CASE WHEN pl.uom_id=${U.bag} THEN 50 ELSE 1 END),0))::text FROM pur.receipt_line rl JOIN pur.purchase_line pl ON pl.id=rl.po_line_id JOIN pur.purchase_order po ON po.id=pl.po_id WHERE po.entity_id=e.id AND rl.condition='ACCEPTED') received
    FROM org.legal_entity e JOIN fin.account a ON a.entity_id=e.id JOIN fin.journal_line l ON l.account_id=a.id GROUP BY e.id`;
  ok(o.books.length===3&&o.books.every(x=>x.payable===x.open&&Number(x.payable)+Number(x.grni)===Number(x.received)),'in every legal entity: payable account = open payables, and payable + goods received not invoiced = goods received at the order\'s price');
});

// ======================================================================== an order approved where the workspace has no approval setting (K-158)
if(DEFAULT)await test('PMC-16',async(o,ok)=>{
  o.adopted=(await admin`SELECT count(*)::int n FROM pol.settings_adoption WHERE tenant_id=${B.T}`)[0].n;ok(o.adopted===0,'tenant B has no approval setting');
  const po=await F.order([[F.IB,'7','10']],{X:B,who:'other',E:F.EB}),r=await F.receive(po,[[0,'7']]),q=F.bill(po,[r],[{qty:'7',price:'10',alloc:[[r.lines[0],'7']]}]);
  const x=await nw(()=>F.match('other',B,q));o.changed=writes(x.changed);o.out=x.out;ok(x.out==='OK'&&same(o.changed,POSTED),'the bill of an order approved on the default route posts');
  [o.j]=await admin`SELECT j.policy_version_id IS NULL AS no_setting, j.default_route_id=d.id AS route, (SELECT x.default_route_id=d.id FROM pol.effect_enforcement x WHERE x.tenant_id=m.tenant_id AND x.action_key='AuthorizePurchase' ORDER BY x.id LIMIT 1) AS ordered
      FROM pur.invoice_match m JOIN fin.journal j ON j.occurrence_id=m.occurrence_id JOIN pol.default_approval_route d ON d.tenant_id=m.tenant_id WHERE m.tenant_id=${B.T} AND m.invoice_number=${q.invoice_number}`;
  ok(o.j?.no_setting&&o.j.route&&o.j.ordered,'its journal names the default route the order was approved on, and no setting');
});
else notRun('PMC-16','An order approved on the default route (K-158): this chain has no default route yet.',['C10-ENGINE\'s default approval route in the chain']);

// ======================================================================== goods bought without an order (K-138): the purchase carries its own approval
const DIRECT=(await admin`SELECT to_regprocedure('api.record_direct_purchase(text,uuid,jsonb,text)') IS NOT NULL d`)[0].d;
if(DIRECT)await test('PMC-17',async(o,ok)=>{
  await A.grant('shop','RecordDirectPurchase');
  const balance=async role=>(await admin`SELECT coalesce(sum(l.debit_base-l.credit_base),0)::numeric(38,8)::text b FROM fin.journal_line l JOIN fin.journal j ON (j.tenant_id,j.id)=(l.tenant_id,l.journal_id)
      WHERE l.tenant_id=${A.T} AND j.entity_id=${F.EA.E} AND l.account_id=api._account_role_at(${A.T}::uuid,${F.EA.E}::uuid,NULL,${role},clock_timestamp())`)[0].b;
  const before=await balance('GOODS_RECEIVED_NOT_INVOICED');
  const d=await F.direct([[F.I.flour,'4','25']]),bill=(price,over={})=>F.bill(d.po,[d.r],[{qty:'4',price,alloc:[[d.r.lines[0],'4']]}],over);
  let v;const x=await nw(async()=>{v=await F.match('clerk',A,bill('25'));});o.out=x.out;o.changed=writes(x.changed);ok(x.out==='OK'&&same(o.changed,POSTED),'the bill of a direct purchase posts');
  const p=await F.projection(v);
  [o.j]=await admin`SELECT m.state, trim_scale(i.original_amount)::text AS owed, coalesce(j.policy_version_id,j.default_route_id)=coalesce(e.policy_version_id,e.default_route_id) AS approval
    FROM pur.invoice_match m JOIN fin.journal j ON j.occurrence_id=m.occurrence_id JOIN fin.open_item i ON i.id=${p.open_item_ids[0]}
    JOIN ops.occurrence oc ON oc.tenant_id=m.tenant_id AND oc.origin_namespace='pur.purchase_order' AND oc.origin_id=${d.po.id}::text
    JOIN ops.command_receipt c ON c.occurrence_id=oc.id AND c.action_key='RecordDirectPurchase' JOIN pol.effect_enforcement e ON e.id=(c.result_projection->>'enforcement_id')::uuid WHERE m.id=${v.result_id}`;
  ok(o.j?.state==='MATCHED'&&Number(o.j.owed)===100&&o.j.approval&&p.open_item_ids.length===1,'one payable of 100, posted on the approval of that purchase');
  o.gr=(await balance('GOODS_RECEIVED_NOT_INVOICED'));ok(o.gr===before,'goods received without a bill: back to where it was before the purchase');
  o.again=await refusal(()=>F.match('clerk',A,bill('25')));ok(o.again!=='OK','the same goods are not billed twice');
});
else notRun('PMC-17','The bill of goods bought without an order (K-138): this chain has no RecordDirectPurchase yet.',['C10-ENGINE\'s direct purchase in the chain']);

notRun('PMC-15','Not built in r1: the release of a bill held for its price, its quantity, the order or its limit; payment terms per supplier; tax; another currency; more than one payable account on a bill; the document behind a release for the second person\'s screen; real bills.',
  ['the price variance rule and its account (K-140)','an approval above the order for a bill (own card)','payment terms per supplier','the tax rule (B07)','the FX rate rule','K-156 document of a money approval','Operational Activation']);

await finish('b04_pmc_postgres');
