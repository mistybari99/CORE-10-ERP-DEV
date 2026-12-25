// What a business asks for a return: the customer's slip and a time limit (migrations 178, 179 and 184 PLACEHOLDER; K-170 (3) and (5), K-181, H-21.34, H-20.3), receipt key b05_return_choices_postgres.
// Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain. The slip is opened and registered by C-301 and C-299, approvals by request_effect_approval
// and cast_review. Time is moved by hand, inside this throwaway database only: the day a sale was made and the day somebody asked.
//   RC-01  structure: the two choices and their defaults, the second line on both returns, the action of the slip, what stays private.
//   RC-02  nobody chose: a whole sale and some goods come back without a paper, whatever their age; the screen is told so.
//   RC-03  the slip: opened and registered at the shop of the sale by who may; one document per slip; every malformed one with the first wrong member.
//   RC-04  paper required, a whole sale: none, and another kind of paper, are refused when it is asked and when it is done; the right slip stays by link.
//   RC-05  paper required, some goods: the same; a slip of another return names what differs.
//   RC-06  a slip proves one return: the same goods again need their own; two at once, one goes through.
//   RC-07  paper not required: a slip that is given must still be the right one; another paper is kept as before.
//   RC-08  the time limit in days of the business: the last day goes, the day after does not; 0 is the day of the sale; the last day is told.
//   RC-09  the day somebody asked counts: a slow approval costs nothing; a request from before the limit is measured too; the database refuses it itself.
//   RC-10  the choices: kept when not sent, taken back with false and null, replayed, refused when malformed or unchanged, for this business only.
//   RC-11  the money of an allowed return is given back after the last day and without a paper of its own.
//   RC-12  another tenant's slip is unknown here; without the live synthetic marker no slip is registered.
//   RC-13  the number on the slip proves one return of a shop: a whole sale and some goods alike, in any writing; another shop has its own; another paper has none.
//   RC-14  two sales at once with one number: one comes back, the other changes nothing; the database refuses it itself, whatever the writer has looked at.
//   RC-15  the number is told to who approves, beside the paper, and stands with the return on the sale's page.
// Usage: node tests/b05-return-choices-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,refusal,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';
import {salesFixtures,withDetail,empty,iso,sleep,sha} from './b05-sales-fixtures.mjs';

const H=await harness('b05rc',['boss','mina','kash','nob','other']),database=process.argv[4];
const {admin,P,S,key,as,nw,test,setup,finish}=H,F=salesFixtures(H,'b05rc'),AUTH='42501:authority held';
const NEED='23514:return_paper_required',WRONG='23514:return_slip_mismatch',USED='23505:return_slip_used',TWICE='23505:return_slip_no_used',LATE='23514:return_too_late',INVALID='23514:sales_settings_request_invalid',DOC='23514:sale_return_slip_invalid',NOGRANT=AUTH+' [NO_CURRENT_GRANT]';
const worlds=await setup({a:[...ROUTE_MEMBERS,'boss','mina','kash','nob'],b:[...ROUTE_MEMBERS,'other']},{beforePin:async o=>({sale:await H.routePolicy(o.a,'CommitOrder'),cash:await H.routePolicy(o.a,'RecordCashTender'),whole:await H.routePolicy(o.a,'CancelOrder'),part:await H.routePolicy(o.a,'AcceptReturn'),out:await H.routePolicy(o.a,'RecordVerifiedRefund')})});
const A=worlds.a,B=worlds.b,POL=worlds.extra.sale.policyVersionId,{sell,cancel,accept,tender,refund,askReturn,vote,approveReturn}=F;

