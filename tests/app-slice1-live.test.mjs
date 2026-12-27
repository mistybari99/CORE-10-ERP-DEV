// Slice 1 on the real screens (Center H-21.32, H-21.33 (7)): a signed browser, the real server and a throwaway synthetic PostgreSQL.
// The opening stock is posted, an account gets its use, goods are ordered, received above the order and taken back. Then the goods come again and
// are billed, a bank account is added, the bill is paid with something over, and that advance pays the next bill. Goods are bought at the market, used,
// counted and thrown away. Every press is made on the page; only the two reviewers answer through the route. It runs where the server has the
// operations (migration 144 and before; the market from 150, use, count and waste from 154).
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {moneyFixtures,ROUTE_MEMBERS} from '../ui/tests/lib-ui-money.mjs';
import {createApp} from '../src/server.ts';
import {composeRuntime} from '../src/runtime.ts';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {CONSOLE_OPS,createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const NEEDED=['opening_plan','approve_opening','set_account_role','request_account_role_change','purchase_orders','b04_authorize_purchase','b04_record_receipt_evidence','b04_reverse_stock_movement','stock_on_hand',
  'supplier_invoices','b04_match_supplier_invoice','b04_resolve_invoice_match','bank_accounts','register_bank_account','supplier_payment_desk','b04_record_manual_bank_tender','b04_allocate_open_item'];
if (process.argv.length===2 && NEEDED.every(op=>CONSOLE_OPS[op])) {
  test('Opening stock, account, order, receipt, reversal, bill, payment and advance are done on the screens and the books follow',()=>{
    execFileSync('python3',['-c',String.raw`
import json,os,re,subprocess,sys,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
sys.path.insert(0,'ui/tests')
import run_pg
words={**json.loads(Path('web/workspace-locales.json').read_text())['messages'],**json.loads(Path('web/app-locales.json').read_text())['messages']}
w=lambda key:words[key]['BN']

def journey(browser,info,server):
    origin,business,site=info['origin'],info['business'],info['site']
    errors=[]
    def tell(message):
        server.stdin.write(message+'\n')
        server.stdin.flush()
        return json.loads(server.stdout.readline())
    def person(role):
        user=info['users'][role]
        session=json.dumps(dict(access_token=user['token'],token_type='bearer',expires_in=3600,expires_at=4102444800,refresh_token='synthetic-not-used',
            user=dict(id=user['subject'],aud='authenticated',app_metadata={},user_metadata={},is_anonymous=False)))
        page=browser.new_page(locale='en-US',viewport=dict(width=390,height=844))
        page.set_default_timeout(15000)
        page.on('pageerror',lambda e:errors.append(role+': '+str(e)))
        page.add_init_script(f"localStorage.setItem('core10.auth.{origin}/auth/v1', {json.dumps(session)})")
        page.add_init_script("localStorage.setItem('core10.language', 'BN')")
        # Every phone here runs three minutes ahead. The papers must still carry the server's time, or the server refuses them.
        page.add_init_script("(D=>{ window.trueNow=()=>D.now(); window.Date=class extends D{ constructor(...a){ a.length?super(...a):super(D.now()+180000); } static now(){ return D.now()+180000; } }; })(Date)")
        page.goto(origin+'/#/o')
        return page
    def shot(page,name):
        text=page.inner_text('#app')
        assert not re.search(r'[0-9a-f]{8}-[0-9a-f]{4}-|UTC|undefined|NaN',text),text
        if os.getenv('APP_SHOTS'):
            for width in (390,1280):
                page.set_viewport_size(dict(width=width,height=844))
                page.screenshot(path=str(Path(os.environ['APP_SHOTS'])/f'live-{name}-{width}.png'))
            page.set_viewport_size(dict(width=390,height=844))
    tap=lambda page,key:page.get_by_role('button',name=w(key),exact=True).click()
    says=lambda page,text:expect(page.locator('#app')).to_contain_text(text)
    rows=lambda page:page.locator('.ap-report-row')

    # B12: the clerk writes the stock on hand by name; the server takes the paper the page made (105, 106).
    page=person('stager')
    page.goto(origin+'/#/b/'+business+'/opening/B12/f/opening_sheet')
    page.locator('#open-0-item').select_option(info['item'])
    page.locator('#open-0-qty').fill('১০০')
    page.locator('#open-0-price').fill('৫০')
    tap(page,'ap.desk.reviewReceipt')
    says(page,'১০০ কেজি · XTS ৫,০০০')
    with page.expect_response(origin+'/api/v1/workspace/stage_opening_r1') as staged: tap(page,'ap.open.save')
    assert staged.value.status==200,staged.value.text()
    says(page,w('ap.open.saved'))
    shot(page,'opening-written')
    page.get_by_role('link',name=w('ap.open.home')).click()
    expect(page).to_have_url(origin+'/#/b/'+business)
    page.close()

    # The plan of that list, two reviews, then the stock is there with its value.
    page=person('boss')
    page.goto(origin+'/#/b/'+business+'/opening/B12/f/approve_opening')
    says(page,w('ap.desk.ask'))
    says(page,'৫,০০০')
    shot(page,'opening')
    tap(page,'ap.desk.ask')
    says(page,w('ap.desk.waitingWhy'))
    assert tell('approve ApproveOpening')=='approved'
    tap(page,'ap.again')
    tap(page,'ap.desk.postOpening')
    says(page,w('ap.desk.openingPosted').split(':')[0])
    # The list of openings says what this one is worth and that it is in the books.
    page.goto(origin+'/#/b/'+business+'/opening/B12/f/openings')
    says(page,'৫,০০০')
    expect(page.locator('.ap-chip',has_text=w('ap.desk.billReleased'))).to_have_count(1)
    shot(page,'openings')
    page.close()

    # O23: the account of goods that came without a bill is still missing; it gets one now.
    page=person('accountant')
    page.goto(origin+'/#/o/money/O23/'+info['tenant']+'/f/set_account_role')
    says(page,w('ap.role.GOODS_RECEIVED_NOT_INVOICED'))
    rows(page).filter(has_text=w('ap.role.GOODS_RECEIVED_NOT_INVOICED')).get_by_role('button').click()
    page.locator('#account').select_option(info['payable'])
    with page.expect_response(origin+'/api/v1/workspace/set_account_role') as saved:
        tap(page,'ap.desk.save')
    assert saved.value.status==200,saved.value.text()
    says(page,'২১০০')
    shot(page,'roles')

    # The stock account changes from tomorrow: asked for, approved by two others, carried out by the person who asked.
    line=rows(page).filter(has_text=w('ap.role.INVENTORY'))
    line.get_by_role('button').click()
    page.locator('#account').select_option(info['store'])
    page.locator('#reason').fill('Synthetic: a store account of its own')
    tap(page,'ap.desk.ask')
    says(page,w('ap.desk.waitingWhy'))
    assert tell('approve SetAccountRole')=='approved'
    tap(page,'ap.again')
    says(page,w('ap.desk.approved'))
    shot(page,'role-change')
    tap(page,'ap.desk.changeNow')
    says(page,w('ap.desk.rolesLead'))
    expect(line).to_contain_text('১৩১০')
    expect(line).to_contain_text('১৩০০')
    page.close()

    # B17: the buyer asks, two people approve, the buyer gives the very same order.
    page=person('buyer')
    page.goto(origin+'/#/b/'+business+'/buying/B17/f/b04_authorize_purchase')
    page.locator('#supplier').select_option(info['supplier'])
    page.locator('#line-0-item').select_option(info['item'])
    page.locator('#line-0-qty').fill('১০')
    page.locator('#line-0-price').fill('60')
    tap(page,'ap.desk.ask')
    says(page,w('ap.desk.waitingWhy'))
    tap(page,'ap.desk.giveOrder')
    says(page,w('ap.no.approval'))
    # The page is closed while others decide. What was asked is with the server, for the reviewer and for the buyer.
    page.close()
    desk=person('rev1')
    desk.goto(origin+'/#/o/approvals/O06')
    desk.locator('.ap-review a[href*="/review_subject/"]').first.click()
    paper=desk.locator('.ap-subject')
    for text in ('Synthetic mill','Oil_৫L','১০','৬০','৬০০'): expect(paper).to_contain_text(text)
    expect(paper.locator('[role=note]')).to_have_count(0)
    shot(desk,'subject')
    desk.close()
    assert tell('approve AuthorizePurchase')=='approved'
    page=person('buyer')
    page.goto(origin+'/#/b/'+business+'/buying/B17/f/b04_authorize_purchase')
    page.locator('.ap-desk-asked button.ap-order').click()
    says(page,w('ap.desk.approved'))
    tap(page,'ap.desk.giveOrder')
    says(page,w('ap.desk.orderGiven'))
    shot(page,'order')
    # The order is one step of a longer way. One press leads to the home, and the home knows already that the goods are next.
    with page.expect_response(origin+'/api/v1/workspace/business_home') as home: page.get_by_role('link',name=w('ap.open.home'),exact=True).click()
    expect(page).to_have_url(origin+'/#/b/'+business)
    assert {x['key']:x['state'] for x in home.value.json()['steps']}['order']=='DONE',home.value.text()
    expect(page.locator('.ap-path li').nth(2)).to_contain_text(w('ap.home.state.DONE'))
    page.close()

    # S07: who receives goods works at one site, sees no price, and needs an approval for more than was ordered.
    page=person('shop')
    page.goto(origin+'/#/b/'+business+'/s/'+site+'/stock/S07/f/b04_record_receipt_evidence')
    page.locator('.ap-order').click()
    page.locator('#noteNo').fill('DN-7')
    page.locator('#got-0-qty').fill('12')
    assert not re.search('৳|৬০',page.inner_text('.ap-desk'))
    tap(page,'ap.desk.reviewReceipt')
    tap(page,'ap.desk.saveReceipt')
    says(page,w('ap.desk.aboveTitle'))
    shot(page,'receipt-above')
    tap(page,'ap.buy.change')
    page.locator('#got-0-qty').fill('10')
    tap(page,'ap.desk.reviewReceipt')
    tap(page,'ap.desk.saveReceipt')
    says(page,w('ap.desk.receiptSaved'))
    expect(page.get_by_role('link',name=w('ap.open.home'),exact=True)).to_have_attribute('href','#/b/'+business)      # from the page of a shop too
    page.goto(origin+'/#/b/'+business+'/s/'+site+'/stock/S07')
    expect(page.locator('#app')).to_contain_text('DN-৭')
    shot(page,'receipts')
    page.close()

    # B22: 100 kg at 50 and 10 kg at 60 are 110 kg worth 5,600.
    page=person('maker')
    def stock(quantity,value):
        page.goto(origin+'/#/o')
        page.goto(origin+'/#/b/'+business+'/stock/B22')
        flour=rows(page).filter(has_text='Oil_৫L')
        expect(flour).to_have_count(1)
        expect(flour).to_contain_text(quantity)
        page.locator('.ap-stock-views button').nth(1).click()
        expect(flour.locator('.ap-stock-value')).to_contain_text(value)
    stock('১১০','৫,৬০০')
    shot(page,'stock')

    # B30: the receipt goes back; the stock is again what the opening gave.
    head=person('head')
    head.goto(origin+'/#/b/'+business+'/stock/B30')
    rows(head).filter(has_text=w('ap.desk.source.RECEIPT')).locator('.ap-undo').click()
    head.locator('#reason').fill('Counted wrong')
    tap(head,'ap.desk.ask')
    says(head,w('ap.desk.waitingWhy'))
    assert tell('approve ReverseStockMovement')=='approved'
    tap(head,'ap.again')
    tap(head,'ap.desk.undoNow')
    says(head,w('ap.desk.undone'))
    shot(head,'undone')
    head.close()
    stock('১০০','৫,০০০')
    page.close()

    # S07: the goods of the same order come again.
    page=person('shop')
    page.goto(origin+'/#/b/'+business+'/s/'+site+'/stock/S07/f/b04_record_receipt_evidence')
    page.locator('.ap-order').click()
    page.locator('#noteNo').fill('DN-8')
    page.locator('#got-0-qty').fill('10')
    tap(page,'ap.desk.reviewReceipt')
    tap(page,'ap.desk.saveReceipt')
    says(page,w('ap.desk.receiptSaved'))
    page.close()

    # B19: a bill with another price is kept, and a second person sets it aside. Two bills that agree are in the books.
    page=person('clerk')
    today=page.evaluate("new Date(trueNow()+6*3600000).toISOString().slice(0,10)")
    def bill(number,qty,price,answer):
        page.goto(origin+'/#/o')
        page.goto(origin+'/#/b/'+business+'/buying/B19/f/b04_match_supplier_invoice')
        expect(page.locator('#billNo').or_(page.get_by_role('button',name='PO-'))).to_be_visible()
        if not page.locator('#billNo').count(): page.get_by_role('button',name='PO-').click()
        page.locator('#billNo').fill(number)
        page.locator('#billDate').fill(today)
        page.locator('#bill-0-qty').fill(qty)
        page.locator('#bill-0-price').fill(price)
        tap(page,'ap.desk.reviewReceipt')
        tap(page,'ap.desk.saveBill')
        says(page,w(answer))
    bill('INV-61','6','61','ap.desk.billHeld')
    says(page,w('ap.no.billPrice'))
    shot(page,'bill-kept')
    other=person('head')
    other.goto(origin+'/#/b/'+business+'/buying/B19/f/supplier_invoices')
    other.get_by_role('button',name='INV-').click()
    says(other,'৬১')
    shot(other,'bill-waiting')
    other.locator('#reason').fill('Synthetic: the price is wrong')
    tap(other,'ap.desk.billDrop')
    says(other,w('ap.desk.billDropped'))
    other.close()
    bill('INV-1','6','60','ap.desk.billPosted')
    shot(page,'bill-posted')
    bill('INV-2','4','60','ap.desk.billPosted')
    page.goto(origin+'/#/b/'+business+'/buying/B19')
    expect(rows(page)).to_have_count(2)
    expect(rows(page).filter(has_text='INV-১')).to_contain_text('৩৬০')
    shot(page,'bills')
    page.close()

    # B41: the bank account is asked for, approved by two others and added by the person who asked.
    page=person('accountant')
    page.goto(origin+'/#/b/'+business+'/money/B41/f/bank_accounts')
    says(page,w('ap.desk.noBank'))
    tap(page,'ap.desk.bankNew')
    page.locator('#bankName').fill('main-bank')
    page.locator('#bankLast').fill('0001')
    page.locator('#account').select_option(info['bank'])
    page.locator('#reason').fill('Synthetic: the bank we pay from')
    tap(page,'ap.desk.ask')
    says(page,w('ap.desk.waitingWhy'))
    assert tell('approve RegisterBankAccount')=='approved'
    tap(page,'ap.again')
    tap(page,'ap.desk.bankAdd')
    expect(rows(page)).to_contain_text('main-bank')
    shot(page,'bank')
    page.close()

    # B41: 460.5 left the bank: 360 for the first bill, the rest is an advance.
    page=person('payer')
    page.wait_for_timeout(max(0,60000-page.evaluate('trueNow()%60000'))+500)      # the paper says the minute, and the bill comes first
    page.goto(origin+'/#/b/'+business+'/money/B41/f/b04_record_manual_bank_tender')
    page.get_by_role('button',name='Synthetic mill').click()
    page.locator('#bank').select_option(index=1)
    page.locator('#bankRef').fill('TXN-1')
    page.locator('#amount').fill('460.5')
    page.locator('#paidAt').fill(page.evaluate("new Date(trueNow()+6*3600000).toISOString().slice(0,16)"))
    first=page.locator('.ap-desk fieldset').filter(has_text='INV-১')
    first.get_by_role('button',name=w('ap.desk.payAll')).click()
    tap(page,'ap.desk.reviewReceipt')
    says(page,'১০০.৫')
    tap(page,'ap.desk.ask')
    says(page,w('ap.desk.sameRequest'))
    tap(page,'ap.desk.payNow')
    says(page,w('ap.no.approval'))
    assert tell('approve RecordManualBankTender')=='approved'
    tap(page,'ap.desk.checkApproval')
    says(page,w('ap.desk.approved'))
    shot(page,'pay-approved')
    tap(page,'ap.desk.payNow')
    says(page,w('ap.desk.paid'))

    # B21: the advance pays part of the second bill.
    page.goto(origin+'/#/b/'+business+'/buying/B21/f/b04_allocate_open_item')
    page.get_by_role('button',name='Synthetic mill').click()
    page.locator('#from').select_option(index=1)
    page.locator('#bill').select_option(index=1)
    page.locator('#amount').fill('100.25')
    tap(page,'ap.desk.ask')
    says(page,w('ap.desk.sameRequest'))
    assert tell('approve AllocateOpenItem')=='approved'
    tap(page,'ap.desk.checkApproval')
    says(page,w('ap.desk.approved'))
    shot(page,'advance-approved')
    tap(page,'ap.desk.useNow')
    says(page,w('ap.desk.used'))
    page.goto(origin+'/#/b/'+business+'/money/B41')
    expect(rows(page).filter(has_text=w('ap.desk.kind.ADVANCE_USED'))).to_contain_text('১০০.২৫')
    shot(page,'payments')
    page.goto(origin+'/#/b/'+business+'/buying/B21')
    for text in ('১৩৯.৭৫','০.২৫'): expect(rows(page).filter(has_text=text).first).to_be_visible()
    shot(page,'payables')
    page.close()

    # B41, S13: a running cost that is still owed. The shop writes the voucher, the office asks, a reviewer reads it, and it is in the books.
    if info['costs']:
        page=person('shop')
        page.goto(origin+'/#/b/'+business+'/s/'+site+'/money/S13/f/operating_expenses')
        tap(page,'ap.cost.new')
        page.locator('#what').fill('Synthetic rent')
        page.locator('#account').select_option(label='৫৪০০')
        page.locator('#from').select_option('PAYABLE')
        page.locator('#party').select_option(info['supplier'])
        page.locator('#amount').fill('৭৫.৫')
        with page.expect_response(origin+'/api/v1/workspace/register_expense_voucher') as saved:
            tap(page,'ap.cost.saveVoucher')
        assert saved.value.status==200,saved.value.text()
        says(page,w('ap.cost.voucherSaved'))
        says(page,w('ap.cost.askWho'))
        shot(page,'cost-voucher')
        page.close()
        page=person('head')
        page.goto(origin+'/#/b/'+business+'/money/B41/f/operating_expenses')
        page.locator('.ap-order').filter(has_text='Synthetic rent').click()
        tap(page,'ap.desk.ask')
        says(page,w('ap.desk.waitingWhy'))
        desk=person('rev1')
        desk.goto(origin+'/#/o/approvals/O06')
        desk.locator('.ap-review a[href*="/review_subject/"]').first.click()
        paper=desk.locator('.ap-subject')
        for text in ('Synthetic rent','Synthetic mill','৫৪০০','৭৫.৫','WH-১',w('ap.cost.from.PAYABLE')): expect(paper).to_contain_text(text)
        expect(paper.locator('[role=note]')).to_have_count(0)
        shot(desk,'cost-subject')
        desk.close()
        assert tell('approve RecordOperatingExpense')=='approved'
        tap(page,'ap.desk.checkApproval')
        says(page,w('ap.desk.approved'))
        # Who may ask for the company but not record at that shop is told what is missing. With it, the same approval finishes the work.
        tap(page,'ap.cost.save')
        says(page,w('ap.cost.saveWho'))
        assert tell('grant cost')=='granted'
        with page.expect_response(origin+'/api/v1/workspace/b04_record_operating_expense') as saved:
            tap(page,'ap.cost.save')
        assert saved.value.status==200,saved.value.text()
        says(page,w('ap.cost.saved'))
        tap(page,'ap.read.operating_expenses')
        expect(rows(page)).to_contain_text(w('ap.desk.open')+' ')
        shot(page,'cost-list')
        page.close()

        # B41: 30 is paid to the same supplier before any bill of it, for this shop. Among the bills the cost stands with its own words.
        page=person('payer')
        page.goto(origin+'/#/b/'+business+'/money/B41/f/b04_record_manual_bank_tender')
        tap(page,'ap.desk.payAhead')
        page.locator('#supplier').select_option(info['supplier'])
        page.locator('#bank').select_option(index=1)
        page.locator('#bankRef').fill('TXN-2')
        page.locator('#amount').fill('30')
        page.locator('#paidAt').fill(page.evaluate("new Date(trueNow()+6*3600000).toISOString().slice(0,16)"))
        page.locator('#shop').select_option(info['site'])
        tap(page,'ap.desk.reviewReceipt')
        tap(page,'ap.desk.ask')
        says(page,w('ap.desk.sameRequest'))
        assert tell('approve RecordManualBankTender')=='approved'
        tap(page,'ap.desk.checkApproval')
        with page.expect_response(origin+'/api/v1/workspace/b04_record_manual_bank_tender') as saved:
            tap(page,'ap.desk.payNow')
        assert saved.value.status==200,saved.value.text()
        says(page,w('ap.desk.paid'))
        # The next payment to the same supplier says first what is held already, and leads to its use.
        page.goto(origin+'/#/b/'+business+'/buying'); page.goto(origin+'/#/b/'+business+'/money/B41/f/b04_record_manual_bank_tender')
        page.get_by_role('button',name='Synthetic mill').click()
        ahead=page.locator('.ap-desk .ap-note',has_text=w('ap.desk.hasAhead').split('{amount}')[0].strip()); expect(ahead).to_have_count(1)
        ahead.get_by_role('link',name=w('ap.read.b04_allocate_open_item'),exact=True).click()
        page.get_by_role('button',name='Synthetic mill').click()
        expect(page.locator('#from')).to_contain_text('TXN-২')
        page.locator('#from').select_option(index=1)
        expect(page.locator('#bill')).to_contain_text('Synthetic rent')
        page.goto(origin+'/#/b/'+business+'/buying/B21')
        expect(rows(page).filter(has_text='৩০').first).to_be_visible()
        shot(page,'cost-payables')
        page.close()

        # The cost was a mistake. It is taken back whole: a reason, another person's approval, and nothing is owed for it any more.
        page=person('head')
        page.goto(origin+'/#/b/'+business+'/money/B41/f/operating_expenses')
        tap(page,'ap.desk.undo')
        page.locator('#reason').fill('Synthetic: the wrong month')
        tap(page,'ap.desk.ask')
        says(page,w('ap.desk.waitingWhy'))
        desk=person('rev1')
        desk.goto(origin+'/#/o/approvals/O06')
        desk.locator('.ap-review a[href*="/review_subject/"]').first.click()
        for text in ('Synthetic rent','Synthetic mill','Synthetic: the wrong month','৭৫.৫'): expect(desk.locator('.ap-subject')).to_contain_text(text)
        expect(desk.locator('.ap-subject [role=note]')).to_have_count(0)
        shot(desk,'cost-back-subject')
        desk.close()
        assert tell('approve ReverseOperatingExpense')=='approved'
        tap(page,'ap.desk.checkApproval')
        with page.expect_response(origin+'/api/v1/workspace/b04_reverse_operating_expense') as saved:
            tap(page,'ap.desk.undoNow')
        assert saved.value.status==200,saved.value.text()
        says(page,w('ap.desk.undone'))
        tap(page,'ap.read.operating_expenses')
        for text in (w('ap.desk.undone'),'Synthetic: the wrong month'): expect(rows(page)).to_contain_text(text)
        expect(rows(page)).not_to_contain_text(w('ap.desk.open'))
        shot(page,'cost-back')
        page.close()

    # B17: goods bought at the market without an order. The slip at the shop, the goods, one page closed in between, two approvals, and the stock.
    if info['market']:
        page=person('buyer')
        page.goto(origin+'/#/b/'+business+'/buying/B17/f/direct_purchases')
        tap(page,'ap.desk.newSlip')
        page.locator('#supplier').select_option(info['supplier'])
        page.locator('#slipNo').fill('M-17')
        page.locator('#slipTotal').fill('১০৫২.৫')
        tap(page,'ap.desk.saveSlip')
        # The total was typed wrongly. The slip is taken out with a reason, and the right one takes the same number.
        tap(page,'ap.back')
        page.locator('.ap-cards').get_by_role('button',name=w('ap.slip.out')+' · ').click()
        page.locator('#reason').fill('Synthetic: two digits changed places')
        with page.expect_response(origin+'/api/v1/workspace/withdraw_purchase_slip') as saved: tap(page,'ap.slip.do')
        assert saved.value.status==200,saved.value.text()
        says(page,w('ap.slip.done'))
        page.locator('.ap-more summary').click()
        for text in ('M-১৭','Synthetic: two digits changed places','১,০৫২.৫'): expect(page.locator('.ap-more')).to_contain_text(text)
        shot(page,'slip-out')
        tap(page,'ap.desk.newSlip')
        page.locator('#supplier').select_option(info['supplier'])
        page.locator('#slipNo').fill('M-17')
        page.locator('#slipTotal').fill('১০২৫.৫')
        tap(page,'ap.desk.saveSlip')
        page.locator('#line-0-item').select_option(info['item'])
        page.locator('#line-0-qty').fill('২০')
        page.locator('#line-0-price').fill('51.275')
        shot(page,'market-goods')
        tap(page,'ap.desk.ask')
        says(page,w('ap.desk.waitingWhy'))
        page.close()
        desk=person('rev1')
        desk.goto(origin+'/#/o/approvals/O06')
        desk.locator('.ap-review a[href*="/review_subject/"]').first.click()
        paper=desk.locator('.ap-subject')
        for text in ('Synthetic mill','Oil_৫L','২০','৫১.২৭৫','১,০২৫.৫','SHELF-১',w('ap.desk.boughtAt')): expect(paper).to_contain_text(text)
        expect(paper.locator('[role=note]')).to_have_count(0)
        shot(desk,'market-subject')
        desk.close()
        assert tell('approve RecordDirectPurchase')=='approved'
        page=person('buyer')
        page.goto(origin+'/#/b/'+business+'/buying/B17/f/direct_purchases')
        page.locator('.ap-desk-asked button.ap-order').click()
        says(page,w('ap.desk.approved'))
        # Who buys but may not receive goods at that shop is told what is missing. With it, the same approval finishes the purchase.
        tap(page,'ap.desk.savePurchase')
        says(page,w('ap.desk.marketWho'))
        assert tell('grant receive')=='granted'
        with page.expect_response(origin+'/api/v1/workspace/b04_record_direct_purchase') as saved:
            tap(page,'ap.desk.savePurchase')
        assert saved.value.status==200,saved.value.text()
        says(page,w('ap.desk.purchaseSaved'))
        page.goto(origin+'/#/b/'+business+'/buying/B17/f/purchase_orders')
        expect(page.locator('.ap-order').filter(has_text=w('ap.read.direct_purchases'))).to_contain_text('১,০২৫.৫')
        shot(page,'market-order')
        page.close()
        page=person('shop')
        page.goto(origin+'/#/b/'+business+'/s/'+site+'/stock/S07')
        says(page,'M-১৭')
        page.goto(origin+'/#/b/'+business+'/s/'+site+'/stock/S07/f/direct_purchases')
        says(page,w('ap.desk.noSlip'))
        page.close()

    # S10, S11, B24, B27: goods are used at the shop, counted there without the books, put right by somebody else, and what went bad leaves the stock.
    if info['sheets']:
        before=130 if info['market'] else 110
        bn=lambda text:text.translate(str.maketrans('0123456789','০১২৩৪৫৬৭৮৯'))
        def paper_of(action,*texts):
            desk=person('rev1')
            desk.goto(origin+'/#/o/approvals/O06')
            desk.locator('.ap-review a[href*="/review_subject/"]').first.click()
            paper=desk.locator('.ap-subject')
            for text in texts: expect(paper).to_contain_text(text)
            expect(paper.locator('[role=note]')).to_have_count(0)
            shot(desk,'subject-'+action)
            desk.close()
            assert tell('approve '+action)=='approved'
        page=person('shop')
        arrived=page.evaluate("new Date(trueNow()+6*3600000).toISOString().slice(0,16)")      # the minute that has begun: after the order, before the count
        page.goto(origin+'/#/b/'+business+'/s/'+site+'/stock/S10/f/b04_issue_stock')
        page.locator('#sheetNo').fill('IS-1')
        page.locator('#use-0-item').select_option(info['item'])
        page.locator('#use-0-qty').fill('৯০০')
        tap(page,'ap.desk.reviewReceipt')
        tap(page,'ap.desk.saveUse')
        says(page,w('ap.no.short'))
        tap(page,'ap.buy.change')
        page.locator('#use-0-qty').fill('১০')
        tap(page,'ap.desk.reviewReceipt')
        shot(page,'use')
        tap(page,'ap.desk.saveUse')
        says(page,w('ap.desk.useSaved'))
        page.wait_for_timeout(3000)
        page.goto(origin+'/#/b/'+business+'/s/'+site+'/stock/S11/f/b04_record_count')
        page.locator('#sheetNo').fill('CT-1')
        page.locator('#count-0-qty').fill(str(before-11))
        tap(page,'ap.desk.reviewReceipt')
        assert bn(str(before-10)) not in page.inner_text('#app')
        tap(page,'ap.desk.saveCount')
        says(page,w('ap.desk.countSaved'))
        page.goto(origin+'/#/b/'+business+'/s/'+site+'/stock/S11/f/stock_counts')
        page.locator('.ap-order').click()
        says(page,w('ap.desk.differs'))
        assert bn(str(before-10)) not in page.inner_text('#app') and '৳' not in page.inner_text('.ap-desk')
        shot(page,'count-shop')
        page.close()

        page=person('head')
        page.goto(origin+'/#/b/'+business+'/stock/B24/f/stock_counts')
        page.locator('.ap-order').click()
        says(page,'−১ ')
        page.locator('#reason').fill('Synthetic: one kilogram was spilled')
        tap(page,'ap.desk.ask')
        says(page,w('ap.desk.waitingWhy'))
        page.close()
        paper_of('ApproveCountAdjustment','Oil_৫L','CT-১','−১',w('ap.desk.worthWhy'))
        page=person('head')
        page.goto(origin+'/#/b/'+business+'/stock/B24/f/stock_counts')
        page.locator('.ap-desk-asked button').click()
        says(page,w('ap.desk.approved'))
        tap(page,'ap.desk.saveAdjust')
        says(page,w('ap.desk.adjusted'))
        shot(page,'count-put-right')

        page.goto(origin+'/#/b/'+business+'/stock/B27/f/b04_record_disposition')
        tap(page,'ap.desk.newWaste')
        if page.locator('#place').count(): page.locator('#place').select_option(index=1)
        page.locator('#item').select_option(info['item'])
        page.locator('#qty').fill('২')
        page.locator('#kind').select_option('SPOILED')
        page.locator('#reason').fill('Synthetic: a bag got wet')
        page.locator('#sheetNo').fill('WS-1')
        tap(page,'ap.desk.ask')
        says(page,w('ap.desk.waitingWhy'))
        shot(page,'waste-asked')
        page.close()
        paper_of('RecordDisposition','Oil_৫L','২',w('ap.desk.condition.SPOILED'),'Synthetic: a bag got wet',w('ap.desk.worthWhy'))
        page=person('head')
        page.goto(origin+'/#/b/'+business+'/stock/B27/f/b04_record_disposition')
        page.locator('.ap-desk-asked button').click()
        says(page,w('ap.desk.approved'))
        with page.expect_response(origin+'/api/v1/workspace/b04_record_disposition') as saved:
            tap(page,'ap.desk.saveWaste')
        assert saved.value.status==200,saved.value.text()
        says(page,w('ap.desk.wasteSaved'))
        page.goto(origin+'/#/b/'+business+'/stock/B30')
        for source,sheet in (('ISSUE','IS-১'),('COUNT','CT-১'),('WASTE','WS-১')):
            expect(rows(page).filter(has_text=w('ap.desk.source.'+source)).filter(has_text=sheet)).to_have_count(1)
        shot(page,'movements')
        page.close()
        def shelf():
            page=person('maker')
            page.goto(origin+'/#/b/'+business+'/stock/B22')
            expect(rows(page).filter(has_text='Oil_৫L')).to_contain_text(bn(str(before-13)))
            page.close()
        shelf()

        # K-215 (7): five came before that count and were written down after it. The delivery goes back by the moment of the count, and the shelf stays as it was counted.
        if info['counted']:
            page=person('buyer')
            page.goto(origin+'/#/b/'+business+'/buying/B17/f/b04_authorize_purchase')
            page.locator('#supplier').select_option(info['supplier'])
            page.locator('#line-0-item').select_option(info['item'])
            page.locator('#line-0-qty').fill('৫')
            page.locator('#line-0-price').fill('70')
            tap(page,'ap.desk.ask')
            says(page,w('ap.desk.waitingWhy'))
            assert tell('approve AuthorizePurchase')=='approved'
            tap(page,'ap.desk.checkApproval')
            tap(page,'ap.desk.giveOrder')
            says(page,w('ap.desk.orderGiven'))
            page.close()
            assert tell('late order')=='granted'
            page=person('head')
            page.goto(origin+'/#/b/'+business+'/s/'+site+'/stock/S07/f/b04_record_receipt_evidence')
            page.locator('.ap-order').first.click()
            page.locator('#noteNo').fill('DN-9')
            page.locator('#actual').fill(arrived)
            page.locator('#got-0-qty').fill('৫')
            tap(page,'ap.desk.reviewReceipt')
            tap(page,'ap.desk.saveReceipt')
            says(page,w('ap.desk.countedTitle'))
            tap(page,'ap.desk.ask')
            says(page,w('ap.desk.waitingWhy'))
            assert tell('approve RecordReceiptEvidence')=='approved'
            tap(page,'ap.desk.saveReceipt')
            says(page,w('ap.desk.receiptSaved'))
            page.goto(origin+'/#/b/'+business+'/stock/B30')
            late=rows(page).filter(has_text=w('ap.desk.source.RECEIPT')).filter(has_text='+৫ ')
            expect(late).to_contain_text(w('ap.desk.countedSince'))
            # The delivery that was billed says so, and offers no way that would end in a refusal.
            billed=rows(page).filter(has_text=w('ap.desk.source.RECEIPT')).filter(has_text=w('ap.desk.billedAlready'))
            expect(billed.first).to_be_visible()
            expect(billed.locator('.ap-undo')).to_have_count(0)
            shot(page,'counted-list')
            late.locator('.ap-undo').click()
            says(page,w('ap.desk.countedBack'))
            page.locator('#reason').fill('Synthetic: the wrong price')
            with page.expect_response(origin+'/api/v1/workspace/request_stock_reversal') as saved: tap(page,'ap.desk.ask')
            assert saved.value.status==200,saved.value.text()
            says(page,w('ap.desk.waitingWhy'))
            shot(page,'counted-asked')
            desk=person('rev1')
            desk.goto(origin+'/#/o/approvals/O06')
            desk.locator('.ap-review a[href*="/review_subject/"]').first.click()
            paper=desk.locator('.ap-subject')
            for text in (w('ap.desk.whichGoods'),'Oil_৫L · +৫ ','Synthetic mill','PO-',w('ap.desk.countedTitle'),w('ap.desk.countedBack'),'Synthetic: the wrong price'): expect(paper).to_contain_text(text)
            expect(paper).not_to_contain_text(w('ap.desk.unnamed'))
            shot(desk,'counted-subject')
            desk.close()
            assert tell('approve ReverseStockMovement')=='approved'
            tap(page,'ap.again')
            with page.expect_response(origin+'/api/v1/workspace/b04_reverse_stock_movement') as saved: tap(page,'ap.desk.undoNow')
            assert saved.value.status==200,saved.value.text()
            says(page,w('ap.desk.undone'))
            shot(page,'counted-undone')
            page.close()
            shelf()
    # B58: a rule of this business. Stricter is done at once; looser is asked for, approved by two others and finished here.
    if info['rules']:
        page=person('accountant')
        page.goto(origin+'/#/b/'+business+'/settings/B58/f/business_options')
        def rule():
            expect(rows(page)).to_have_count(6)   # the sixth, how far a yield may differ from its recipe, came with 214
            rows(page).filter(has_text=w('ap.option.pay.cash_opening_difference_limit')).get_by_role('button').click()
        def fill(value,reason):
            page.locator('#value').fill(value)
            page.locator('#reason').fill(reason)
            with page.expect_response(origin+'/api/v1/workspace/set_business_option') as sent: tap(page,'ap.desk.save')
            return sent.value.status
        rule()
        shot(page,'rule')
        assert fill('25','Synthetic: small change')==409
        says(page,w('ap.no.optionLoose'))
        tap(page,'ap.desk.ask')
        says(page,w('ap.desk.waitingWhy'))
        desk=person('rev1')
        desk.goto(origin+'/#/o/approvals/O06')
        desk.locator('.ap-review a[href*="/review_subject/"]').first.click()
        paper=desk.locator('.ap-subject')
        for text in (w('ap.option.pay.cash_opening_difference_limit'),w('ap.opt.fromStart'),'২৫','Synthetic: small change'): expect(paper).to_contain_text(text)
        expect(paper.locator('[role=note]')).to_have_count(0)
        shot(desk,'rule-subject')
        desk.close()
        assert tell('approve SetBusinessOption')=='approved'
        tap(page,'ap.desk.checkApproval')
        with page.expect_response(origin+'/api/v1/workspace/set_business_option') as saved: tap(page,'ap.desk.changeNow')
        assert saved.value.status==200,saved.value.text()
        says(page,w('ap.opt.saved'))
        tap(page,'ap.screen.B58')
        rule()
        says(page,w('ap.opt.fromBusiness'))
        page.locator('#mode').select_option('VALUE')          # with a value of its own there is also the way back to the company's
        assert fill('10.50','Synthetic: stricter again')==200
        says(page,w('ap.opt.saved'))
        tap(page,'ap.screen.B58')
        expect(rows(page).filter(has_text=w('ap.option.pay.cash_opening_difference_limit'))).to_contain_text(w('ap.opt.fromBusiness'))
        shot(page,'rules')
        page.close()

    # Eggs are kept in pieces and ordered by the dozen (C10-REVIEW-2 on #542): the bill page says what is left in dozens, as it asks. Five are typed, not sixty.
    dozen=tell('dozen')
    page=person('buyer')
    page.goto(origin+'/#/b/'+business+'/buying/B17/f/b04_authorize_purchase')
    page.locator('#supplier').select_option(info['supplier'])
    page.locator('#line-0-item').select_option(dozen['item'])
    page.locator('#line-0-unit').select_option(dozen['unit'])
    page.locator('#line-0-qty').fill('৫')
    page.locator('#line-0-price').fill('150')
    tap(page,'ap.desk.ask')
    says(page,w('ap.desk.waitingWhy'))
    assert tell('approve AuthorizePurchase')=='approved'
    tap(page,'ap.desk.checkApproval')
    tap(page,'ap.desk.giveOrder')
    says(page,w('ap.desk.orderGiven'))
    page.close()
    page=person('shop')
    page.goto(origin+'/#/b/'+business+'/s/'+site+'/stock/S07/f/b04_record_receipt_evidence')
    page.wait_for_timeout(max(0,60000-page.evaluate('trueNow()%60000'))+500)      # the time of a delivery is a whole minute, and the item is bought here only since a moment ago
    page.locator('.ap-order').first.click()      # the newest order stands first
    order=page.locator('.ap-desk h3').first.inner_text().split(' · ')[0]
    page.locator('#noteNo').fill('DN-12')
    page.locator('#got-0-qty').fill('৫')
    says(page,'Synthetic egg')
    tap(page,'ap.desk.reviewReceipt')
    tap(page,'ap.desk.saveReceipt')
    says(page,w('ap.desk.receiptSaved'))
    page.close()
    page=person('clerk')
    page.goto(origin+'/#/b/'+business+'/buying/B19/f/b04_match_supplier_invoice')
    page.get_by_role('button',name=order).click()
    says(page,w('ap.desk.notBilled')+' ৫ ডজন (৬০ পিস) · '+w('ap.desk.orderPrice')+' XTS ১৫০ '+w('ap.desk.per').replace('{unit}','ডজন'))
    page.locator('#billNo').fill('EGG-1')
    page.locator('#billDate').fill(today)
    page.locator('#bill-0-qty').fill('৫')
    page.locator('#bill-0-price').fill('১৫০')
    says(page,'XTS ৭৫০')
    shot(page,'bill-dozen')
    tap(page,'ap.desk.reviewReceipt')
    with page.expect_response(origin+'/api/v1/workspace/b04_match_supplier_invoice') as saved: tap(page,'ap.desk.saveBill')
    assert saved.value.status==200,saved.value.text()
    says(page,w('ap.desk.billPosted'))
    page.close()
    assert not errors,errors

with tempfile.TemporaryDirectory(prefix='core10-slice1-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_slice1')
        psql(run_pg.migration_sql(Path('migrations')),db='app_slice1')
        with subprocess.Popen(['node','tests/app-slice1-live.test.mjs',str(sock),'app_slice1'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
            try:
                info=json.loads(server.stdout.readline())
                with sync_playwright() as engine:
                    browser=engine.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'))
                    journey(browser,info,server)
                    browser.close()
            finally:
                server.stdin.close()
        assert server.returncode==0
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{stdio:['ignore','inherit','inherit']});
  });
} else if (process.argv.length>2) {
  await serve(...process.argv.slice(2));
}

// Only the disposable, socket-only database created above.
async function serve(socketDir,database) {
  let server;
  const members=['maker','owner','stager','boss','buyer','shop','head','accountant','clerk','payer',...ROUTE_MEMBERS];
  const H=await uiHarness('s1',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,trust,S}=H;
  try {
    const {A}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    const fixture=await moneyFixtures(H,A),market=!!CONSOLE_OPS.b04_record_direct_purchase,sheets=!!CONSOLE_OPS.b04_record_count,costs=!!CONSOLE_OPS.b04_record_operating_expense,rules=!!CONSOLE_OPS.set_business_option;
    await fixture.routeMoney(['ApproveOpening','AuthorizePurchase','RecordReceiptEvidence','RecordManualBankTender','AllocateOpenItem',...(market?['RecordDirectPurchase']:[]),...(sheets?['IssueStock','RecordDisposition','ApproveCountAdjustment']:[]),...(costs?['RecordOperatingExpense','ReverseOperatingExpense']:[])]);
    for (const action of ['ReverseStockMovement','SetAccountRole','RegisterBankAccount',...(rules?['SetBusinessOption']:[])])
      await H.as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,${action}::text,'NONMONETARY'::text)`);
    const entity=await fixture.entity(),now=(ms=0)=>new Date(Date.now()+ms).toISOString();
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    const done=async(who,op,input)=>{const r=await call(who,op,input,{idempotency_key:key(op)});assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    const grantAt=(who,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
      VALUES (${randomUUID()},${A.T},1,${A.vf},${A.vf},${A.m[who]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
    const leaf=randomUUID(),profile=randomUUID(),business=randomUUID(),businessScope=randomUUID();
    await admin.begin(async tx=>{
      await tx`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-slice1',
        ${tx.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2025-01-01T00:00:00Z',
          parameters:{profile_key:'synthetic-slice1',required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:randomUUID()}})},'READY')`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${entity},now()-interval '1 day')`;
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key) VALUES (${business},${A.T},1,now(),now(),'Synthetic bakery',${profile},'ACTIVE','setup-slice1')`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to) VALUES (${randomUUID()},${A.T},1,now(),now(),${business},${entity},'2025-01-01T00:00:00Z',NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to) VALUES (${businessScope},${A.T},'BUSINESS',${entity},${business},'2025-01-01T00:00:00Z',NULL)`;
    });
    for (const action of ['CreateSite','ConfigureLocation','RegisterItem','RegisterParty']) await A.grant('owner',action);
    const site=(await done('owner','create_site',{business_id:business,site_name:'Synthetic WH-1',site_kind:'SHOP',site_code:'ONE',effective_from:now()})).site_id;
    await done('owner','configure_location',{site_id:site,location_code:'SHELF-1',location_kind:'STORE',effective_from:now()});
    const [{scope:siteScope}]=await admin`SELECT id scope FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${site}`;
    const [{id:kg}]=await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'kg','MASS',3) AS id`;
    const {item_id:item}=await done('owner','register_item',{item_name:'Oil_5L',item_kind:'GOODS',base_uom_id:kg});
    const [{n}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile'`;
    await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${n},'134') FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
    await grantAt('owner','SetBusinessItemProfile',businessScope);
    await H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:business,item_id:item,expected_revision:0,
      effective_from:now(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,
      accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:kg,purchase_uom_id:kg,sales_uom_id:kg})},${key('p')})`);
    const supplier=(await done('owner','register_party',{party_name:'Synthetic mill',role_key:'supplier'})).party_id;
    await fixture.period(entity,'2020-01-01','2035-12-31');
    const account={};
    for (const [code,kind] of [['1300','ASSET'],['1310','ASSET'],['2100','LIABILITY'],['3900','EQUITY'],['2200','LIABILITY'],['1400','ASSET'],['1010','ASSET'],['5100','EXPENSE'],['5200','EXPENSE'],['5300','EXPENSE'],['5400','EXPENSE']])
      account[code]=(await admin`SELECT api._publish_synthetic_account(${A.T}::uuid,${entity}::uuid,${code},${kind},NULL::text) AS id`)[0].id;
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
        VALUES (${randomUUID()},${A.T},'method_version_ref','ApproveOpening/1',${A.R},'c10.stock-valuation-method.r1',${randomUUID()},${'d'.repeat(64)},${randomUUID()},'2025-01-01T00:00:00Z',NULL)`;});
    for (const action of ['OpenEvidenceIntent','RegisterOpeningSourceEvidence','StageOpeningR1','SwitchContext']) await grantAt('stager',action,leaf);
    await A.grant('boss','ApproveOpening');
    await A.grant('boss','StageOpening');
    for (const action of ['SetAccountRole','SwitchContext']) await grantAt('accountant',action,leaf);
    for (const action of ['AuthorizePurchase','RegisterItem','RegisterParty']) await A.grant('buyer',action);
    for (const action of ['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','RecordReceiptEvidence','SwitchContext']) await grantAt('shop',action,siteScope);
    await A.grant('head','ReverseStockMovement');
    if (market) {
      await A.grant('buyer','RecordDirectPurchase');
      await grantAt('buyer','WithdrawPurchaseSlip',siteScope);
      for (const action of ['OpenEvidenceIntent','RegisterGoodsReceiptEvidence','SwitchContext']) await grantAt('buyer',action,siteScope);
    }
    if (costs) {
      await grantAt('shop','RegisterExpenseEvidence',siteScope);
      await A.grant('head','RecordOperatingExpense');
      await A.grant('head','ReverseOperatingExpense');
      await grantAt('head','ReverseOperatingExpense',siteScope);
    }
    if (sheets) {
      for (const action of ['RegisterStockSheetEvidence','IssueStock','RecordCount']) await grantAt('shop',action,siteScope);
      for (const action of ['OpenEvidenceIntent','RegisterStockSheetEvidence','SwitchContext']) await grantAt('head',action,siteScope);
      for (const action of ['RecordDisposition','ApproveCountAdjustment']) await A.grant('head',action);
    }
    if (rules) {
      // The names of the rules to come (#465, #466), registered here as the migrations will do it; one that is there already stays as it is.
      await A.grant('accountant','SetBusinessOption');      // asking is a request at the root
      await grantAt('accountant','SetBusinessOption',leaf);
      const [{n:made}]=await admin`SELECT handler_migration n FROM iam.grantable_action WHERE action_key='SetBusinessOption'`;
      for (const [key,kind,value,none,loosens,where] of [['pack.production','BOOL','false',false,'NEVER','BUSINESS'],['pay.bank_account_second_person','BOOL','true',false,'FALSE','ENTITY'],['pay.cash_closing_difference_limit','AMOUNT',null,true,'HIGHER','BOTH'],
        ['pay.cash_opening_difference_limit','AMOUNT','0',false,'HIGHER','BOTH'],['pay.expense_of_paused_shop','BOOL','true',false,'TRUE','BOTH']])
        await admin`INSERT INTO pol.option_definition (option_key,value_kind,default_value,none_allowed,loosens,place,handler_migration,purpose) VALUES (${key},${kind},${value},${none},${loosens},${where},${made},'a synthetic option of this test') ON CONFLICT DO NOTHING`;
    }
    await A.grant('accountant','SetAccountRole');      // asking for a change is a request at the root; the change itself is at the entity
    await grantAt('clerk','MatchSupplierInvoice',leaf);
    await grantAt('head','ResolveInvoiceMatch',leaf);
    await A.grant('accountant','RegisterBankAccount');
    await grantAt('accountant','RegisterBankAccount',leaf);
    for (const action of ['RecordManualBankTender','AllocateOpenItem']) { await A.grant('payer',action); await grantAt('payer',action,leaf); }
    for (const action of ['OpenEvidenceIntent','RegisterBankPaymentEvidence']) await grantAt('payer',action,leaf);
    for (const who of ['clerk','head','payer']) await grantAt(who,'SwitchContext',leaf);
    // The reports of a business are read with a grant at that business (143), not with the one at the legal entity that the work itself needs.
    await grantAt('clerk','MatchSupplierInvoice',businessScope);
    await grantAt('payer','RecordManualBankTender',businessScope);
    for (const who of ['clerk','payer']) await grantAt(who,'SwitchContext',businessScope);
    // Business pages need the hierarchy read (074), which today answers only holders of a hierarchy or site writer's action at the root.
    // A person with nothing but the grant of the work cannot open them yet (#389). Remove this line when such a read exists.
    for (const who of ['stager','boss','accountant','buyer','shop','head','clerk','payer']) await A.grant(who,'ConfigureLocation');
    await new Promise(resolve=>setTimeout(resolve,1200));     // the item profile is in force before the opening date
    // These accounts already have their use; the screen gives the one that is missing.
    for (const [role_key,code] of [['INVENTORY','1300'],['OPENING_EQUITY','3900'],['SUPPLIER_PAYABLE','2200'],['SUPPLIER_ADVANCE','1400'],...(sheets?[['COST_OF_GOODS','5100'],['STOCK_WASTE','5200'],['STOCK_COUNT_DIFFERENCE','5300']]:[])]) {
      const given=await call('accountant','set_account_role',{entity_id:entity,role_key,account_id:account[code],expected_revision:0,effective_from:now(-2000)},{scope_id:leaf,idempotency_key:key('role')});
      assert.equal(given.status,200,JSON.stringify(given.body));
    }
    // Replace provider lookup only. The server and database verify locally signed subjects.
    const auth={getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub,is_anonymous:false}},error:null})};
    server=composeRuntime({authIssuer:trust.issuer,authAudience:trust.audience,authAlgorithm:trust.algorithm,authPublicKeys:JSON.stringify(trust.publicKeys),browserAuthUrl:'/auth/v1'},{createApp,sql:w,auth}).app;
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const users={};
    for (const who of ['maker','stager','boss','accountant','buyer','shop','head','clerk','payer','rev1']) users[who]={token:await H.token(who),subject:H.S(who)};
    console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,tenant:A.T,business,site,market,sheets,costs,rules,counted:CONSOLE_OPS.request_stock_reversal.fields.counted_at!==undefined,supplier,item,payable:account['2100'],store:account['1310'],bank:account['1010'],users}));
    for await (const message of createInterface({input:process.stdin})) {
      if (message==='late order') {
        await A.grant('head','RecordReceiptEvidence');      // asking is a request at the root
        for (const action of ['RecordReceiptEvidence','RegisterGoodsReceiptEvidence']) await grantAt('head',action,siteScope);
        console.log(JSON.stringify('granted')); continue;
      }
      if (message==='grant receive') { await grantAt('buyer','RecordReceiptEvidence',siteScope); console.log(JSON.stringify('granted')); continue; }
      if (message==='grant cost') { await grantAt('head','RecordOperatingExpense',siteScope); console.log(JSON.stringify('granted')); continue; }
      if (message==='dozen') {
        const [[{id:pc}],[{id:unit}]]=[await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'pc','COUNT',0) AS id`,await admin`SELECT api._publish_synthetic_unit(${A.T}::uuid,'dozen','COUNT',0) AS id`];
        const {item_id:egg}=await done('owner','register_item',{item_name:'Synthetic egg',item_kind:'GOODS',base_uom_id:pc});
        await A.grant('owner','PublishConversion');
        await done('owner','publish_conversion',{from_uom_id:unit,to_uom_id:pc,numerator:'12',denominator:'1',rounding:'HALF_EVEN',effective_from:now()});
        await H.as('owner',tx=>tx`SELECT * FROM api.set_business_item_profile(${S('owner')},${A.T}::uuid,${tx.json({business_id:business,item_id:egg,expected_revision:0,
          effective_from:now(300),roles:['RAW_MATERIAL'],can_buy:true,can_sell:false,can_stock:true,can_manufacture:false,can_rent:false,can_maintain:false,
          accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:pc,purchase_uom_id:unit,sales_uom_id:pc})},${key('p')})`);
        await new Promise(resolve=>setTimeout(resolve,1200));
        console.log(JSON.stringify({item:egg,unit})); continue;
      }
      const action=message.replace('approve ','');
      for (const who of ['rev1','rev2']) {
        const {body}=await call(who,'reviews',{}),r=body.rows.find(x=>x.action_key===action);
        assert.ok(r,who+' sees '+action+' '+JSON.stringify(body.rows));
        const answer=await call(who,'review_approve',{request_id:r.request_id??r.id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
          route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'Synthetic: checked and agreed'},{idempotency_key:key('review')});
        assert.equal(answer.status,200,JSON.stringify(answer.body));
      }
      console.log(JSON.stringify('approved'));
    }
  } finally {
    server?.close();
    await Promise.all([admin.end(),w.end()]);
  }
}
