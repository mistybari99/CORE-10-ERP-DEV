// UI slice UI-B04-S1 (PROVISIONAL: the S1 writers are on b04/workspace af3476a, not canonical): the Books screen. UI-13 read and the console
// route over the REAL native writers DefineFiscalPeriod and PublishChartOfAccounts (067, D-36) and the merged B02 request lifecycle (052
// request_action, review_action). Real PostgreSQL, an ACTUAL restricted LOGIN role (member of c10_app_writer), SYNTHETIC data only.
// FIXTURE setup: the approval route (lib-ui-money.mjs), the two actions registered as NONMONETARY requests, one legal entity, and one
// registered synthetic chart of accounts (lib-ui-chart.mjs: the console has no screen for chart registration; C/299 is HELD). Everything
// after that goes through the console route.
//   UB1-01 read: a holder of either S1 action reads the books (the company with its next chart revision 0; the registered chart with its 4
//          accounts); a member without either and a non-member are refused; reads write nothing.
//   UB1-02 fiscal period: the accountant asks for approval of exactly this period (receipt names the request, SUBMITTED); not in their own
//          review queue; both reviewers approve on the Reviews screen; the books list the approval as approved, unused, the accountant's;
//          the period is set up from it (OPEN, listed); the approval is then used; using it again is a conflict (request_already_adopted);
//          a date that does not exist is refused before the database; an approved period that overlaps is refused in words (23P01);
//          nothing written by a refusal.
//   UB1-03 chart: an approval to publish the registered chart as revision 0; two reviews; publish -> the plan, the 4 accounts, next revision
//          1; an approved request still naming revision 0 is refused (chart_revision_not_next) with nothing written.
//   UB1-04 held and refused: registering a chart is HELD EVIDENCE_PRODUCER_HELD before the database; a member without the action asking for
//          an approval is refused (not allowed); another member may not use the accountant's approval; nothing written.
//   UB1-05 not on canonical (runs last: it removes the UI-13 read and the two writers): the read and every S1 step are HELD
//          B04_NOT_ON_CANONICAL, never a generic failure; nothing written.
// Usage: node ui/tests/ui-b04s1-postgres.mjs <unix-socket-dir> <database>
import {uiHarness} from './lib-ui.mjs';
import {moneyFixtures,ROUTE_MEMBERS,DAY} from './lib-ui-money.mjs';
import {chartFixtures,chartDocument,SMALL_SHOP_ACCOUNTS} from './lib-ui-chart.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('ub1',['owner','accountant','clerk','viewer','outsider',...ROUTE_MEMBERS],{socketDir,database});
const {admin,w,census,delta,test,setup,finish,bearer,verify,key}=H;
const empty=d=>Object.keys(d).length===0;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
const iso=t=>new Date(t).toISOString();
let ok=false;
try{
  const {A}=await setup({A:['owner','accountant','clerk','viewer',...ROUTE_MEMBERS],B:['outsider']});
  await H.normalMode();
  await H.demoMarker();
  const F=moneyFixtures(H,A);
  await F.routeMoney(['PublishBudget']);
  for(const a of ['DefineFiscalPeriod','PublishChartOfAccounts','OpenEvidenceIntent','RegisterRuleDefinition'])await A.grant('accountant',a);
  for(const a of ['DefineFiscalPeriod','PublishChartOfAccounts'])await A.grant('clerk',a);
  const CH=chartFixtures(H,A,{who:'accountant'});
  await CH.registerActions();
  const E=await F.entity('Synthetic Books Ltd');
  // FIXTURE setup following 097 (FIN-079 MC04 correction): DefineFiscalPeriod at the entity's ENTITY leaf for both holders (lib-ui-money.mjs periodLeaf).
  await F.periodLeaf(E,['accountant','clerk']);
  const DEF=await CH.register(chartDocument(A.R,'synthetic-shop-chart',SMALL_SHOP_ACCOUNTS));
  const base={tenant_id:A.T,scope_id:A.R};
  const cmd=(who,op,input,k=key(op))=>call(who,op,{...base,input,idempotency_key:k});
  const read=(who,op)=>call(who,op,base);
  const rows=async(who,op)=>(await read(who,op)).body.rows??[];
  const books=who=>rows(who,'b04_books');
  const fillReview=r=>({request_id:r.id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
    route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id});
  const reviewBoth=async id=>{const out=[];for(const rv of ['rev1','rev2']){const r=(await rows(rv,'reviews')).find(x=>x.id===id);
    out.push(r?(await cmd(rv,'review_approve',{...fillReview(r),reason:'Synthetic: checked and agreed'})).body:null);}return out;};
  const approval=async id=>(await books('accountant')).find(r=>r.kind==='APPROVAL'&&r.id===id);
  const until=()=>iso(Date.now()+DAY);

  await test('UB1-01',async(o,ok)=>{
    const c0=await census();
    const b=await read('accountant','b04_books');o.status=b.status;
    const ent=b.body.rows?.find(r=>r.kind==='ENTITY'&&r.id===E),chart=b.body.rows?.find(r=>r.kind==='CHART'&&r.id===DEF);o.entity=ent;o.chart=chart;
    ok(b.status===200&&ent?.label==='Synthetic Books Ltd'&&Number(ent.revision)===0,'the company with its next chart revision 0');
    ok(chart?.label==='synthetic-shop-chart/1'&&chart.accounts===4&&chart.state==='CURRENT','the registered chart with 4 accounts, current');
    o.viewer=(await read('viewer','b04_books')).body;ok(o.viewer?.code==='not_authorized','a member without either action refused');
    o.outsider=(await read('outsider','b04_books')).body;ok(o.outsider?.code==='not_authorized','a non-member refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'reads write nothing');
  });

  let PERIOD_REVIEW;
  await test('UB1-02',async(o,ok)=>{
    const ask=await cmd('accountant','b04_request_period_approval',{entity_id:E,starts_on:'2027-01-01',ends_on:'2027-01-31',reason:'Synthetic: January books',valid_until:until()});
    o.ask=ask.body;const id=ask.body.receipt?.request_id;
    ok(ask.body.status==='COMMITTED'&&id&&ask.body.receipt.state==='SUBMITTED','asked: the receipt names the request');
    ok(!(await rows('accountant','reviews')).some(r=>r.id===id),'not in the requester\'s own queue');
    o.reviews=await reviewBoth(id);ok(o.reviews.every(r=>r?.status==='COMMITTED'),'both reviewers approve on the Reviews screen');
    const ap=await approval(id);o.approval=ap;
    ok(ap?.state==='APPROVED'&&ap.review_id&&ap.used===false&&ap.mine===true&&ap.starts_on==='2027-01-01'&&ap.ends_on==='2027-01-31'&&ap.entity_id===E,
      'listed as approved, unused, mine, with the approved dates');
    PERIOD_REVIEW=ap.review_id;
    const fill={entity_id:ap.entity_id,starts_on:ap.starts_on,ends_on:ap.ends_on,review_id:ap.review_id};
    const d=await cmd('accountant','b04_define_fiscal_period',fill);o.define=d.body;
    ok(d.body.status==='COMMITTED'&&d.body.receipt?.state==='OPEN'&&d.body.receipt.request_id===id,'the period is set up: OPEN, from that request');
    const b=await books('accountant');o.period=b.find(r=>r.kind==='PERIOD'&&r.entity_id===E);
    ok(o.period?.label==='Synthetic Books Ltd · 2027-01-01 – 2027-01-31'&&o.period.state==='OPEN','listed with the company');
    ok((await approval(id))?.used===true,'the approval is used');
    const c0=await census();
    o.again=(await cmd('accountant','b04_define_fiscal_period',fill)).body;
    ok(o.again.code==='conflict'&&o.again.reason==='request_already_adopted','using it again: a conflict, rule named');
    o.bad_date=(await cmd('accountant','b04_request_period_approval',{entity_id:E,starts_on:'2027-02-30',ends_on:'2027-03-31',reason:'Synthetic',valid_until:until()})).body;
    ok(o.bad_date.code==='invalid_request','a date that does not exist is refused before the database');
    o.changed=delta(c0,await census());ok(empty(o.changed),'refusals wrote nothing');
    // an approved period that overlaps January: refused in words (23P01), nothing written
    const ov=await cmd('accountant','b04_request_period_approval',{entity_id:E,starts_on:'2027-01-15',ends_on:'2027-02-10',reason:'Synthetic: overlap',valid_until:until()});
    await reviewBoth(ov.body.receipt.request_id);const oa=await approval(ov.body.receipt.request_id);
    const c1=await census();
    o.overlap=(await cmd('accountant','b04_define_fiscal_period',{entity_id:E,starts_on:oa.starts_on,ends_on:oa.ends_on,review_id:oa.review_id})).body;
    ok(o.overlap.code==='refused_invalid'&&o.overlap.reason==='fiscal_period_overlap','an overlapping period: refused, rule named');
    o.overlap_changed=delta(c1,await census());ok(empty(o.overlap_changed),'nothing written');
  });

  await test('UB1-03',async(o,ok)=>{
    const req={entity_id:E,revision:0,account_definition_ref:DEF,effective_from:'2027-01-01'};
    const ask=await cmd('accountant','b04_request_chart_approval',{...req,reason:'Synthetic: first chart',valid_until:until()});o.ask=ask.body;
    const id=ask.body.receipt?.request_id;ok(ask.body.status==='COMMITTED'&&id,'asked');
    await reviewBoth(id);const ap=await approval(id);o.approval=ap;
    ok(ap?.state==='APPROVED'&&Number(ap.revision)===0&&ap.definition_id===DEF&&ap.effective_from==='2027-01-01','approved, with the revision, chart and date');
    // a second approval naming revision 0 too (asked before the first is used)
    const ask2=await cmd('accountant','b04_request_chart_approval',{...req,reason:'Synthetic: the same again',valid_until:until()});
    const id2=ask2.body.receipt?.request_id;await reviewBoth(id2);const ap2=await approval(id2);
    const p=await cmd('accountant','b04_publish_chart_of_accounts',{...req,review_id:ap.review_id});o.publish=p.body;
    ok(p.body.status==='COMMITTED'&&p.body.receipt?.account_plan_id,'published: the plan');
    const b=await books('accountant');
    o.accounts=b.filter(r=>r.kind==='ACCOUNT'&&r.entity_id===E).map(r=>`${r.label}:${r.account_kind}:${r.currency??''}`).sort();
    ok(JSON.stringify(o.accounts)===JSON.stringify(['1000:ASSET:','1100:ASSET:XTS','2000:LIABILITY:','4000:INCOME:'].map(x=>'Synthetic Books Ltd · '+x)),'the four accounts');
    o.plan=b.find(r=>r.kind==='PLAN'&&r.entity_id===E);ok(o.plan?.label==='synthetic-shop-chart/1'&&Number(o.plan.revision)===0,'the plan, revision 0');
    ok(Number(b.find(r=>r.kind==='ENTITY'&&r.id===E)?.revision)===1,'next revision is 1 now');
    const c0=await census();
    o.stale=(await cmd('accountant','b04_publish_chart_of_accounts',{...req,review_id:ap2.review_id})).body;
    ok(o.stale.code==='refused_invalid'&&o.stale.reason==='chart_revision_not_next','an approval naming revision 0 again: refused, rule named');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });

  await test('UB1-04',async(o,ok)=>{
    const c0=await census();
    const h=await cmd('accountant','b04_register_chart_definition',{});o.held=h.body;
    ok(h.status===403&&h.body.code==='held'&&h.body.reason==='EVIDENCE_PRODUCER_HELD','registering a chart: HELD with its key');
    o.viewer=(await cmd('viewer','b04_request_period_approval',{entity_id:E,starts_on:'2027-02-01',ends_on:'2027-02-28',reason:'Synthetic',valid_until:until()})).body;
    ok(o.viewer.code==='not_authorized','a member without the action may not ask');
    // a fresh approval of the accountant's, used by another holder of the action
    const ask=await cmd('accountant','b04_request_period_approval',{entity_id:E,starts_on:'2027-02-01',ends_on:'2027-02-28',reason:'Synthetic: February',valid_until:until()});
    await reviewBoth(ask.body.receipt.request_id);const ap=await approval(ask.body.receipt.request_id);
    const c1=await census();
    o.clerk=(await cmd('clerk','b04_define_fiscal_period',{entity_id:E,starts_on:ap.starts_on,ends_on:ap.ends_on,review_id:ap.review_id})).body;
    // measured at 2787428: the writer's 052 adoption check refuses the adopter (adopter_not_requester, 42501), shown as not_authorized
    ok(o.clerk.code==='not_authorized'&&o.clerk.status===undefined,'another member may not use the accountant\'s approval');
    o.changed=delta(c1,await census());ok(empty(o.changed),'nothing written');
    o.before=delta(c0,c1);
  });

  await test('UB1-05',async(o,ok)=>{
    await admin`DROP FUNCTION api.ui_b04_books(text,uuid,uuid)`;
    await admin`DROP FUNCTION api.define_fiscal_period(text,uuid,jsonb,text)`;
    await admin`DROP FUNCTION api.publish_chart_of_accounts(text,uuid,jsonb,text)`;
    const c0=await census();
    const r=await read('accountant','b04_books');o.read=r.body;
    ok(r.status===409&&r.body.code==='held'&&r.body.reason==='B04_NOT_ON_CANONICAL','read: HELD B04_NOT_ON_CANONICAL');
    for(const [op,input] of [['b04_request_period_approval',{entity_id:E,starts_on:'2027-03-01',ends_on:'2027-03-31',reason:'Synthetic',valid_until:until()}],
      ['b04_define_fiscal_period',{entity_id:E,starts_on:'2027-03-01',ends_on:'2027-03-31',review_id:PERIOD_REVIEW}],
      ['b04_request_chart_approval',{entity_id:E,revision:1,account_definition_ref:DEF,effective_from:'2027-03-01',reason:'Synthetic',valid_until:until()}],
      ['b04_publish_chart_of_accounts',{entity_id:E,revision:1,account_definition_ref:DEF,effective_from:'2027-03-01',review_id:PERIOD_REVIEW}]]){
      const x=await cmd('accountant',op,input);o[op]=x.body;
      ok(x.status===409&&x.body.code==='held'&&x.body.reason==='B04_NOT_ON_CANONICAL',op+': HELD B04_NOT_ON_CANONICAL');
    }
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });
  ok=true;
}catch(e){console.error(e);H.OUT.setup={status:'FAIL',failed:[String(e?.stack??e).slice(0,1500)]};}
const pass=await finish('ui_b04s1_postgres');
process.exit(ok&&pass?0:1);