await test('RC-01',async(o,ok)=>{
  o.cols=(await admin`SELECT a.attname||':'||format_type(atttypid,atttypmod)||':'||attnotnull||':'||coalesce(pg_get_expr(d.adbin,d.adrelid),'-') c FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=attrelid AND d.adnum=attnum
    WHERE attrelid='com.sales_setting'::regclass AND attname LIKE 'return_%' ORDER BY 1`).map(r=>r.c);
  ok(o.cols.join()==='return_days_limit:integer:false:-,return_paper_required:boolean:true:false','not required, and no limit, until somebody chooses');
  o.trg=(await admin`SELECT tgrelid::regclass||':'||tgenabled::text||':'||tgtype n FROM pg_trigger WHERE tgname='check_return_in_time' ORDER BY 1`).map(r=>r.n);
  ok(o.trg.join()==='com.order_cancellation:O:7,com.return_case:O:7','the limit stands before each row of both returns');
  for(const f of ['api.set_sales_settings(text,uuid,jsonb,text)','api.sales_settings(text,uuid,uuid)','api.ui_sales_setup(text,uuid,uuid,uuid,uuid,text)','api.ui_sale(text,uuid,uuid,uuid)','api.open_evidence_intent(text,uuid,jsonb,text)','api.register_evidence_artifact(text,uuid,jsonb,text)'])
    {const z=await F.fn(f);ok(z.def&&z.owner==='c10_definer'&&z.app&&!z.pub&&!z.reader,f+': definer-owned, for the application writer only');}
  for(const f of ['api._return_slip_facts(text,jsonb)','api._return_last_day(uuid,uuid)','api._return_in_time(uuid,uuid,timestamptz)','api._return_paper_stands(uuid,uuid,uuid,text,jsonb)'])ok(F.isPrivate(await F.fn(f)),f+': private');
  for(const f of ['com.check_return_in_time()','ops.sale_return_slip_violation(bytea)','ops.sale_return_slip_schema()']){const z=await F.fn(f);ok(!z.def&&!z.pub&&!z.app&&!z.reader,f+': no way in from outside');}
  const k=o.k1=await F.k1('RegisterSaleReturnEvidence');ok(k.s==='SUPPORTED'&&k.sk==='NONMONETARY'&&k.h==='register_evidence_artifact'&&!k.f&&k.k5==='MANDATORY:{register_evidence_artifact}','the action: SUPPORTED, no money, no default grant');
});

await provisionIsolation(admin,database);await H.normalMode();await F.profileVersion();await F.profilesOn();
for(const Y of [A,B])for(const a of ['CreateSite','CreateLocation'])await Y.grant('owner',a);
for(const a of ['RegisterItem','PublishConversion','RegisterParty'])await A.grant('boss',a);for(const a of ['CancelOrder','AcceptReturn'])await A.grant('mina',a);
const pcs=await F.unit(A,'PCS','COUNT',0),X=await F.shop(A,{boss:'boss',owner:'owner',policy:POL}),Z=await F.shop(A,{boss:'boss',owner:'owner',policy:POL,name:'Synthetic other business',entity:X.E,code:'20'});
const S2=await F.site(A,'owner',X.B,'Synthetic second shop');await F.location(A,'owner',S2);
const cake=await F.item('boss',A,'Synthetic cake',pcs);await F.profile('boss',A,X.B,cake,pcs);await sleep(400);await X.stock(cake,pcs,500,2500);await X.publish([[cake,pcs,'10']]);await X.set({customer_credit_allowed:true});
for(const a of ['CommitOrder','RecordCashTender','RecordVerifiedRefund'])await F.grantAt(A,'kash',a,X.S.scope);
for(const s of [X.S,S2])for(const a of ['CancelOrder','AcceptReturn','OpenEvidenceIntent','RegisterSaleReturnEvidence'])await F.grantAt(A,'mina',a,s.scope);await F.grantAt(A,'nob','OpenEvidenceIntent',X.S.scope);
const SH=await F.openShift(A,X.S,'kash',X.a.CASH),RAHIM=await F.party('boss',A,[{role_key:'customer'}],'Synthetic Rahim');
const bill=(n=4)=>sell('kash',A,X.order(SH,[[cake,pcs,n]],{customer_id:RAHIM})).then(r=>r.order_id),line=id=>admin`SELECT id FROM com.order_line WHERE order_id=${id}`.then(r=>r[0].id);
const whole=(order_id,over={})=>({order_id,reason:'Synthetic: brought back',...over});
const some=async(order_id,qty=1,over={})=>({order_id,reason:'Synthetic: brought back',return_lines:[{original_line_id:await line(order_id),qty:String(qty),uom_id:pcs,condition:'GOOD',disposition:'RESTOCK'}],...over});
const cmd=q=>q.return_lines?'AcceptReturn':'CancelOrder',go=(q,ik)=>(q.return_lines?accept:cancel)('mina',A,q,...(ik?[ik]:[]));
// the slip of a return, as the counter makes it
const text=(q,over={})=>JSON.stringify({schema:'c268.sale-return-slip.synthetic.r1',label:'SYNTHETIC return slip (NOT OPERATIONAL)',command:cmd(q),paper_no:'R-'+uuid().slice(0,6),request:q,...over});
const open=(t,{who='mina',s=X.S,...over}={})=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${A.T}::uuid,${tx.json({scope_id:s.scope,intent_kind:'SALE_RETURN',intent_key:'rs-'+uuid().slice(0,12),target_key:'sale_return',version_key:'c268-r1',
  target_digest:sha(t),expires_at:iso(3_600_000),...over})}::jsonb,${key('intent')})`).then(r=>r[0].intent_id);
const register=(t,intent,{who='mina',s=X.S,...over}={})=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${A.T}::uuid,${tx.json({scope_id:s.scope,kind:'SALE_RETURN_SLIP',subject_kind:'SALE_RETURN_INTENT',subject_id:intent,
  quarantined_object_ref:`${A.T}/${uuid()}`,expected_content_hash:sha(t),captured_at:iso(-1000),source_description:'SYNTHETIC return slip (NOT OPERATIONAL)',content_base64:Buffer.from(t).toString('base64'),...over})}::jsonb,${key('art')})`).then(r=>r[0].artifact_id);
