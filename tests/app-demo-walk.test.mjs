// The demo path walked by hand on the pages (Center H-21.39, H-21.35 (3)): every step is a press or a field at 390 px, in Bangla, by the person whose step it is.
//   method of cost -> opening stock -> order -> goods received (part of them) -> bill -> bank account and payment (with something paid ahead) ->
//   a running cost of the shop -> the clerk's two jobs -> customers, rules, prices, drawer -> a sale, its cash and the change -> the whole sale taken back and
//   its cash given back -> a sale on credit, a part of it taken back, the rest paid -> a safe added and money put into it -> another sale -> the drawer counted
//   and closed -> the day -> ten cakes sent to the other shop, eight taken in by the clerk there, two settled as lost with another person's approval ->
//   three of the cakes that arrived sold in that shop -> the books.
// tests/app-demo-slice1.test.mjs and tests/app-demo-sale.test.mjs walk the same path through the public route. They could not see that a page opened the wrong
// shop, or that a seller whose rights are complete for the route finds no place at the counter (#112, 8084754074 and 8084811526). This one does.
// The workspace is the demo bakery as Protected DEV has it, with its five people and nobody else. The Owner gives the clerk
// both jobs of a seller on the page; nothing is written past the pages. The goods sold are opening stock, not produced. Goods
// made here have a walk of their own: tests/app-demo-making-walk.test.mjs. The people, the phone and the app: ui/tests/lib-demo-walk.mjs. SYNTHETIC data only.
import assert from 'node:assert/strict';
import test from 'node:test';
import {STOCK_RULE,walkDemo} from '../ui/tests/lib-demo-walk.mjs';
import {withPostgres} from '../ui/tests/lib-ui-money.mjs';

