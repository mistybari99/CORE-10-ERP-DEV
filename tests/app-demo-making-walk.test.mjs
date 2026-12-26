// Goods made on the demo bakery, walked by hand on the pages from flour and sugar to the counter of the showroom (Center H-21.39 (1), (3)): at 390 px, in Bangla,
// by the demo's own five people. No cake is in the opening stock, so every cake that is sent and sold here was made here.
//   the shop makes goods -> the cake is made here -> the rule of recipes -> a recipe, agreed to by another person -> an order -> its materials -> ten cakes ->
//   ten sent to the other shop, eight taken in by the clerk, two settled as lost -> three sold there -> the books.
// Until a workspace without an approval setting can agree its first recipe (K-209 (3)), the way ends at the recipe: the home says so and sends nobody to ask.
// The test follows the migrations it finds: with that one the whole way is walked, without it the stop is.
// The home of the business leads to every step of making and sending, and it alone names the rights the clerk needs to take the goods in.
// A script walks here, not a person. SYNTHETIC data only.
import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import test from 'node:test';
import {STOCK_RULE,walkDemo} from '../ui/tests/lib-demo-walk.mjs';
import {withPostgres} from '../ui/tests/lib-ui-money.mjs';

const ROUTE=readdirSync(new URL('../migrations/',import.meta.url)).some(f=>/^\d{3}_b04_eng_recipe_default\.sql$/.test(f));
const STEPS=['method','opening','makes','made_here','recipe_rule',...ROUTE?['recipe','order','taken','made','sent','arrived','settled','sold']:['stopped'],'books','next_release'];
const MAKES=STOCK_RULE+String.raw`
    import datetime
    SHOP2=B+'/s/'+info['other']; MAKE,MOVE=t('ap.home.step.making'),t('ap.home.step.transfer')
    def row(who,name): return open_(who,B).locator('#app li[data-state]').filter(has=pages[who].locator('.ap-row-name',has_text=name)).first
    def step(who,name):
        link=row(who,name).locator('a.ap-button'); expect(link).to_have_count(1); link.click(); calm(pages[who]); return pages[who]
    def first(page,words=''): page.locator('#app .ap-order').filter(has_text=words).first.click(); calm(page)
    def over(name): expect(row(OWNER,name)).to_contain_text(t('ap.home.state.DONE'))
    def until(who,name,words):
        for n in range(15):
            if words in row(who,name).inner_text(): return
            pages[who].wait_for_timeout(8000)
        raise AssertionError((name,words,row(who,name).inner_text()))

    # ------------------------------------------------------------------ the first stock: flour, sugar, bread and biscuits, and no cake
    page=turn(CLERK)
    for n,(shop,item,qty,price) in enumerate([('১','ময়দা','১০০','৬০'),('১','চিনি','৪০','১১০'),('২','ময়দা','৩০','৬২'),('১','পাউরুটি','৬০','১৫'),('১','বিস্কুট','১০','১৮০')]):
        if n: press(page,t('ap.addItem'))
        choose(page,f'#open-{n}-place','শাখা '+shop); choose(page,f'#open-{n}-item',item); page.locator(f'#open-{n}-qty').fill(qty); page.locator(f'#open-{n}-price').fill(price)
    press(page,t('ap.desk.reviewReceipt')); says(page,'১৪,৯৬০'); press(page,t('ap.open.save'))
    page=turn(OWNER); press(page,t('ap.desk.ask')); approve(); page=turn(OWNER); press(page,t('ap.desk.postOpening')); done('opening',page)

    # ------------------------------------------------------------------ this shop makes goods, and the cake is one of them
    page=step(OWNER,MAKE); press(page,t('ap.desk.change'),exact=False); page.locator('#mode').select_option('true'); calm(page); page.locator('#reason').fill('কাল্পনিক: এই দোকান নিজে বানায়'); press(page,t('ap.desk.save')); done('makes',page)
    page=step(OWNER,MAKE); page.locator('#app li').filter(has_text='ডেমো কেক').get_by_role('button').first.click(); calm(page); page.locator('#use-make').check(); press(page,t('ap.desk.save')); done('made_here',page)
    page.wait_for_timeout(2500)                                                                                          # it is in force a moment later

    # ------------------------------------------------------------------ how a recipe is worked out: a rule of its own, by the people of the first rule
    def rule(who):
        page=open_(who,METHOD); page.locator('#app select:not(#ap-form-language)').first.select_option(label='রেসিপির হিসাব'); calm(page); return page
    page=rule(CLERK); press(page,t('ap.method.paperNow')); page.locator('#app input[type=checkbox]').check(); press(page,t('ap.method.proofNow'))
    page=rule(CHECKER); page.locator('#reason').fill(WHY); press(page,t('ap.method.yes')); page=rule(REGISTRAR); press(page,t('ap.method.listNow'))
    page=step(CLERK,MAKE); press(page,t('ap.desk.ask'),exact=False); approve(); page=step(CLERK,MAKE); press(page,t('ap.method.startNow')); done('recipe_rule',page)
`;
const STOPPED=String.raw`
    until(OWNER,MAKE,t('ap.home.state.HELD')); expect(row(OWNER,MAKE)).to_contain_text(t('ap.home.why.REVIEW_ROUTE_MISSING')); expect(row(OWNER,MAKE).locator('a.ap-button, button')).to_have_count(0); done('stopped',pages[OWNER])
`;
const MADE=String.raw`
    until(OWNER,MAKE,t('ap.home.task.RECIPE'))

    # ------------------------------------------------------------------ ten cakes from two kilos of flour and one of sugar: 230, so 23 for a cake
    page=step(OWNER,MAKE); press(page,t('ap.recipe.new'),exact=False); choose(page,'#good','কেক'); page.locator('#yields').fill('১০'); choose(page,'#line-0-item','ময়দা'); page.locator('#line-0-qty').fill('২')
    press(page,t('ap.addItem')); choose(page,'#line-1-item','চিনি'); page.locator('#line-1-qty').fill('১')
    starts=datetime.datetime.now(datetime.timezone.utc).replace(second=0,microsecond=0)+datetime.timedelta(minutes=2)
    page.locator('#from').fill((starts+datetime.timedelta(hours=6)).strftime('%Y-%m-%dT%H:%M')); page.locator('#reason').fill('কাল্পনিক রেসিপি: এক দফায় ১০টা কেক'); press(page,t('ap.desk.ask')); approve()
    page=step(OWNER,MAKE); first(page,'কেক'); press(page,t('ap.recipe.publish')); says(page,t('ap.recipe.saved')); done('recipe',page)
    until(OWNER,MAKE,t('ap.home.task.RELEASE'))

    # ------------------------------------------------------------------ the order, its materials, and what came of them
    def making():
        page=step(OWNER,MAKE); page.locator('#site').select_option(label='ডেমো শাখা ১'); calm(page); return page
    page=making(); choose(page,'#recipe','কেক'); page.locator('#plan').fill('১০'); press(page,t('ap.make.open')); says(page,t('ap.make.opened')); done('order',page)
    page=making(); first(page); press(page,t('ap.make.take')); page.locator('#sheetNo').fill('ISS-DEMO-1'); press(page,t('ap.make.fill')); press(page,t('ap.desk.reviewReceipt')); press(page,t('ap.make.saveTake')); says(page,t('ap.make.takeSaved')); done('taken',page)
    page=making(); first(page); press(page,t('ap.make.finish')); page.locator('#good').fill('১০'); page.locator('#sheetNo').fill('MADE-DEMO-1'); press(page,t('ap.desk.reviewReceipt')); press(page,t('ap.make.saveMade')); says(page,t('ap.make.madeSaved')); done('made',page)
    over(MAKE)

    # ------------------------------------------------------------------ all ten to the showroom; the home names what the clerk still needs, the Owner gives it, eight arrive
    page=step(OWNER,MOVE); choose(page,'#to','শাখা ২'); page.locator('#sheetNo').fill('SEND-DEMO-1'); choose(page,'#send-0-item','কেক'); page.locator('#send-0-qty').fill('১০'); press(page,t('ap.desk.reviewReceipt')); press(page,t('ap.move.saveSend')); done('sent',page)
    given=0
    while True:
        give=row(OWNER,MOVE).get_by_role('button',name=t('ap.home.giveOpen'),exact=True)
        if not give.count(): break
        given+=1; assert given<8,'the home asks for one right after another without end'
        give.click(); calm(pages[OWNER]); press(pages[OWNER],t('ap.check'))
    assert given,'the clerk held every right before the home named one'
    page=step(CLERK,MOVE); first(page); press(page,t('ap.move.take')); page.locator('#sheetNo').fill('GOT-DEMO-1'); page.locator('#part-0-qty').fill('৮'); press(page,t('ap.desk.reviewReceipt')); press(page,t('ap.move.saveTake')); says(page,t('ap.move.takePart')); done('arrived',page)
    page=step(OWNER,MOVE); first(page); press(page,t('ap.move.settle')); page.locator('#kind').select_option(label=t('ap.move.kind.LOST')); calm(page)
    page.locator('#part-0-qty').fill('২'); page.locator('#reason').fill('কাল্পনিক: পথে নষ্ট'); page.locator('#sheetNo').fill('LOST-DEMO-1'); press(page,t('ap.desk.ask')); approve()
    page=step(OWNER,MOVE); first(page,'অনুমোদন হয়েছে'); press(page,t('ap.move.saveSettle')); says(page,t('ap.move.settleSaved')); done('settled',page); over(MOVE)

    # ------------------------------------------------------------------ three of the made cakes over the counter of the showroom, 200 in the hand, 50 back
    for kind in ['SELLER','PRICES']:
        page=open_(OWNER,SHOP2+'/people/S05/f/grant_authority_below_root'); press(page,t('ap.job.open')); choose(page,'#job-who','যিনি এন্ট্রি করেন'); page.locator('#job-kind').select_option(kind); calm(page)
        page.locator('.ap-job .ap-buy-send').click(); expect(page.locator('.ap-job')).to_contain_text(t('ap.job.finished'),timeout=60000)
    page=open_(CLERK,B+'/parties/B10/f/register_party'); page.locator('#ap-input-party_name').fill('খুচরা খদ্দের (কাল্পনিক)'); page.locator('#ap-input-role_key').select_option('customer'); press(page,t('ap.check'))
    page=open_(CLERK,B+'/sales/B32/f/set_sales_settings'); choose(page,'#walkIn','খুচরা খদ্দের'); choose(page,'#customer_credit_allowed',t('ap.sc.yes')); press(page,t('ap.desk.save'))
    page=open_(CLERK,B+'/sales/B32/f/prepare_price_list'); press(page,t('ap.sale.firstList'))
    for name,price in [('কেক','৫০'),('পাউরুটি','৪০'),('বিস্কুট','৩০০')]: page.get_by_label(re.compile(name)).first.fill(price)
    press(page,t('ap.sale.saveList')); press(page,t('ap.sale.publish'))
    page=open_(CLERK,SHOP2+'/money/S13/f/b04_manage_cash_shift'); page.locator('#count').fill('০'); press(page,t('ap.sale.do.OPEN')); press(page,t('ap.sale.do.OPEN'))
    page=open_(CLERK,SHOP2+'/sales/S12/f/commit_order')
    for _ in range(3): press(page,'ডেমো কেক',exact=False)
    says(page,'৳১৫০'); press(page,t('ap.sale.cash')); page.locator('#given').fill('২০০'); press(page,t('ap.sale.take')); says(page,'৳৫০'); done('sold',page)
`;

if (process.argv.length===2) test('Goods made on the demo bakery, on a phone by its own five people: '+(ROUTE?'cakes from flour and sugar, sent to the showroom and sold there':'the way ends where nobody can agree the first recipe, and the home says so'),()=>{
  assert.deepEqual(withPostgres('tests/app-demo-making-walk.test.mjs',[]),Object.fromEntries(STEPS.map(k=>[k,'DONE'])));
});
else await walkDemo(process.argv[2],MAKES+(ROUTE?MADE:STOPPED),async({books,left,nextRelease,result})=>{
  // 14,960 at first, 230 of it became ten cakes; 46 was lost on the way and 69 was sold. Goods in making (1600) and goods on the way (1700) are back at nothing
  assert.deepEqual(books,!ROUTE?{1300:'14960',3100:'-14960'}:{1100:'150',1300:'14845',3100:'-14960',4100:'-150',5100:'69',5200:'46'});
  if(ROUTE)assert.deepEqual([left('ডেমো কেক'),left('ডেমো কেক','DEMO-2'),left('ডেমো ময়দা'),left('ডেমো চিনি')],['0','5','98','39']);
  result.books='DONE';
  await nextRelease();result.next_release='DONE';
});