const slip=async(q,over={},o={})=>{const t=text(q,over);return register(t,await open(t,o),o);};
const withSlip=async(q,over,o)=>{const e=await slip(q,over,o);return q.return_lines?{...q,evidence_ids:[e]}:{...q,evidence_id:e};};
const other=async(Y=A)=>(await H.seedEvidence(Y.T,Y.R,Y.vf,{key:'paper-'+uuid().slice(0,8),body:JSON.stringify({synthetic_photo:uuid()})})).artifact;
const setup0=()=>as('boss',tx=>tx`SELECT * FROM api.sales_settings(${S('boss')},${A.T}::uuid,${X.B.id}::uuid)`).then(r=>r[0]);
const rules=id=>as('kash',tx=>tx`SELECT api.ui_sale(${S('kash')},${A.T}::uuid,${X.S.scope}::uuid,${id}::uuid) r`).then(r=>r[0].r.return_rules);
const day=(n=0)=>new Date(Date.now()+6*3600e3+n*864e5).toISOString().slice(0,10);
// the clock of one sale, and of who asked, by hand
const byHand=f=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx);});
const soldAt=(id,t)=>byHand(tx=>tx`UPDATE com.customer_order SET sold_at=${t}::timestamptz WHERE id=${id}`),dhaka=(n,h)=>`${day(n)} ${h}+06`;
const no=ok=>async(label,want,f)=>{const x=await nw(f),d=await withDetail(f);ok(d===want&&empty(x.changed),label+': '+want+(d===want?'':' (got '+d+')'));};

await test('RC-02',async(o,ok)=>{
  const s=await setup0();ok(s.return_paper_required===false&&s.return_days_limit===null,'no paper, no limit');
  const a=await bill(),b=await bill();await soldAt(a,dhaka(-300,'12:00'));await soldAt(b,dhaka(-300,'12:00'));const r=o.rules=await rules(a);
  ok(r.paper_required===false&&r.days_limit===null&&r.last_day===null&&r.too_late===false,'the screen is told: nothing is asked');
  for(const q of [whole(a),await some(b)]){await approveReturn('mina',A,q);ok(await refusal(()=>go(q))==='OK',cmd(q)+': 300 days later, without a paper');}
});