const STEPS=['method','opening','order','receipt','bill','payment','running_cost','rights','settings','prices','drawer','sale','taken_back','on_credit','part_back','credit_paid','safe','handover','day','sent','arrived','settled','showroom','books','next_release'];
const WALK=STOCK_RULE+String.raw`
    # ------------------------------------------------------------------ the first stock, by name: goods made elsewhere, not produced here
    page=turn(CLERK)
    for n,(shop,item,qty,price) in enumerate([('১','ময়দা','১০০','৬০'),('১','চিনি','৪০','১১০'),('২','ময়দা','৩০','৬২'),('১','কেক','২০','৩০'),('১','পাউরুটি','৬০','১৫'),('১','বিস্কুট','১০','১৮০')]):
        if n: press(page,t('ap.addItem'))
        choose(page,f'#open-{n}-place','শাখা '+shop); choose(page,f'#open-{n}-item',item); page.locator(f'#open-{n}-qty').fill(qty); page.locator(f'#open-{n}-price').fill(price)
    press(page,t('ap.desk.reviewReceipt')); says(page,'১৫,৫৬০'); shot(page,'opening-read')
    press(page,t('ap.open.save'))
    page=turn(OWNER); press(page,t('ap.desk.ask')); approve()
    page=turn(OWNER); press(page,t('ap.desk.postOpening')); done('opening',page)

    # ------------------------------------------------------------------ an order, and fewer eggs than were ordered
    page=turn(OWNER); choose(page,'#supplier','সরবরাহকারী'); choose(page,'#line-0-item','ময়দা'); page.locator('#line-0-qty').fill('৫০'); page.locator('#line-0-price').fill('৬৬')
    press(page,t('ap.addItem')); choose(page,'#line-1-item','ডিম'); page.locator('#line-1-qty').fill('৩০০'); page.locator('#line-1-price').fill('১২')
    press(page,t('ap.desk.ask')); approve()
    page=turn(OWNER); press(page,'৳৬,৯০০',exact=False); press(page,t('ap.desk.giveOrder')); done('order',page)

    page=turn(OWNER); choose(page,'#site','শাখা ১')
    expect(page.locator('#site option:checked')).to_have_text('ডেমো শাখা ১')         # the shop that was chosen, at the first press
    press(page,'PO-',exact=False); page.locator('#noteNo').fill('DEMO-DN-1'); page.locator('#got-0-qty').fill('৫০'); page.locator('#got-1-qty').fill('২৮০')
    press(page,t('ap.desk.reviewReceipt')); press(page,t('ap.desk.saveReceipt')); says(page,t('ap.desk.receiptSaved')); done('receipt',page)

    # ------------------------------------------------------------------ the bill, the account that pays, more paid than owed
    page=turn(OWNER)
    if page.get_by_role('button',name='PO-').count(): press(page,'PO-',exact=False)
    page.locator('#billNo').fill('DEMO-INV-1'); page.locator('#billDate').fill(page.evaluate("new Date(Date.now()+6*3600000).toISOString().slice(0,10)"))
    page.locator('#bill-0-qty').fill('৫০'); page.locator('#bill-0-price').fill('৬৬'); press(page,t('ap.desk.reviewReceipt')); says(page,'৩,৩০০')
    press(page,t('ap.desk.saveBill')); says(page,t('ap.desk.billPosted')); done('bill',page)
    page=turn(OWNER); press(page,t('ap.desk.bankNew')); page.locator('#bankName').fill('demo-bank'); page.locator('#bankLast').fill('0001'); choose(page,'#account','১২০০'); page.locator('#reason').fill(WHY)
    press(page,t('ap.desk.ask')); approve(); page=turn(OWNER); press(page,t('ap.desk.bankAdd'))
    page=turn(OWNER); press(page,'সরবরাহকারী',exact=False); choose(page,'#bank','demo-bank'); page.locator('#bankRef').fill('DEMO-TXN-1'); page.locator('#amount').fill('৩৫০০')
    page.wait_for_timeout(max(0,60000-page.evaluate('Date.now()%60000'))+3000)         # the paper says the minute, and the bill comes first
    page.locator('#paidAt').fill(page.evaluate("new Date(Date.now()+6*3600000).toISOString().slice(0,16)")); press(page,t('ap.desk.payAll')); press(page,t('ap.desk.reviewReceipt')); says(page,'৳২০০')
    press(page,t('ap.desk.ask')); approve()
    page=turn(OWNER); press(page,'৳৩,৫০০',exact=False); press(page,t('ap.desk.payNow')); says(page,t('ap.desk.paid')); done('payment',page)

    # ------------------------------------------------------------------ a running cost out of the Owner's own pocket
    COST=SHOP+'/money/S13/f/operating_expenses'; page=open_(OWNER,COST); press(page,t('ap.cost.new')); page.locator('#what').fill('কাল্পনিক দোকান ভাড়া'); choose(page,'#account','৫৫০০')
    page.locator('#from').select_option('OWNER'); calm(page); page.locator('#amount').fill('১২০.৫'); press(page,t('ap.cost.saveVoucher')); press(page,t('ap.desk.ask')); approve()
    page=open_(OWNER,COST); press(page,'কাল্পনিক দোকান ভাড়া',exact=False); press(page,t('ap.cost.save')); says(page,t('ap.cost.saved')); done('running_cost',page)

    # ------------------------------------------------------------------ the Owner gives the clerk two jobs, selling and setting prices: every right of the route comes from these two presses
    for kind in ['SELLER','PRICES']:
        page=open_(OWNER,SHOP+'/people/S05/f/grant_authority_below_root'); press(page,t('ap.job.open')); choose(page,'#job-who','যিনি এন্ট্রি করেন'); page.locator('#job-kind').select_option(kind); calm(page)
        page.locator('.ap-job .ap-buy-send').click(); expect(page.locator('.ap-job')).to_contain_text(t('ap.job.finished'),timeout=60000)
    done('rights',page)

    # ------------------------------------------------------------------ a customer without a name, the rules, the prices, the drawer
    for name in ['খুচরা খদ্দের (কাল্পনিক)','রহিম (কাল্পনিক)']:
        page=open_(CLERK,B+'/parties/B10/f/register_party'); page.locator('#ap-input-party_name').fill(name); page.locator('#ap-input-role_key').select_option('customer'); press(page,t('ap.check'))
    page=open_(CLERK,B+'/sales/B32/f/set_sales_settings'); choose(page,'#walkIn','খুচরা খদ্দের'); choose(page,'#customer_credit_allowed',t('ap.sc.yes')); press(page,t('ap.desk.save')); done('settings',page)
    page=open_(CLERK,B+'/sales/B32/f/prepare_price_list'); press(page,t('ap.sale.firstList')); fields=page.locator('#app input[id^=price-]')
    expect(fields).to_have_count(3)
    for name,price in [('কেক','৫০'),('পাউরুটি','৪০'),('বিস্কুট','৩০০')]: page.get_by_label(re.compile(name)).first.fill(price)
    press(page,t('ap.sale.saveList')); press(page,t('ap.sale.publish')); done('prices',page)
    DRAWER=SHOP+'/money/S13/f/b04_manage_cash_shift'; page=open_(CLERK,DRAWER); page.locator('#count').fill('০'); press(page,t('ap.sale.do.OPEN')); press(page,t('ap.sale.do.OPEN')); done('drawer',page)

    # ------------------------------------------------------------------ two cakes and a loaf, 200 in the hand, 60 back
    COUNTER=SHOP+'/sales/S12/f/commit_order'
    page=open_(CLERK,COUNTER)
    for name in ['ডেমো কেক','ডেমো কেক','ডেমো পাউরুটি']: press(page,name,exact=False)
    says(page,'৳১৪০'); press(page,t('ap.sale.cash')); page.locator('#given').fill('২০০'); says(page,'৳৬০'); press(page,t('ap.sale.take')); says(page,'৳৬০'); done('sale',page)
    receipt=page.locator('#app').get_by_role('link',name=t('ap.sale.seeVoucher'),exact=True).first.get_attribute('href')[2:]

    # ------------------------------------------------------------------ all of it back: another person agrees first, then the goods, then the cash
    page=open_(CLERK,receipt); press(page,t('ap.sale.takeBack')); page.locator('#reason').fill('কাল্পনিক: ভুল মাল'); press(page,t('ap.desk.ask')); approve()
    page=open_(CLERK,receipt); press(page,t('ap.sale.takeBack')); says(page,t('ap.sale.did.BACK')); press(page,'৳১৪০',exact=False); shot(page,'cash-back')
    page=open_(CLERK,receipt); assert not page.locator('#app').get_by_role('button',name='৳১৪০').count(),'the cash is given back once'; done('taken_back')

    # ------------------------------------------------------------------ three cakes on credit to a customer with a name; one comes back, and the rest is paid
    page=open_(CLERK,COUNTER)
    for _ in range(3): press(page,'ডেমো কেক',exact=False)
    choose(page,'#customer','রহিম'); press(page,t('ap.sale.credit')); says(page,'৳১৫০'); done('on_credit',page)
    owed=page.locator('#app').get_by_role('link',name=t('ap.sale.seeVoucher'),exact=True).first.get_attribute('href')[2:]
    page=open_(CLERK,owed); press(page,t('ap.sale.partBack')); page.locator('#back-1').fill('১'); page.locator('#reason').fill('কাল্পনিক: একটা ভাঙা'); press(page,t('ap.desk.ask')); approve()
    page=open_(CLERK,owed); press(page,t('ap.sale.partNow')); says(page,'৳১০০','৳৫০'); done('part_back',page)
    page=open_(CLERK,SHOP+'/sales/S12/f/b04_record_cash_tender'); press(page,'DEMO-',exact=False); press(page,t('ap.sale.take')); says(page,'৳১০০'); done('credit_paid',page)

    # ------------------------------------------------------------------ the Owner adds a safe to the shop, and the clerk puts money of the drawer into it
    page=open_(OWNER,SHOP+'/business/f/configure_location'); choose(page,'#app select[required]:not([id])','ডেমো শাখা ১'); page.locator('#ap-input-location_code').fill('SAFE-1'); page.locator('#ap-input-location_kind').select_option('SAFE')
    press(page,t('ap.check')); says(page,t('ap.saved')); done('safe',page)
    page=open_(CLERK,DRAWER); press(page,t('ap.sale.hand')); page.locator('#hand').select_option(index=1); page.locator('#handed').fill('১২০'); press(page,t('ap.sale.do.HAND')); says(page,'৳১২০'); press(page,t('ap.sale.do.HAND'))
    says(page,t('ap.sale.no.till'))                                                                                       # 100 is there: more than that does not leave it
    press(page,t('ap.sale.hand')); page.locator('#hand').select_option(index=1); page.locator('#handed').fill('৭০'); press(page,t('ap.sale.do.HAND')); says(page,'৳৭০'); press(page,t('ap.sale.do.HAND')); says(page,t('ap.sale.did.HAND')); done('handover',page)

    # ------------------------------------------------------------------ one more sale, the drawer counted, and what the Owner reads of the day
    page=open_(CLERK,COUNTER); press(page,'ডেমো কেক',exact=False); press(page,t('ap.sale.cash')); press(page,t('ap.sale.take'))
    page=open_(CLERK,DRAWER); page.locator('#count').fill('৮০'); press(page,t('ap.sale.do.CLOSE')); press(page,t('ap.sale.do.CLOSE')); says(page,'থাকার কথা','৳৮০','৳০'); shot(page,'drawer-closed')
    page=open_(OWNER,B+'/sales/B31'); press(page,t('ap.report.daily_sales')); says(page,'৳৩৪০','৳১৯০'); done('day',page)

    # ------------------------------------------------------------------ ten cakes to the other shop (W-03): whoever sends does not receive, and a third person agrees to what is lost
    MOVES='/stock/S09/f/stock_transfers'; SHOP2=B+'/s/'+info['other']
    page=open_(OWNER,SHOP+MOVES); press(page,t('ap.move.send')); choose(page,'#to','শাখা ২'); page.locator('#sheetNo').fill('SEND-DEMO-1'); choose(page,'#send-0-item','কেক'); page.locator('#send-0-qty').fill('১০')
    press(page,t('ap.desk.reviewReceipt')); press(page,t('ap.move.saveSend')); says(page,t('ap.move.sendSaved')); done('sent',page)
    def job(kind):
        page=open_(OWNER,SHOP2+'/people/S05/f/grant_authority_below_root'); press(page,t('ap.job.open')); choose(page,'#job-who','যিনি এন্ট্রি করেন'); page.locator('#job-kind').select_option(kind); calm(page)
        page.locator('.ap-job .ap-buy-send').click(); expect(page.locator('.ap-job')).to_contain_text(t('ap.job.finished'),timeout=60000)
    job('RECEIVER')                                                                                                      # nothing else is given for this step
    page=open_(CLERK,SHOP2+MOVES); page.locator('#app .ap-order').first.click(); calm(page); press(page,t('ap.move.take')); page.locator('#sheetNo').fill('GOT-DEMO-1'); page.locator('#part-0-qty').fill('৮')
    press(page,t('ap.desk.reviewReceipt')); press(page,t('ap.move.saveTake')); says(page,t('ap.move.takePart')); done('arrived',page)
    page=open_(OWNER,SHOP+MOVES); page.locator('#app .ap-order').first.click(); calm(page); press(page,t('ap.move.settle')); page.locator('#kind').select_option(label=t('ap.move.kind.LOST')); calm(page)
    page.locator('#part-0-qty').fill('২'); page.locator('#reason').fill('কাল্পনিক: পথে নষ্ট'); page.locator('#sheetNo').fill('LOST-DEMO-1'); press(page,t('ap.desk.ask')); approve()
    page=open_(OWNER,SHOP+MOVES); page.locator('#app .ap-order').filter(has_text='অনুমোদন হয়েছে').first.click(); calm(page); press(page,t('ap.move.saveSettle')); says(page,t('ap.move.settleSaved')); done('settled',page)

    # ------------------------------------------------------------------ three of the cakes that arrived, over the counter of the second shop
    job('SELLER'); page=open_(CLERK,SHOP2+'/money/S13/f/b04_manage_cash_shift'); page.locator('#count').fill('০'); press(page,t('ap.sale.do.OPEN')); press(page,t('ap.sale.do.OPEN'))
    page=open_(CLERK,SHOP2+'/sales/S12/f/commit_order')
    for _ in range(3): press(page,'ডেমো কেক',exact=False)
    says(page,'৳১৫০'); press(page,t('ap.sale.cash')); page.locator('#given').fill('২০০'); press(page,t('ap.sale.take')); says(page,'৳৫০'); done('showroom',page)
`;

if (process.argv.length===2) test('The demo path on a phone, pressed and written by its own five people from the opening stock to the end of the day',()=>{
  assert.deepEqual(withPostgres('tests/app-demo-walk.test.mjs',[]),Object.fromEntries(STEPS.map(k=>[k,'DONE'])));
});
else await walkDemo(process.argv[2],WALK,async({books,left,nextRelease,result})=>{
  assert.deepEqual(books,{1100:'300',1200:'-3500',1300:'21980',1400:'200',2100:'-3360',2300:'-120.5',3100:'-15560',4100:'-300',5100:'180',5200:'60',5500:'120.5'});
  assert.deepEqual([left('ডেমো কেক'),left('ডেমো পাউরুটি'),left('ডেমো ডিম'),left('ডেমো ময়দা'),left('ডেমো ময়দা','DEMO-2'),left('ডেমো কেক','DEMO-2')],['7','60','280','150','30','5']);
  result.books='DONE';
  await nextRelease();result.next_release='DONE';
});