await test('RC-03',async(o,ok)=>{
  const id=await bill(),q=whole(id),t=text(q,{paper_no:'R-17'}),it=await open(t),art=await register(t,it);
  const [v]=await admin`SELECT v.kind, v.subject_kind sk, v.intent_kind ik, v.scope_id=${X.S.scope}::uuid sc, t.subject_kind tk, t.subject_ref=${it}::uuid ref, t.sale_return_intent_id=${it}::uuid own, a.state FROM ops.artifact_provenance v JOIN ops.artifact_typed_subject t ON t.provenance_id=v.id
    JOIN ops.evidence_artifact a ON a.id=v.artifact_id WHERE v.artifact_id=${art}`;o.row=v;
  ok(v.kind==='SALE_RETURN_SLIP'&&v.sk==='SALE_RETURN_INTENT'&&v.ik==='SALE_RETURN'&&v.sc&&v.tk==='SALE_RETURN_INTENT'&&v.ref&&v.own&&v.state==='QUARANTINED','kept with the intent it answers, at the shop, not opened by anybody');
  const x=no(ok);
  await x('a second document for the same slip','23505:evidence_intent_already_consumed',()=>register(t,it));
  await x('who may not open it',NOGRANT,()=>open(t,{who:'kash'}));const mine=await open(t,{who:'nob'});await x('who may open but not register it',NOGRANT,()=>register(t,mine,{who:'nob'}));
  await x('another target','23514:evidence_intent_sale_return_target_invalid',()=>open(t,{target_key:'cash_count'}));
  await F.grantAt(A,'mina','OpenEvidenceIntent',X.B.scope);await x('not at a shop','23514:evidence_intent_sale_return_scope_not_site',()=>open(t,{s:X.B}));
  const part=await some(id),bad=async(label,want,body)=>{const i=await open(body);await x(label,`${DOC} [${want}]`,()=>register(body,i));};
  await bad('not a document','not_json','{');await bad('a list','not_object','[]');await bad('a member too many','members',text(q,{note:'x'}));await bad('no number on the paper','members',text(q,{paper_no:undefined}));
  await bad('another form','schema',text(q,{schema:'c201.cash-count-sheet.synthetic.r1'}));await bad('no label','label',text(q,{label:''}));for(const c of ['CommitOrder',7,null])await bad('another command '+c,'command',text(q,{command:c}));
  for(const p of ['',' R-1','R\n1','x'.repeat(81),17])await bad('a paper number '+JSON.stringify(p).slice(0,9),'paper_no',text(q,{paper_no:p}));
  await bad('not a request','request',text(q,{request:[]}));await bad('a slip that names a paper','request',text({...q,evidence_id:uuid()}));await bad('a slip that names an approval','request',text({...part,review_id:uuid()}));
  await bad('no reason','reason',text({...q,reason:' '}));await bad('no quantity','line 1: qty',text(await some(id,0)));await bad('the lines of the other command','return_lines',text(part,{command:'CancelOrder'}));
  await bad('a member twice','duplicate_member',text(q).replace('"label"','"command":"CancelOrder","label"'));await bad('a member of the request twice','duplicate_member',text(q).replace('"reason"',`"order_id":"${id}","reason"`));
  const long=text(q,{label:'x'.repeat(66000)}),li=await open(long);await x('too long','23514:evidence_artifact_size_invalid',()=>register(long,li));
});

await test('RC-04',async(o,ok)=>{
  const id=await bill(),q=whole(id),x=no(ok);await approveReturn('mina',A,q);          // approved while no paper was asked
  await X.set({return_paper_required:true});ok((await rules(id)).paper_required===true,'the screen is told');
  await x('approved without a paper, done now',NEED,()=>go(q));await x('asked without a paper',NEED,()=>askReturn('mina',A,q));
  const photo={...q,evidence_id:await other()};await x('another kind of paper is not the slip',NEED,()=>askReturn('mina',A,photo));
  const w=await withSlip(q);await x('a slip alone is no approval','C1E01:enforcement_held:APPROVAL_INVALID',()=>go(w));await approveReturn('mina',A,w);
  const k=key('back'),r=await go(w,k),[c]=await admin`SELECT evidence_id e FROM com.order_cancellation WHERE order_id=${id}`;ok(c.e===w.evidence_id,'taken back, the slip stays by link');
  const again=await go(w,k);ok(again.replayed&&again.cancellation_id===r.cancellation_id,'the same again under its key: the same answer');
});

await test('RC-05',async(o,ok)=>{
  const id=await bill(),id2=await bill(),q=await some(id,2),x=no(ok),ask=y=>()=>askReturn('mina',A,y),D=k=>`${WRONG} [${k}]`,use=async p=>({...q,evidence_ids:[await p]});
  await x('without a paper',NEED,ask(q));await x('another paper',NEED,ask(await use(other())));
  await x('a slip of another sale',D('order_id'),ask(await use(slip(await some(id2,2)))));await x('of another quantity',D('return_lines'),ask(await use(slip(await some(id,1)))));
  await x('of another reason',D('reason'),ask(await use(slip({...q,reason:'Synthetic: broken'}))));await x('of a whole sale',D('command'),ask(await use(slip(whole(id)))));
  await x('of another shop',D('site_id'),ask(await use(slip(q,{},{s:S2}))));
  await x('a whole sale with the slip of a part',D('command'),ask({...whole(id),evidence_id:await slip(q)}));
  // the slip says the same in another writing: 2.0 is 2
  const w={...q,evidence_ids:[await slip({...q,return_lines:[{...q.return_lines[0],qty:'2.0'}]})]};await approveReturn('mina',A,w);ok(await refusal(()=>go(w))==='OK','the right slip');
  const [c]=await admin`SELECT evidence_id e FROM com.return_case WHERE order_id=${id}`;ok(c.e===w.evidence_ids[0],'the slip stays by link');
});

await test('RC-06',async(o,ok)=>{
  const id=await bill(),q=await some(id),w=await withSlip(q),x=no(ok);await approveReturn('mina',A,w);ok(await refusal(()=>go(w))==='OK','one piece');
  await x('one more with the same slip, asked',USED,()=>askReturn('mina',A,w));await x('one more with the same slip, done',USED,()=>go(w));
  const w2=await withSlip(q);await approveReturn('mina',A,w2);
  const two=o.two=(await Promise.all([refusal(()=>go(w2)),refusal(()=>go(w2))])).sort();ok(two.join()===['23505:return_slip_used','OK'].sort().join(),'two at once with one slip: one');
  const [{n}]=await admin`SELECT count(*)::int n FROM com.return_case WHERE order_id=${id}`;ok(n===2,'two pieces came back, each with its own slip');
});

await test('RC-07',async(o,ok)=>{
  await X.set({return_paper_required:false});const id=await bill(),id2=await bill(),q=await some(id),x=no(ok);
  const wrong=await slip(await some(id2));await x('a wrong slip',`${WRONG} [order_id]`,()=>askReturn('mina',A,{...q,evidence_ids:[wrong]}));
  const e=await other(),p={...q,evidence_ids:[e]};await approveReturn('mina',A,p);ok(await refusal(()=>go(p))==='OK','another paper is kept');
  const p2={...await some(id2),evidence_ids:[e]};await approveReturn('mina',A,p2);ok(await refusal(()=>go(p2))==='OK','and may stand under more than one return, as before');
  const w=await withSlip(whole(await bill()));await approveReturn('mina',A,w);ok(await refusal(()=>go(w))==='OK','a slip nobody asked for, and right');
  // asked without a paper, then the business asks for one: the screen says that it has to be asked for again, and only as long as the choice stands
  const id3=await bill(),plain=await some(id3),asked=await as('mina',tx=>tx`SELECT * FROM api.request_effect_review(${S('mina')},${A.T}::uuid,${A.R}::uuid,'AcceptReturn',${tx.json(plain)},${iso(3_600_000)}::timestamptz,${key('ask')})`).then(r=>r[0].request_id);
  for(const v of ['rev1','rev2'])if((await vote(v,A,asked)).request_state==='APPROVED')break;const seen=async()=>as('mina',tx=>tx`SELECT api.ui_sale(${S('mina')},${A.T}::uuid,${X.S.scope}::uuid,${id3}::uuid) r`).then(r=>{const y=r[0].r.return_requests[0];return [y.can_finish,y.outdated].join();});
  o.seen=[await seen()];await X.set({return_paper_required:true});o.seen.push(await seen());await X.set({return_paper_required:false});o.seen.push(await seen());ok(o.seen.join('|')==='true,false|false,true|true,false','what was asked follows the choice');
});

await test('RC-08',async(o,ok)=>{
  await X.set({return_days_limit:2});const x=no(ok),t=k=>`${LATE} [${day(k)}]`,late=await bill(),last=await bill();
  await soldAt(late,dhaka(-3,'23:59:59.9'));await soldAt(last,dhaka(-2,'00:00'));const a=o.late=await rules(late),b=o.last=await rules(last);
  ok(a.days_limit===2&&a.last_day===day(-1)&&a.too_late===true&&b.last_day===day(0)&&b.too_late===false,'the screen is told the last day');
  await x('a whole sale the day after',t(-1),()=>askReturn('mina',A,whole(late)));const s=await some(late);await x('some goods the day after',t(-1),()=>askReturn('mina',A,s));
  const q=await some(last);await approveReturn('mina',A,q);ok(await refusal(()=>go(q))==='OK','on the last day, though more than 48 hours may have passed');
  await X.set({return_days_limit:0});const now=await bill(),y=await bill();await soldAt(y,dhaka(-1,'23:59:59'));
  await x('0 days, sold yesterday',t(-1),()=>askReturn('mina',A,whole(y)));const w=whole(now);await approveReturn('mina',A,w);ok(await refusal(()=>go(w))==='OK','0 days, sold today');
});

await test('RC-09',async(o,ok)=>{
  await X.set({return_days_limit:1});const x=no(ok);
  for(const make of [whole,some]){const id=await bill(),q=await make(id);await soldAt(id,dhaka(-1,'10:00'));const r=await approveReturn('mina',A,q);
    await soldAt(id,dhaka(-3,'10:00'));await x(cmd(q)+': asked after the last day',`${LATE} [${day(-2)}]`,()=>go(q));                       // the row itself is refused: the writer does not look at the clock
    await byHand(tx=>tx`UPDATE pol.action_request SET created_at=${dhaka(-2,'20:00')}::timestamptz WHERE id=${r}`);
    ok((await rules(id)).too_late===true,'nobody can ask for it any more');ok(await refusal(()=>go(q))==='OK',cmd(q)+': asked on the last day, done two days later');}
  await X.set({return_days_limit:null});const id=await bill(),q=whole(id);await soldAt(id,dhaka(-9,'10:00'));await approveReturn('mina',A,q);
  await X.set({return_days_limit:5});await x('the limit came after the request',`${LATE} [${day(-4)}]`,()=>go(q));await X.set({return_days_limit:9});ok(await refusal(()=>go(q))==='OK','and goes with a longer one');
});

await test('RC-10',async(o,ok)=>{
  await X.set({return_paper_required:true,return_days_limit:7});await X.set({customer_credit_allowed:false});let s=await setup0();ok(s.return_paper_required&&s.return_days_limit===7,'not sent: both stay');await X.set({customer_credit_allowed:true});
  const x=no(ok);await x('the same again','23514:sales_settings_unchanged',()=>X.set({return_paper_required:true,return_days_limit:7}));
  for(const v of ['yes',1,null])await x('paper '+JSON.stringify(v),`${INVALID} [return_paper_required]`,()=>X.set({return_paper_required:v}));
  for(const v of ['7',-1,1.5,3651,1e21,true,[7],{}])await x('days '+JSON.stringify(v),`${INVALID} [return_days_limit]`,()=>X.set({return_days_limit:v}));
  await X.set({return_days_limit:3650});ok((await setup0()).return_days_limit===3650,'ten years is the longest');await X.set({return_days_limit:0});ok((await setup0()).return_days_limit===0,'0 is a limit');
  await X.set({return_days_limit:null});s=await setup0();ok(s.return_days_limit===null&&s.return_paper_required,'null takes the limit away and leaves the paper');
  const k=key('opt'),q={business_id:X.B.id,expected_revision:Number(s.revision),return_paper_required:false,return_days_limit:30},a=await F.settings('boss',A,q,k),b=await F.settings('boss',A,q,k);ok(b.replayed&&a.setting_id===b.setting_id,'replayed');
  ok(await refusal(()=>F.settings('boss',A,{...q,return_days_limit:null},k))==='23505:idempotency_key_reused_with_different_payload','no limit is not the same as 30');
  await x('who may not',NOGRANT,()=>X.set({return_days_limit:1},'kash'));
  const u=await as('boss',tx=>tx`SELECT api.ui_sales_setup(${S('boss')},${A.T}::uuid,${X.B.scope}::uuid,${X.B.id}::uuid,NULL::uuid,NULL::text) r`).then(r=>r[0].r.settings);ok(u.return_paper_required===false&&u.return_days_limit===30,'the screen reads them');
  const z=await as('boss',tx=>tx`SELECT * FROM api.sales_settings(${S('boss')},${A.T}::uuid,${Z.B.id}::uuid)`).then(r=>r[0]);ok(z.return_paper_required===false&&z.return_days_limit===null,'the other business of the same owner has its own');
  o.first=(await admin`SELECT return_paper_required p, return_days_limit d FROM com.sales_setting WHERE business_id=${X.B.id} ORDER BY revision LIMIT 1`)[0];ok(o.first.p===false&&o.first.d===null,'the first revision stays as it was');
});

await test('RC-11',async(o,ok)=>{
  const id=await bill(2),t=await tender('kash',A,{cash_shift_id:SH,amount:'20',currency:'XTS',order_id:id}).then(r=>r.result_id),q=whole(id);await approveReturn('mina',A,q);const r=await go(q);
  await X.set({return_paper_required:true,return_days_limit:0});await soldAt(id,dhaka(-4,'10:00'));
  ok(await refusal(()=>refund('kash',A,{refund_id:r.cancellation_id,original_tender_id:t,amount:'20',currency:'XTS',cash_shift_id:SH}))==='OK','given back though the last day is over');
});

await test('RC-12',async(o,ok)=>{
  await X.set({return_days_limit:null});const id=await bill(),q=whole(id),x=no(ok),theirs=await other(B);await x("another tenant's paper",'23503:cancel_order_evidence_unknown',()=>askReturn('mina',A,{...q,evidence_id:theirs}));
  await x('another tenant reads no rules',AUTH,()=>as('other',tx=>tx`SELECT api.ui_sale(${S('other')},${A.T}::uuid,${X.S.scope}::uuid,${id}::uuid)`));
  const t=text(q),i=await open(t);
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');let h;try{h=await nw(()=>register(t,i));}finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}o.held=h.out;
  ok(h.out.startsWith('55000:HELD')&&empty(h.changed),'the marker is not live: no slip');o.again=await withDetail(()=>register(t,i));ok(o.again==='OK','and with it again, the slip');
});

await test('RC-13',async(o,ok)=>{
  o.cols=(await admin`SELECT attrelid::regclass||':'||format_type(atttypid,atttypmod)||':'||attnotnull c FROM pg_attribute WHERE attname='paper_no' AND attrelid IN ('com.return_case'::regclass,'com.order_cancellation'::regclass) ORDER BY 1`).map(r=>r.c);
  ok(o.cols.join()==='com.order_cancellation:text:false,com.return_case:text:false','both returns keep the number');
  o.trg=(await admin`SELECT tgrelid::regclass||':'||tgenabled::text||':'||tgtype n FROM pg_trigger WHERE tgname='check_return_slip_no' ORDER BY 1`).map(r=>r.n);ok(o.trg.join()==='com.order_cancellation:O:7,com.return_case:O:7','before each row of both');
  for(const f of ['api._return_slip_key(text)','api._return_slip_no(uuid,uuid)','api._return_slip_no_used(uuid,uuid,text)'])ok(F.isPrivate(await F.fn(f)),f+': private');
  {const z=await F.fn('com.check_return_slip_no()');ok(!z.def&&!z.pub&&!z.app&&!z.reader,'the second line: no way in from outside');}
  const x=no(ok),done=async(q,paper_no)=>{const w=await withSlip(q,{paper_no});await approveReturn('mina',A,w);return refusal(()=>go(w));};
  const a=await bill(),b=await bill(),c=await bill(),pa=await some(a),pb=await some(b);ok(await done(pa,'R-77')==='OK','R-77 proves a return');
  for(const [n,q,what] of [['R-77',pb,'another sale'],['r-77',pb,'small letters'],['Ｒ-77',pb,'full width'],['R-৭৭',pb,'Bangla digits'],['R-77',pa,'the same sale'],['R-77',whole(c),'a whole sale']]){const w=await withSlip(q,{paper_no:n});await x('R-77 again, '+what,TWICE,()=>askReturn('mina',A,w));}
  for(const n of ['R-7','R-777','R/77'])ok(await done(await some(b),n)==='OK',n+' is another number');
  ok(await done(whole(c),'W  1')==='OK','a whole sale with W 1');{const w=await withSlip(pb,{paper_no:'w 1'});await x('and w 1 for some goods',TWICE,()=>askReturn('mina',A,w));}
  o.kept=(await admin`SELECT paper_no n FROM com.return_case WHERE order_id=${a} UNION ALL SELECT paper_no FROM com.order_cancellation WHERE order_id=${c}`).map(r=>r.n);ok(o.kept.join()==='R-77,W  1','kept as it is written on the paper');
  await X.set({return_paper_required:false});const e=(await H.seedEvidence(A.T,A.R,A.vf,{key:'photo-'+uuid().slice(0,8),body:JSON.stringify({synthetic_photo:uuid(),paper_no:'R-77'})})).artifact,p={...await some(b),evidence_ids:[e]};await approveReturn('mina',A,p);ok(await refusal(()=>go(p))==='OK'&&(await admin`SELECT paper_no n FROM com.return_case WHERE evidence_id=${e}`)[0].n===null,'another paper has no number');
  // the other shop has its own book of slips: one of its sales, moved there by hand
  const far=await bill();await byHand(tx=>tx`UPDATE com.customer_order SET site_id=${S2.id} WHERE id=${far}`);o.far=(await admin`SELECT api._return_slip_no_used(${A.T}::uuid,${X.S.id}::uuid,'R-77') here, api._return_slip_no_used(${A.T}::uuid,${S2.id}::uuid,'R-77') there`)[0];
  ok(o.far.here&&!o.far.there,'the other shop has not used it');
});

await test('RC-14',async(o,ok)=>{
  const n='R-900',ws=[];for(const make of [some,whole]){const w=await withSlip(await make(await bill()),{paper_no:n});await approveReturn('mina',A,w);ws.push(w);}
  const two=o.two=(await Promise.all(ws.map(w=>refusal(()=>go(w))))).sort();ok(two.join()===['OK',TWICE].sort().join(),'one number, two sales at once: one ('+two.join()+')');
  const [{k}]=await admin`SELECT (SELECT count(*) FROM com.return_case WHERE paper_no=${n})::int+(SELECT count(*) FROM com.order_cancellation WHERE paper_no=${n})::int k`;ok(k===1,'one return has it');
  const lost=ws[two[0]===TWICE&&await admin`SELECT 1 FROM com.return_case WHERE paper_no=${n}`.then(r=>r.length)?1:0],x=no(ok);await x('again',TWICE,()=>go(lost));
  // whoever comes second waits: until the first is done the number is held, in its key and for this shop
  const h=await withSlip(await some(await bill()),{paper_no:'R-৯০২'});await approveReturn('mina',A,h);
  o.held=await as('mina',async tx=>{await tx`SELECT * FROM api.accept_return(${S('mina')},${A.T}::uuid,${tx.json(h)}::jsonb,${key('held')})`;
    return (await tx`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND granted AND ((classid::bigint<<32)|objid::bigint)=hashtextextended(${'com.return_slip_no:'+A.T+':'+X.S.id+':r-902'},0)`)[0].n;});ok(o.held===1,'the number is held until the return is done');
  // the writer's own look taken away: the row is refused all the same
  const w=await withSlip(await some(await bill()),{paper_no:'R-901'});await approveReturn('mina',A,w);const v=await withSlip(whole(await bill()),{paper_no:'R-901'});await approveReturn('mina',A,v);ok(await refusal(()=>go(w))==='OK','R-901');
  const [{d}]=await admin`SELECT pg_get_functiondef('api._return_paper_stands(uuid,uuid,uuid,text,jsonb)'::regprocedure) d`,line=d.split('\n').filter(l=>l.includes('return_slip_no_used'));ok(line.length===1,'one line looks at it');
  await admin.unsafe(d.replace(line[0],''));try{await x('the database itself',TWICE,()=>go(v));}finally{await admin.unsafe(d);}
});

await test('RC-15',async(o,ok)=>{
  const id=await bill(),q=await withSlip(await some(id),{paper_no:'R-৫৫'}),names=async ids=>(await admin`SELECT * FROM api._ui_names(${A.T}::uuid,${ids}::uuid[],false)`).map(r=>r.facts);
  o.names=await names([q.evidence_ids[0]]);ok(o.names.length===1&&o.names[0].document_kind==='SALE_RETURN_SLIP'&&o.names[0].paper_no==='R-৫৫'&&!!o.names[0].registered_at,'who approves is told the number');
  const e=await other();ok(!('paper_no' in (await names([e]))[0]),'another paper: nothing is said of a number');
  const page=order=>as('mina',tx=>tx`SELECT api.ui_sale(${S('mina')},${A.T}::uuid,${X.S.scope}::uuid,${order}::uuid) r`).then(r=>r[0].r);
  await approveReturn('mina',A,q);await go(q);o.page=(await page(id)).returns.map(r=>r.paper_no);ok(o.page.join()==='R-৫৫','the sale tells it with the return');
  const w=await withSlip(whole(await bill()),{paper_no:'R-56'});await approveReturn('mina',A,w);await go(w);ok((await page(w.order_id)).cancellation.paper_no==='R-56','and with a whole sale taken back');
  const bare=whole(await bill());await approveReturn('mina',A,bare);await go(bare);ok((await page(bare.order_id)).cancellation.paper_no===null,'no paper: no number');
});
await finish('b05_return_choices_postgres');
