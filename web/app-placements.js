// Where the app shows each operation that the old console never had. Data only: the app does not load this file and nothing here grants or
// enables anything. The server's catalog alone decides what is on. tests/app-placements.test.mjs proves every line against the app itself.
//
// An entry may be here before its operation reaches the server. Such an entry has no effect until then.

// op     the operation
// menu   the Center screens (S_Screen_map) that reach it
// as     'task': the screen lists it as a task or a list; 'board': its figures are on the board; 'choices': it fills a picker of the form
// file   the app file that calls it
// words  the title and the labels of what the user fills in, as shown on the screen
// test   the app test that uses it
const at = (as, file, test, menu, ops) => Object.entries(ops).map(([op, words]) =>
  Object.freeze({op, as, menu: Object.freeze(menu.split(' ')), file, words: Object.freeze(words.split(' ')), test}));

export const APP_PLACEMENTS = Object.freeze([
  ...at('board', 'app-main.js', 'app-scope-boards', 'O01', {owner_board: 'ap.kpi.businesses ap.kpi.sites ap.kpi.active_sites ap.kpi.locations'}),
  ...at('board', 'app-main.js', 'app-scope-boards', 'B01', {business_board: 'ap.kpi.sites ap.kpi.active_sites ap.kpi.locations'}),
  ...at('task', 'app-main.js', 'app-shop-owner', 'B01', {business_home: 'ap.read.business_home ap.home.path ap.home.stock ap.home.owed ap.home.orders ap.home.sales'}),
  ...at('board', 'app-main.js', 'app-scope-boards', 'S01', {site_board: 'ap.kpi.locations'}),
  ...at('task', 'app-main.js', 'app-ledger-browser', 'B42', {journals: 'ap.report.journals ap.ledger.start ap.ledger.end'}),
  ...at('task', 'app-main.js', 'app-ledger-browser', 'B46', {trial_balance: 'ap.report.trial_balance ap.ledger.start ap.ledger.end'}),
  ...at('task', 'app-main.js', 'app-reports', 'B22 S06', {stock_on_hand: 'ap.report.stock_on_hand ap.stockQty', stock_valuation: 'ap.report.stock_valuation ap.stockValue ap.stockValueNote'}),
  ...at('task', 'app-actions.js', 'app-purchase-screen', 'B15', {
    purchase_requests: 'ap.read.purchase_requests',
    record_purchase_request_synthetic: 'ws.op.record_purchase_request_synthetic ap.site ws.field.needed_at ws.field.reason ws.field.item_id ws.field.qty ws.field.description',
  }),
  ...at('choices', 'app-actions.js', 'app-purchase-screen', 'B15', {manual_purchase_options: 'ap.site ws.field.item_id'}),
  ...at('task', 'app-main.js', 'app-slice1-screens', 'B18 S07', {receipts: 'ap.report.receipts ap.desk.note'}),
  ...at('task', 'app-main.js', 'app-slice1-screens', 'B30', {stock_movements: 'ap.report.stock_movements ap.desk.undo'}),
  ...at('task', 'app-main.js', 'app-sales-screens', 'B31', {
    sales: 'ap.report.sales ap.sale.byBill ap.desk.open ap.sale.seeVoucher', daily_sales: 'ap.report.daily_sales ap.sale.received ap.sale.cost ap.sale.costBack', below_cost: 'ap.report.below_cost ap.sale.loss ap.sale.soldFor ap.sale.cost ap.sale.seeVoucher'}),
  ...at('task', 'app-main.js', 'app-sales-screens', 'B37', {customer_dues: 'ap.report.customer_dues ap.sale.take'}),
  ...at('task', 'app-main.js', 'app-sales-screens', 'B40', {customer_payments: 'ap.report.customer_payments ap.sale.seeVoucher'}),
  ...at('task', 'app-sales.js', 'app-sales-screens', 'S12 B31', {
    sales_counter: 'ap.read.sales_counter ap.itemFlow.goods ap.sale.basket ap.sale.waiting',
    commit_order: 'ap.design.CommitOrder ap.sale.customer ws.field.qty ap.sale.lower ap.sale.cash ap.sale.credit ap.itemFlow.goods ap.sale.drawer ap.desk.total ap.read.sales_counter'}),
  ...at('task', 'app-sales.js', 'app-sales-screens', 'S12 B40', {
    use_customer_advance: 'ap.read.use_customer_advance ap.sale.voucher ap.sale.useAdvance ap.sale.advance ap.read.sales_counter',
    request_advance_refund_approval: 'ap.read.request_advance_refund_approval ap.sale.advance ap.sale.giveBack ap.sale.advanceBackWhy ap.desk.ask ap.read.sales_counter'}),
  ...at('task', 'app-sales.js', 'app-sales-screens', 'B31', {
    sale: 'ap.read.sale ap.sale.voucher ap.sale.got ap.desk.open',
    open_return_slip: 'ap.read.open_return_slip ap.read.sale ap.sale.paperNo ws.field.reason ap.sale.takeBack ap.sale.partBack ap.sale.comesBack ap.sale.partHint',
    register_return_slip: 'ap.read.register_return_slip ap.read.sale ap.sale.paperNo ws.field.reason ap.sale.takeBack ap.sale.partBack ap.sale.comesBack ap.sale.partHint',
    request_sale_return_approval: 'ap.read.request_sale_return_approval ap.read.sale ap.sale.takeBack ap.sale.takeBackWhy ws.field.reason ap.desk.ask',
    cancel_order: 'ap.read.cancel_order ap.read.sale ws.field.reason ap.sale.takeBack ap.desk.waiting ap.desk.checkApproval ap.sale.takenBack',
    request_part_return_approval: 'ap.read.request_part_return_approval ap.read.sale ap.sale.partBack ap.sale.partWhy ap.sale.partHint ap.sale.comesBack ws.field.reason ap.desk.ask',
    accept_return: 'ap.read.accept_return ap.read.sale ws.field.reason ap.sale.partBack ap.sale.partNow ap.desk.waiting ap.desk.checkApproval ap.sale.partOutdated ap.sale.partTaken ap.sale.comesBack ap.sale.partHint',
    b04_record_verified_refund: 'ap.read.b04_record_verified_refund ap.sale.giveBack ap.sale.giveNow ap.sale.drawer ap.sale.takenBack'}),
  ...at('task', 'app-sales.js', 'app-sales-screens', 'B32', {
    sales_setup: 'ap.read.sales_setup ap.sale.lists ap.sale.noList',
    prepare_price_list: 'ap.read.prepare_price_list ap.sale.listLead ap.sale.note ap.sale.replaceNote ap.sale.saveList ap.read.sales_setup ap.sale.lists',
    approve_price: 'ap.read.approve_price ap.sale.startAt ap.sale.publish ap.read.sales_setup ap.sale.lists',
    set_sales_settings: 'ap.read.set_sales_settings ap.sale.walkIn ap.sale.maxDiscount ap.sale.opt.customer_credit_allowed ap.sale.opt.walk_in_unpaid_stops_next_sale ap.sale.opt.cash_only_into_own_drawer ap.sale.opt.price_needs_second_person ap.sale.opt.sale_below_cost_stops ap.sale.opt.return_paper_required ap.sale.opt.customer_advance_allowed ap.sale.returnDays ap.sale.sellFrom ap.read.sales_setup'}),
  ...at('task', 'app-sales.js', 'app-sales-screens', 'S13', {
    cash_drawers: 'ap.read.cash_drawers ap.sale.myDrawer ap.sale.otherDrawer ap.sale.held.CLOSE_COUNT',
    open_cash_sheet: 'ap.read.open_cash_sheet ap.sale.count.OPEN ap.sale.count.CLOSE ap.site ap.sale.myDrawer ap.sale.do.OPEN ap.sale.do.CLOSE ap.sale.do.RELEASE',
    register_cash_sheet: 'ap.read.register_cash_sheet ap.sale.count.OPEN ap.sale.count.CLOSE ap.site ap.sale.myDrawer ap.sale.do.OPEN ap.sale.do.CLOSE ap.sale.do.RELEASE',
    open_handover_sheet: 'ap.read.open_handover_sheet ap.sale.hand ap.sale.handWho ap.sale.handUnsure ap.sale.handLater ap.sale.handTo ap.sale.handFrom ap.sale.handAmount ap.sale.handCheck ap.sale.sure.HAND ap.sale.do.HAND',
    register_handover_sheet: 'ap.read.register_handover_sheet ap.sale.hand ap.sale.handWho ap.sale.handUnsure ap.sale.handLater ap.sale.handTo ap.sale.handFrom ap.sale.handAmount ap.sale.handCheck ap.sale.sure.HAND ap.sale.do.HAND',
    b04_record_cash_handover: 'ap.read.b04_record_cash_handover ap.sale.hand ap.sale.handWho ap.sale.handUnsure ap.sale.handLater ap.sale.handTo ap.sale.handFrom ap.sale.handAmount ap.sale.handCheck ap.sale.sure.HAND ap.sale.do.HAND ap.sale.did.HAND ap.sale.handed',
    request_cash_difference_approval: 'ap.read.request_cash_difference_approval ap.sale.off.title ap.sale.off.why ap.sale.off.CLOSE ap.sale.off.OPENING ap.site ap.sale.myDrawer ap.sale.otherDrawer ap.sale.openedAt ap.sale.off.at ap.sale.difference ap.desk.ask ap.sale.did.OFF_ASKED',
    b04_post_cash_difference: 'ap.read.b04_post_cash_difference ap.sale.off.title ap.sale.off.CLOSE ap.sale.off.OPENING ap.site ap.sale.myDrawer ap.sale.otherDrawer ap.sale.openedAt ap.sale.off.at ap.sale.difference ap.sale.off.now ap.sale.did.OFF_POSTED'}),
  ...at('task', 'app-sales.js', 'app-sales-screens', 'S13 B43', {
    shop_day: 'ap.read.shop_day ap.close.which ap.close.open ap.close.cash ap.close.drawers ap.close.stock ap.close.left ap.sale.counted ap.sale.received'}),
  ...at('task', 'app-main.js', 'app-slice1-screens', 'B19', {supplier_bills: 'ap.report.supplier_bills ap.desk.bill ap.desk.due ap.desk.open'}),
  ...at('task', 'app-main.js', 'app-slice1-screens', 'B21', {supplier_payables: 'ap.report.supplier_payables ap.desk.open ap.desk.unused'}),
  ...at('task', 'app-main.js', 'app-slice1-screens', 'B41', {supplier_payments: 'ap.report.supplier_payments ap.desk.bankRef'}),
  ...at('task', 'app-buying.js', 'app-slice1-screens', 'B12', {opening_plan: 'ap.read.opening_plan ap.desk.batch ap.stageAsOf ap.desk.total'}),
  ...at('task', 'app-main.js', 'app-review-subject', 'O06 O07', {review_subject: 'ap.read.review_subject ap.desk.askedAt ap.desk.askedSum ws.field.valid_until'}),
  ...at('task', 'app-buying.js', 'app-slice1-screens', 'O23', {
    account_roles: 'ap.read.account_roles ap.desk.rolesLead',
    set_account_role: 'ap.read.set_account_role ap.desk.roleFor ap.desk.account ws.field.effective_from ap.desk.changeNow',
    request_account_role_change: 'ap.read.request_account_role_change ap.desk.ask ap.desk.roleFor ap.desk.account ws.field.effective_from ws.field.reason',
  }),
  ...at('task', 'app-buying.js', 'app-stock-rule', 'B12 O23', {
    method_definitions: 'ap.read.method_definitions ap.method.lead ap.method.rule ap.method.average',
    record_release_evidence: 'ap.design.RecordEvidence ap.method.proof ap.method.release ap.method.paper ap.method.seen ap.method.proofNow',
    review_capability_registration: 'ap.read.review_capability_registration ap.method.check ap.method.proof ws.field.reason ap.method.yes ap.method.no',
    register_capability: 'ap.design.RegisterCapability ap.method.list ap.method.rule ap.method.proof ap.method.check ap.method.listNow',
    request_method_definition: 'ap.design.RegisterRuleDefinition ap.method.ask ap.method.rule ap.method.paper ap.desk.ask ws.field.valid_until',
    register_method_definition: 'ap.design.RegisterRuleDefinition ap.method.answer ap.method.start ap.method.startNow ap.method.openingAfter',
  }),
  ...at('task', 'app-buying.js', 'app-slice1-screens', 'B17', {purchase_orders: 'ap.read.purchase_orders ap.desk.ordered ap.desk.received ap.desk.left'}),
  ...at('task', 'app-buying.js', 'app-slice1-screens', 'B12', {request_opening_approval: 'ap.read.request_opening_approval ap.desk.ask ap.desk.batch ws.field.valid_until'}),
  ...at('task', 'app-buying.js', 'app-slice1-screens', 'B17', {
    request_purchase_approval: 'ap.read.request_purchase_approval ap.desk.ask ap.desk.supplier ws.field.item_id ws.field.qty ap.desk.price ap.desk.limit ws.field.valid_until'}),
  ...at('task', 'app-buying.js', 'app-slice1-screens', 'B18 S07', {
    open_delivery_note: 'ap.read.open_delivery_note ap.desk.noteNo ap.desk.ordered',
    register_delivery_note: 'ap.read.register_delivery_note ap.desk.noteNo ap.desk.ordered',
    request_receipt_approval: 'ap.read.request_receipt_approval ap.desk.ask ap.desk.aboveTitle ap.desk.ordered ap.desk.note ap.desk.when ws.field.item_id ws.field.qty ws.field.valid_until'}),
  ...at('task', 'app-buying.js', 'app-slice1-screens', 'B30', {
    request_stock_reversal: 'ap.read.request_stock_reversal ap.desk.ask ap.desk.countedAt ap.report.stock_movements ws.field.reason ws.field.valid_until'}),
  ...at('task', 'app-buying.js', 'app-slice1-money', 'B19', {
    supplier_invoices: 'ap.read.supplier_invoices ap.desk.noBillWaits ap.desk.billAnswered',
    b04_resolve_invoice_match: 'ap.read.b04_resolve_invoice_match ap.read.supplier_invoices ap.desk.billOther ap.desk.billDrop ap.desk.billAlike ws.field.reason'}),
  ...at('task', 'app-buying.js', 'app-slice1-money', 'B41', {
    bank_accounts: 'ap.read.bank_accounts ap.desk.noBank ap.desk.account',
    request_bank_account: 'ap.read.request_bank_account ap.desk.ask ap.desk.bankName ap.desk.bankLast ap.desk.account ap.desk.paidAmount ws.field.reason ws.field.valid_until',
    register_bank_account: 'ap.read.register_bank_account ap.desk.bankAdd ap.desk.bankName ap.desk.bankLast ap.desk.account ap.desk.paidAmount',
    supplier_payment_desk: 'ap.read.supplier_payment_desk ap.desk.owed ap.desk.payWhom',
    open_bank_advice: 'ap.read.open_bank_advice ap.desk.bankPaper ap.desk.bankFrom ap.desk.bankRef ap.desk.paidAmount ap.desk.paidAt',
    register_bank_advice: 'ap.read.register_bank_advice ap.desk.bankPaper ap.desk.bankFrom ap.desk.bankRef ap.desk.paidAmount ap.desk.paidAt',
    request_supplier_payment_approval: 'ap.read.request_supplier_payment_approval ap.desk.ask ap.desk.bankPaper ap.desk.bankFrom ap.desk.bankRef ap.desk.paidAmount ap.desk.paidAt ap.desk.supplier ap.desk.payBills ap.desk.aheadFor ws.field.valid_until'}),
  ...at('task', 'app-buying.js', 'app-slice1-money', 'B21', {
    request_advance_use_approval: 'ap.read.request_advance_use_approval ap.desk.ask ap.desk.bill ap.desk.kind.ADVANCE ap.desk.useAmount ws.field.valid_until'}),
  ...at('task', 'app-buying.js', 'app-off-bill', 'B41 B21', {
    paid_bills: 'ap.read.paid_bills ap.off.lead ap.off.which ap.off.past',
    request_payment_off_bill_approval: 'ap.read.request_payment_off_bill_approval ap.off.stays ap.desk.bill ap.off.amount ap.desk.papers ws.field.reason ws.field.valid_until ap.desk.ask'}),
  ...at('task', 'app-buying.js', 'app-payback', 'B41', {
    payments_back: 'ap.read.payments_back ap.payback.lead ap.payback.which ap.payback.past',
    request_payment_back_approval: 'ap.read.request_payment_back_approval ap.payback.payment ap.payback.case ap.cost.returnPaper ap.cost.backTo ap.desk.papers ws.field.reason ws.field.valid_until ap.desk.ask',
    reverse_supplier_payment: 'ap.read.reverse_supplier_payment ap.payback.payment ap.payback.case ap.cost.returnPaper ap.cost.backTo ap.desk.papers ws.field.reason'}),
  ...at('task', 'app-buying.js', 'app-goods-sent-back', 'B20', {
    supplier_returns: 'ap.read.supplier_returns ap.sentback.lead ap.sentback.which ap.sentback.past',
    request_supplier_return_approval: 'ap.read.request_supplier_return_approval ap.sentback.delivery ap.sentback.howMuch ap.desk.conditionTitle ap.make.lot ws.field.reason ap.desk.sheetNo ws.field.valid_until ap.desk.ask',
    b04_return_supplier_goods: 'ap.read.b04_return_supplier_goods ap.sentback.delivery ap.sentback.howMuch ap.desk.conditionTitle ap.make.lot ws.field.reason ap.desk.sheetNo'}),
  ...at('task', 'app-buying.js', 'app-credit-note', 'B20 B21', {
    supplier_credits: 'ap.read.supplier_credits ap.credit.lead ap.credit.which ap.credit.past',
    open_supplier_credit_paper: 'ap.read.open_supplier_credit_paper ap.desk.supplier ap.credit.number ap.credit.sum ap.credit.date',
    register_supplier_credit_paper: 'ap.read.register_supplier_credit_paper ap.desk.supplier ap.credit.number ap.credit.sum ap.credit.date',
    request_supplier_credit_approval: 'ap.read.request_supplier_credit_approval ap.credit.goodsBack ap.desk.bill ap.credit.onPaper ap.credit.sum ap.credit.number ap.credit.date ap.credit.paper ap.credit.alike ws.field.valid_until ap.desk.ask',
    recognize_supplier_credit_note: 'ap.read.recognize_supplier_credit_note ap.credit.goodsBack ap.desk.bill ap.credit.onPaper ap.credit.sum ap.credit.number ap.credit.date ap.credit.paper ap.credit.alike'}),
  ...at('task', 'app-buying.js', 'app-credit-note-back', 'B21', {
    supplier_credits_back: 'ap.read.supplier_credits_back ap.creditback.lead ap.creditback.which ap.creditback.past',
    request_supplier_credit_back_approval: 'ap.read.request_supplier_credit_back_approval ap.read.supplier_credits ws.field.reason ws.field.valid_until ap.desk.ask',
    reverse_supplier_credit_note: 'ap.read.reverse_supplier_credit_note ap.read.supplier_credits ws.field.reason'}),
  ...at('task', 'app-buying.js', 'app-market-purchase', 'B17 S07', {
    direct_purchases: 'ap.read.direct_purchases ap.desk.marketLead ap.desk.slips',
    open_purchase_slip: 'ap.read.open_purchase_slip ap.desk.newSlip ap.desk.saveSlip ap.desk.supplier ap.desk.slipNo ap.desk.slipTotal',
    register_purchase_slip: 'ap.read.register_purchase_slip ap.desk.saveSlip ap.desk.supplier ap.desk.slipNo ap.desk.slipTotal',
    withdraw_purchase_slip: 'ap.read.withdraw_purchase_slip ap.slip.out ap.slip.do ap.slip.why ap.desk.slipNo ws.field.reason',
    request_direct_purchase_approval: 'ap.read.request_direct_purchase_approval ap.desk.ask ap.desk.supplier ap.desk.slipNo ap.desk.boughtAt ap.desk.store ws.field.item_id ws.field.qty ap.desk.price ws.field.valid_until',
    b04_record_direct_purchase: 'ap.read.b04_record_direct_purchase ap.desk.savePurchase ap.desk.supplier ap.desk.slipNo ap.desk.boughtAt ap.desk.store ws.field.item_id ws.field.qty ap.desk.price'}),
  ...at('task', 'app-buying.js', 'app-opening-sheet', 'B12', {
    opening_sheet: 'ap.read.opening_sheet ap.open.lead ap.desk.store ws.field.item_id ws.field.qty ap.open.how ap.open.one ap.open.all ap.desk.total ap.open.save'}),
  ...at('task', 'app-buying.js', 'app-stock-work', 'S10', {
    stock_places: 'ap.read.stock_places ap.desk.store ap.desk.sheet',
    b04_issue_stock: 'ap.read.b04_issue_stock ap.desk.saveUse ap.desk.sheetNo ap.desk.usedAt ap.desk.store ap.site ws.field.item_id ws.field.qty'}),
  ...at('task', 'app-buying.js', 'app-stock-work', 'S10', {
    open_stock_sheet: 'ap.read.open_stock_sheet ap.desk.sheetNo ap.desk.saveSheet',
    register_stock_sheet: 'ap.read.register_stock_sheet ap.desk.sheetNo ap.desk.saveSheet'}),
  ...at('task', 'app-buying.js', 'app-stock-work', 'B27 S10', {
    request_waste_approval: 'ap.read.request_waste_approval ap.desk.ask ws.field.item_id ws.field.qty ap.desk.store ap.desk.conditionTitle ws.field.reason ap.desk.sheetNo ap.desk.worth ws.field.valid_until ap.make.lot',
    b04_record_disposition: 'ap.read.b04_record_disposition ap.desk.saveWaste ws.field.item_id ws.field.qty ap.desk.store ap.desk.conditionTitle ws.field.reason ap.desk.sheetNo ap.make.lot'}),
  ...at('task', 'app-buying.js', 'app-stock-work', 'S11 B24', {
    b04_record_count: 'ap.read.b04_record_count ap.desk.saveCount ap.desk.store ap.desk.countedAt ap.desk.counted ap.desk.sheetNo',
    stock_counts: 'ap.read.stock_counts ap.desk.counted ap.desk.noCount',
    request_count_approval: 'ap.read.request_count_approval ap.desk.ask ap.desk.counted ap.desk.pickLine ws.field.reason ap.desk.worth ws.field.valid_until',
    b04_approve_count_adjustment: 'ap.read.b04_approve_count_adjustment ap.desk.saveAdjust ap.desk.counted ap.desk.pickLine ws.field.reason'}),
  ...at('task', 'app-buying.js', 'app-chart-page', 'O23', {
    charts: 'ap.read.charts ap.chart.lead ap.chart.first ap.chart.today ap.chart.next',
    request_chart_definition: 'ap.read.request_chart_definition ap.desk.ask ap.chart.add ap.chart.kind ap.chart.number ws.field.valid_until ap.chart.purpose ap.chart.list ap.chart.version ap.chart.paper',
    register_chart_definition: 'ap.read.register_chart_definition ap.chart.startNow ap.chart.asked ap.chart.saved ws.field.effective_from'}),
  ...at('task', 'app-buying.js', 'app-lot-dates', 'B29 S10', {
    lots: 'ap.read.lots ap.lot.lead ap.lot.none ap.lot.where ap.make.expiry',
    request_lot_expiry: 'ap.read.request_lot_expiry ap.desk.ask ap.lot.fix ap.lot.dateRight ap.lot.hasNone ws.field.reason ap.desk.sheetNo ws.field.valid_until ap.make.lot ap.make.expiry',
    correct_lot_expiry: 'ap.read.correct_lot_expiry ap.lot.now ap.lot.dateNow ap.lot.dateRight ws.field.reason ap.make.lot ap.make.expiry ap.desk.sheetNo'}),
  ...at('task', 'app-buying.js', 'app-recipe-page', 'PB1', {
    recipes: 'ap.read.recipes ap.recipe.lead ap.recipe.lines ap.recipe.yield ap.recipe.version',
    request_recipe: 'ap.read.request_recipe ap.recipe.new ap.desk.ask ap.recipe.good ap.recipe.yield ap.recipe.version ap.recipe.lines ws.field.effective_from ws.field.reason ws.field.valid_until',
    publish_recipe: 'ap.read.publish_recipe ap.recipe.publish ap.recipe.good ap.recipe.yield ap.recipe.version ap.recipe.lines ws.field.effective_from'}),
  ...at('task', 'app-buying.js', 'app-business-rules', 'B58', {
    business_options: 'ap.read.business_options ap.opt.lead ap.opt.today ap.opt.fromBusiness ap.opt.fromCompany ap.opt.fromStart',
    set_business_option: 'ap.read.set_business_option ap.opt.rule ap.opt.today ap.desk.changeNow ap.desk.change ap.desk.save ap.desk.roleFor ap.opt.asked ap.opt.limit ws.field.reason ws.field.effective_from',
    request_business_option: 'ap.read.request_business_option ap.opt.rule ap.opt.today ap.desk.ask ap.no.optionLoose ap.desk.roleFor ap.opt.asked ap.opt.limit ws.field.reason ws.field.effective_from ws.field.valid_until'}),
  ...at('task', 'app-buying.js', 'app-hand-pay', 'B41 S13', {
    supplier_cash: 'ap.read.supplier_cash ap.hand.lead ap.hand.owed ap.desk.owed ap.hand.past',
    open_supplier_voucher: 'ap.read.open_supplier_voucher ap.read.register_supplier_voucher ap.site ap.cost.whose ap.desk.supplier ap.hand.amount ap.hand.at ap.desk.payThis ap.cost.saveVoucher',
    register_supplier_voucher: 'ap.read.register_supplier_voucher ap.site ap.cost.whose ap.desk.supplier ap.hand.amount ap.hand.at ap.desk.payThis ap.cost.saveVoucher',
    request_supplier_cash_approval: 'ap.read.request_supplier_cash_approval ap.read.register_supplier_voucher ap.site ap.cost.whose ap.desk.supplier ap.hand.amount ap.hand.at ap.desk.payThis ws.field.valid_until ap.desk.ask',
    pay_supplier_in_cash: 'ap.read.pay_supplier_in_cash ap.read.register_supplier_voucher ap.site ap.cost.whose ap.desk.supplier ap.hand.amount ap.hand.at ap.desk.payThis ap.desk.payNow'}),
  ...at('task', 'app-buying.js', 'app-running-cost', 'B41 S13', {
    operating_expenses: 'ap.read.operating_expenses ap.cost.lead ap.cost.recorded ap.cost.none',
    open_expense_voucher: 'ap.read.open_expense_voucher ap.read.register_expense_voucher ap.cost.new ap.site ap.cost.what ap.cost.account ap.cost.amount ap.cost.at ap.cost.from ap.cost.party ap.cost.whose ap.desk.bankFrom ap.desk.bankRef ap.desk.bankPaper ap.desk.due',
    register_expense_voucher: 'ap.read.register_expense_voucher ap.cost.saveVoucher ap.site ap.cost.what ap.cost.account ap.cost.amount ap.cost.at ap.cost.from ap.cost.party ap.cost.whose ap.desk.bankFrom ap.desk.bankRef ap.desk.bankPaper ap.desk.due',
    request_operating_expense_approval: 'ap.read.request_operating_expense_approval ap.read.register_expense_voucher ap.desk.ask ap.site ws.field.valid_until ap.cost.what ap.cost.account ap.cost.amount ap.cost.at ap.cost.from ap.cost.party ap.cost.whose ap.desk.bankFrom ap.desk.bankRef ap.desk.bankPaper ap.desk.due',
    b04_record_operating_expense: 'ap.read.b04_record_operating_expense ap.cost.save ap.read.register_expense_voucher ap.site ap.cost.what ap.cost.account ap.cost.amount ap.cost.at ap.cost.from ap.cost.party ap.cost.whose ap.desk.bankFrom ap.desk.bankRef ap.desk.bankPaper ap.desk.due',
    request_expense_reversal_approval: 'ap.read.request_expense_reversal_approval ap.desk.undo ap.desk.undoWhy ap.desk.ask ap.cost.what ap.cost.backTo ap.cost.returnPaper ws.field.reason ws.field.valid_until',
    b04_reverse_operating_expense: 'ap.read.b04_reverse_operating_expense ap.desk.undoNow ap.desk.undone ap.cost.what ap.cost.backTo ap.cost.returnPaper ws.field.reason'}),
  ...at('task', 'app-buying.js', 'app-account-names-page', 'O23', {
    account_names: 'ap.read.account_names ap.name.lead ap.name.none ap.name.usedFor ap.name.unused',
    set_account_name: 'ap.read.set_account_name ap.name.give ap.name.BN ap.name.EN ap.name.ENG_BNG ap.desk.account ap.desk.save ap.name.saved'}),
  ...at('task', 'app-buying.js', 'app-goods-use', 'B06 B07', {
    item_settings: 'ap.read.item_settings ap.goods.lead ap.goods.unsaid ap.goods.next',
    set_item_settings: 'ap.read.set_item_settings ap.goods.what ap.goods.does ap.goods.buy ap.goods.sell ap.goods.make ap.goods.used ap.goods.pack ap.goods.rent ap.goods.maintain ap.goods.kept ap.goods.cost ap.goods.unit ap.goods.buyUnit ap.goods.sellUnit ws.field.effective_from ap.desk.save ap.goods.again ap.goods.set ap.opt.today',
    set_item_aside: 'ap.read.set_item_aside ap.goods.stop ap.goods.stopWhy ap.goods.stopNow ws.field.effective_from ap.goods.set ap.opt.today'}),
  ...at('task', 'app-buying.js', 'app-new-unit', 'B08', {
    publish_unit: 'ws.op.publish_unit ap.newUnit.lead ap.newUnit.which ap.newUnit.kind ap.newUnit.parts ap.newUnit.forGood ap.newUnit.add ap.newUnit.saved ap.newUnit.none'}),
  ...at('task', 'app-buying.js', 'app-transfer', 'B23 S08', {
    stock_transfers: 'ap.read.stock_transfers ap.move.lead ap.move.none ap.move.onWay',
    b04_dispatch_stock: 'ap.read.b04_dispatch_stock ap.move.from ap.move.to ap.move.sentAt ap.desk.sheetNo ws.field.item_id ws.field.qty ap.move.saveSend'}),
  ...at('task', 'app-buying.js', 'app-transfer', 'B23 S07', {
    b04_confirm_receipt: 'ap.read.b04_confirm_receipt ap.move.paper ap.desk.arrived ap.desk.sheetNo ws.field.item_id ap.desk.gotNow ap.move.saveTake'}),
  ...at('task', 'app-buying.js', 'app-transfer', 'B23', {
    request_transfer_settlement_approval: 'ap.read.request_transfer_settlement_approval ap.move.paper ap.move.became ap.move.when ap.desk.sheetNo ws.field.item_id ws.field.qty ws.field.reason ws.field.valid_until ap.desk.ask',
    b04_settle_transfer: 'ap.read.b04_settle_transfer ap.move.paper ap.move.became ap.move.when ap.desk.sheetNo ws.field.item_id ws.field.qty ws.field.reason ap.move.saveSettle'}),
  ...at('task', 'app-buying.js', 'app-making', 'PB2', {
    work_orders: 'ap.read.work_orders ap.make.lead ap.make.none ap.make.materials ap.make.cameOut',
    release_work_order: 'ap.read.release_work_order ap.make.good ap.make.plan ap.make.begin ap.make.open ap.make.opened ap.site',
    consume_inputs: 'ap.read.consume_inputs ap.make.no ap.make.take ap.make.fromPlace ap.make.takeNow ap.make.tookAt ap.desk.sheetNo ap.make.saveTake',
    return_inputs: 'ap.read.return_inputs ap.make.no ap.make.giveBack ap.make.which ap.make.backNow ap.make.backAt ap.desk.sheetNo ap.make.saveBack',
    request_yield_approval: 'ap.read.request_yield_approval ap.make.no ap.make.needsTitle ap.make.goodQty ap.make.badQty ap.make.toPlace ap.make.madeAt ap.desk.sheetNo ws.field.valid_until ap.desk.ask',
    record_yield: 'ap.read.record_yield ap.make.no ap.make.finish ap.make.goodQty ap.make.badQty ap.make.toPlace ap.make.lot ap.make.expiry ap.make.madeAt ap.desk.sheetNo ap.make.saveMade',
    request_work_order_cancellation: 'ap.read.request_work_order_cancellation ap.make.no ap.make.cancelLead ws.field.reason ws.field.valid_until ap.desk.ask',
    cancel_work_order: 'ap.read.cancel_work_order ap.make.no ap.make.cancel ws.field.reason ap.make.cancelSaved',
    request_yield_reversal_approval: 'ap.read.request_yield_reversal_approval ap.make.cameOut ap.make.undoLead ap.desk.sheetNo ws.field.reason ws.field.valid_until ap.desk.ask',
    reverse_yield: 'ap.read.reverse_yield ap.make.cameOut ap.make.undo ap.desk.sheetNo ws.field.reason ap.make.undoSaved'}),
  ...at('task', 'app-buying.js', 'app-change-goods', 'PB3', {
    transformations: 'ap.read.transformations ap.change.lead ap.change.none ap.change.past ap.change.in ap.change.out',
    request_transform_approval: 'ap.read.request_transform_approval ap.change.writeLead ap.change.in ap.change.out ap.change.lost ap.make.lot ap.make.expiry ap.make.toPlace ap.change.when ap.desk.sheetNo ap.method.change ws.field.item_id ws.field.qty ws.field.valid_until ap.desk.ask',
    transform_lot: 'ap.read.transform_lot ap.change.new ap.change.in ap.change.out ap.change.lost ap.make.lot ap.make.expiry ap.make.toPlace ap.change.when ap.desk.sheetNo ap.method.change ws.field.item_id ws.field.qty ap.change.save'}),
  ...at('task', 'app-buying.js', 'app-cost-put-right', 'B41 S13', {
    open_bank_return_advice: 'ap.read.open_bank_return_advice ap.cost.keepReturn ap.cost.returnTo ap.desk.bankRef ap.cost.cameBack ap.cost.cameAt',
    register_bank_return_advice: 'ap.read.register_bank_return_advice ap.cost.keepReturn ap.cost.returnTo ap.desk.bankRef ap.cost.cameBack ap.cost.cameAt',
    request_expense_move_approval: 'ap.read.request_expense_move_approval ap.cost.moveIt ap.cost.moveWhy ap.desk.ask ap.cost.what ap.cost.moveTo ws.field.reason ws.field.valid_until',
    b04_reclassify_operating_expense: 'ap.read.b04_reclassify_operating_expense ap.cost.moveNow ap.cost.moved ap.cost.what ap.cost.moveTo ws.field.reason'}),
  ...at('task', 'app-actions.js', 'app-verified-profile', 'O04 B02', {
    activation_status: 'ap.read.activation_status',
    activate_profile_verified: 'ap.read.activate_profile_verified ap.profilePlan ap.actProof ws.field.effective_from',
  }),
  ...at('task', 'app-actions.js', 'app-pack-screen', 'O04 B02', {
    pack_assignments: 'ap.read.pack_assignments ap.pack.note',
    retire_pack: 'ap.design.RetirePack ws.op.retire_pack ap.field.assignment_id ap.field.effective_from ap.field.disposition_plan_id ws.hold.ASSIGNMENT_ISSUANCE_BLOCKED',
    transition_capability_assignment: 'ap.design.TransitionCapabilityAssignment ws.op.transition_capability_assignment ap.field.assignment_id ws.field.transition ws.field.effective_at ws.hold.EFFECT_BASIS_NOT_NATIVE',
  }),
  ...at('task', 'app-actions.js', 'app-business-reactivation', 'O04 B02', {
    business_reactivation: 'ap.read.business_reactivation',
    set_business_reactivation: 'ap.read.set_business_reactivation ws.field.business_id ap.ra.mode ws.field.reason',
  }),
  ...at('task', 'app-actions.js', 'app-approval-subjects', 'O14', {
    approval_subjects: 'ap.read.approval_subjects',
    register_approval_subject: 'ap.read.register_approval_subject ws.field.action_key',
  }),
  ...at('task', 'app-actions.js', 'app-evidence-screen', 'O25', {
    evidence_intents: 'ap.read.evidence_intents',
    evidence_places: 'ap.read.evidence_places ap.evScope',
    open_evidence_intent: 'ap.read.open_evidence_intent ap.evType ap.evName ap.evBlueprint ws.field.version ap.evUntil ap.evSource',
    rule_evidence: 'ap.read.rule_evidence',
    register_rule_definition_evidence: 'ap.read.register_rule_definition_evidence ap.evPickIntent ap.evDescription ap.evSource',
    opening_evidence: 'ap.read.opening_evidence',
    register_opening_source_evidence: 'ap.read.register_opening_source_evidence ap.evPickIntent ap.evDescription ap.evSource',
  }),
  ...at('task', 'app-actions.js', 'app-evidence-screen', 'O25 B12', {
    opening_staging: 'ap.read.opening_staging',
    stage_opening_r1: 'ap.read.stage_opening_r1 ap.stageFile ap.stageAsOf ap.stagePolicy ap.stageMap ap.evSource',
  }),
  ...at('task', 'app-scenarios.js', 'app-scenarios-screen', 'O27', {
    scenario_runs: 'ap.read.scenario_runs',
    run_scenario: 'ap.design.RunScenario ap.sc.model ap.sc.dimension ap.sc.base ap.sc.trial ap.sc.mandatory ap.sc.evidence',
    impact_previews: 'ap.read.impact_previews',
    create_impact_preview: 'ap.design.CreateImpactPreview ap.sc.comparison ap.sc.policy ap.sc.dimension ap.sc.trial ws.field.effective_from',
  }),
  ...at('task', 'app-scenarios.js', 'app-scenarios-screen', 'O16 O27', {
    tracking_versions: 'ap.read.tracking_versions',
    enable_tracking_synthetic: 'ap.read.enable_tracking_synthetic ap.sc.target',
  }),
  ...at('choices', 'app-scenarios.js', 'app-scenarios-screen', 'O16 O27', {preview_targets: 'ap.sc.target'}),
  ...at('task', 'app-projections.js', 'app-projection-screen', 'O20', {
    read_scoped_projection: 'ap.read.read_scoped_projection',
    refresh_projection: 'ap.design.RefreshProjection ap.projReport',
    publish_metric_definition: 'ap.design.PublishMetricDefinition ap.formulaSelect',
    publish_report: 'ap.design.PublishReport ap.projReport ap.metricSelect',
  }),
  ...at('choices', 'app-projections.js', 'app-projection-screen', 'O20', {
    projection_choices: 'ap.projReport', report_definitions: 'ap.projReport', metric_definitions: 'ap.formulaSelect ap.metricSelect',
  }),
  ...at('task', 'app-main.js', 'app-master-publication-signed', 'O16 B06 B10 B11', {master_attributes: 'ap.masterPage'}),
  ...at('choices', 'app-main.js', 'app-master-publication-signed', 'O16 B06 B10 B11', {
    request_attribute_publication: 'ap.masterRequest ws.field.effective_from ws.field.reason ws.field.valid_until',
  }),
]);

// The label of a command's field, where it is not the field's own word ws.field.<name>. The coverage check asks for a label of every field
// except the business and the legal entity, which come from the place the person has chosen.
export const APP_FIELD_WORDS = Object.freeze({
  // The app fills in what the person never types: a digest and a file number come from the chosen document, a revision from the list.
  open_evidence_intent: Object.freeze({intent_kind: 'ap.evType', intent_key: 'ap.evName', target_key: 'ap.evBlueprint', version_key: 'ws.field.version',
    target_digest: 'ap.evSource', expires_at: 'ap.evUntil'}),
  ...Object.fromEntries(['register_opening_source_evidence', 'register_rule_definition_evidence'].map(op => [op, Object.freeze({
    intent_id: 'ap.evPickIntent', quarantine_id: 'ap.evSource', expected_content_hash: 'ap.evSource', captured_at: 'ap.evSource',
    source_description: 'ap.evDescription', content_base64: 'ap.evSource'})])),
  stage_opening_r1: Object.freeze({artifact_id: 'ap.stageFile', source_hash: 'ap.evSource', as_of: 'ap.stageAsOf', template_version_id: 'ap.evSource',
    source_timezone: 'ap.stageAsOf', blank_policy: 'ap.stagePolicy', mappings: 'ap.stageMap'}),
  request_opening_approval: Object.freeze({batch_id: 'ap.desk.batch'}),
  record_release_evidence: Object.freeze({release_id: 'ap.method.release', environment: 'ap.method.release', artifact_id: 'ap.method.paper', artifact_hash: 'ap.method.paper',
    test_key: 'ap.method.proof', result: 'ap.method.seen'}),
  review_capability_registration: Object.freeze({registration_digest: 'ap.method.proof', decision: 'ap.method.yes ap.method.no', valid_until: 'ap.method.check'}),
  register_capability: Object.freeze({action_key: 'ap.method.rule', handler_key: 'ap.method.rule', schema_version: 'ap.method.rule', proof_id: 'ap.method.proof',
    review_id: 'ap.method.check'}),
  request_method_definition: Object.freeze({action_key: 'ap.method.rule', version_key: 'ap.method.rule', schema_version: 'ap.method.rule', artifact_id: 'ap.method.paper',
    artifact_hash: 'ap.method.paper', intent_id: 'ap.method.paper'}),
  register_method_definition: Object.freeze({approval_id: 'ap.method.answer', effective_from: 'ap.method.start', effective_to: 'ap.method.start'}),
  ...Object.fromEntries(['set_business_option', 'request_business_option'].map(op => [op, Object.freeze({option_key: 'ap.opt.rule', mode: 'ap.opt.asked', value: 'ap.opt.limit', reason: 'ws.field.reason', expected_revision: 'ap.opt.today', review_id: 'ap.desk.changeNow'})])),
  ...Object.fromEntries(['request_recipe', 'publish_recipe'].map(op => [op, Object.freeze({output_item_id: 'ap.recipe.good', planned_yield: 'ap.recipe.yield', revision: 'ap.recipe.version', input_lines: 'ap.recipe.lines', review_id: 'ap.recipe.publish'})])),
  withdraw_purchase_slip: Object.freeze({slip_id: 'ap.desk.slipNo'}),
  set_account_role: Object.freeze({role_key: 'ap.desk.roleFor', account_id: 'ap.desk.account', expected_revision: 'ap.desk.account', review_id: 'ap.desk.changeNow'}),
  set_account_name: Object.freeze({account_id: 'ap.desk.account', names: 'ap.name.BN ap.name.EN ap.name.ENG_BNG', expected_revision: 'ap.name.give'}),
  publish_unit: Object.freeze({unit_code: 'ap.newUnit.which', dimension: 'ap.newUnit.kind', precision: 'ap.newUnit.parts'}),
  set_item_settings: Object.freeze({business_id: 'ap.read.item_settings', item_id: 'ap.goods.set', expected_revision: 'ap.opt.today', roles: 'ap.goods.does', can_buy: 'ap.goods.buy', can_sell: 'ap.goods.sell', can_stock: 'ap.goods.what',
    can_manufacture: 'ap.goods.make', can_rent: 'ap.goods.rent', can_maintain: 'ap.goods.maintain', accounting_class: 'ap.goods.what', tracking_mode: 'ap.goods.kept', expiry_required: 'ap.goods.kept', stock_cost_per_site: 'ap.goods.cost',
    stock_uom_id: 'ap.goods.unit', purchase_uom_id: 'ap.goods.buyUnit', sales_uom_id: 'ap.goods.sellUnit'}),
  set_item_aside: Object.freeze({business_id: 'ap.read.item_settings', item_id: 'ap.goods.stop', expected_revision: 'ap.opt.today'}),
  b04_dispatch_stock: Object.freeze({from_location_id: 'ap.move.from', to_location_id: 'ap.move.to', lines: 'ws.field.item_id ws.field.qty', dispatched_at: 'ap.move.sentAt', sheet_id: 'ap.desk.sheetNo'}),
  b04_confirm_receipt: Object.freeze({transfer_id: 'ap.move.paper', lines: 'ws.field.item_id ap.desk.gotNow', received_at: 'ap.desk.arrived', sheet_id: 'ap.desk.sheetNo'}),
  ...Object.fromEntries(['request_transfer_settlement_approval', 'b04_settle_transfer'].map(op => [op, Object.freeze({transfer_id: 'ap.move.paper', settlement_kind: 'ap.move.became',
    lines: 'ws.field.item_id ws.field.qty', actual_at: 'ap.move.when', sheet_id: 'ap.desk.sheetNo'})])),
  release_work_order: Object.freeze({site_id: 'ap.site', bom_version_id: 'ap.make.good', output_item_id: 'ap.make.good', planned_qty: 'ap.make.plan', planned_start: 'ap.make.begin'}),
  consume_inputs: Object.freeze({work_order_id: 'ap.make.no', lines: 'ap.make.fromPlace ap.make.takeNow', actual_at: 'ap.make.tookAt', sheet_id: 'ap.desk.sheetNo'}),
  return_inputs: Object.freeze({work_order_id: 'ap.make.no', issue_ref: 'ap.make.which', lines: 'ap.make.backNow', actual_at: 'ap.make.backAt', sheet_id: 'ap.desk.sheetNo'}),
  ...Object.fromEntries(['request_yield_approval', 'record_yield'].map(op => [op, Object.freeze({work_order_id: 'ap.make.no', output_lines: 'ap.make.goodQty ap.make.toPlace', waste_lines: 'ap.make.badQty',
    actual_at: 'ap.make.madeAt', sheet_id: 'ap.desk.sheetNo'})])),
  ...Object.fromEntries(['request_transform_approval', 'transform_lot'].map(op => [op, Object.freeze({method_version_id: 'ap.method.change', input_lines: 'ap.change.in ws.field.item_id ws.field.qty',
    output_lines: 'ap.change.out ws.field.item_id ws.field.qty ap.make.toPlace ap.make.lot ap.make.expiry', loss_lines: 'ap.change.lost ws.field.qty', actual_at: 'ap.change.when', sheet_id: 'ap.desk.sheetNo'})])),
  ...Object.fromEntries(['request_work_order_cancellation', 'cancel_work_order'].map(op => [op, Object.freeze({work_order_id: 'ap.make.no', review_id: 'ap.make.cancel'})])),
  ...Object.fromEntries(['request_yield_reversal_approval', 'reverse_yield'].map(op => [op, Object.freeze({yield_id: 'ap.make.cameOut', sheet_id: 'ap.desk.sheetNo'})])),
  request_account_role_change: Object.freeze({role_key: 'ap.desk.roleFor', account_id: 'ap.desk.account', expected_revision: 'ap.desk.account',
    valid_until: 'ws.field.effective_from'}),
  request_purchase_approval: Object.freeze({supplier_id: 'ap.desk.supplier', currency: 'ap.desk.limit', approved_limit: 'ap.desk.limit', lines: 'ws.field.item_id ws.field.qty ap.desk.price'}),
  open_delivery_note: Object.freeze({po_id: 'ap.desk.ordered', note_no: 'ap.desk.noteNo', expires_at: 'ap.desk.noteNo'}),
  register_delivery_note: Object.freeze({intent_id: 'ap.desk.noteNo', po_id: 'ap.desk.ordered', note_no: 'ap.desk.noteNo', captured_at: 'ap.desk.noteNo'}),
  request_receipt_approval: Object.freeze({po_id: 'ap.desk.ordered', note_id: 'ap.desk.note', actual_at: 'ap.desk.when',
    receipt_lines: 'ws.field.item_id ws.field.qty'}),
  request_stock_reversal: Object.freeze({movement_id: 'ap.report.stock_movements', evidence_id: 'ap.report.stock_movements', counted_at: 'ap.desk.countedAt'}),
  commit_order: Object.freeze({customer_id: 'ap.sale.customer', price_version_id: 'ap.itemFlow.goods', cash_shift_id: 'ap.sale.drawer', currency: 'ap.desk.total', channel: 'ap.read.sales_counter',
    delivery_method: 'ap.read.sales_counter', order_lines: 'ap.itemFlow.goods ws.field.qty ap.sale.lower'}),
  ...Object.fromEntries(['request_sale_return_approval', 'cancel_order'].map(op => [op, Object.freeze({order_id: 'ap.read.sale', reason: 'ws.field.reason',
    evidence_id: 'ap.sale.takeBack', review_id: 'ap.desk.checkApproval', valid_until: 'ap.desk.ask'})])),
  ...Object.fromEntries(['request_part_return_approval', 'accept_return'].map(op => [op, Object.freeze({order_id: 'ap.read.sale', reason: 'ws.field.reason', return_lines: 'ap.sale.comesBack ap.sale.partHint',
    evidence_ids: 'ap.sale.partBack', review_id: 'ap.desk.checkApproval', valid_until: 'ap.desk.ask'})])),
  ...Object.fromEntries(['open_return_slip', 'register_return_slip'].map(op => [op, Object.freeze({order_id: 'ap.read.sale', reason: 'ws.field.reason', return_lines: 'ap.sale.comesBack ap.sale.partHint',
    paper_no: 'ap.sale.paperNo', expires_at: 'ap.sale.paperNo', intent_id: 'ap.sale.paperNo', captured_at: 'ap.sale.paperNo'})])),
  use_customer_advance: Object.freeze({open_item_id: 'ap.sale.voucher', tender_id: 'ap.sale.advance', amount: 'ap.sale.useAdvance', currency: 'ap.sale.useAdvance'}),
  request_advance_refund_approval: Object.freeze({refund_id: 'ap.sale.advance', original_tender_id: 'ap.sale.advance', amount: 'ap.sale.giveBack', currency: 'ap.sale.giveBack',
    verified_evidence_id: 'ap.sale.advanceBackWhy', valid_until: 'ap.desk.ask'}),
  b04_record_verified_refund: Object.freeze({refund_id: 'ap.sale.giveBack', original_tender_id: 'ap.sale.giveBack', cash_shift_id: 'ap.sale.drawer', amount: 'ap.sale.giveBack', currency: 'ap.sale.giveBack',
    actual_at: 'ap.sale.giveNow', verified_evidence_id: 'ap.sale.giveBack'}),
  prepare_price_list: Object.freeze({scope_id: 'ap.read.sales_setup', expected_revision: 'ap.sale.lists', lines: 'ap.sale.listLead', note: 'ap.sale.note', replaces_waiting: 'ap.sale.replaceNote'}),
  approve_price: Object.freeze({scope_id: 'ap.read.sales_setup', price_rule_id: 'ap.sale.lists', proof_id: 'ap.sale.lists', effective_from: 'ap.sale.startAt'}),
  set_sales_settings: Object.freeze({business_id: 'ap.read.sales_setup', expected_revision: 'ap.read.sales_setup', walk_in_customer_id: 'ap.sale.walkIn', max_discount_percent: 'ap.sale.maxDiscount',
    customer_credit_allowed: 'ap.sale.opt.customer_credit_allowed', walk_in_unpaid_stops_next_sale: 'ap.sale.opt.walk_in_unpaid_stops_next_sale',
    cash_only_into_own_drawer: 'ap.sale.opt.cash_only_into_own_drawer', price_needs_second_person: 'ap.sale.opt.price_needs_second_person', sale_below_cost_stops: 'ap.sale.opt.sale_below_cost_stops',
    return_paper_required: 'ap.sale.opt.return_paper_required', customer_advance_allowed: 'ap.sale.opt.customer_advance_allowed', return_days_limit: 'ap.sale.returnDays', sell_from: 'ap.sale.sellFrom'}),
  ...Object.fromEntries(['open_cash_sheet', 'register_cash_sheet'].map(op => [op, Object.freeze({
    site_id: 'ap.site', custodian_id: 'ap.sale.myDrawer', action: 'ap.sale.do.OPEN ap.sale.do.CLOSE ap.sale.do.RELEASE', actual_at: 'ap.sale.count.CLOSE', counted_amount: 'ap.sale.count.CLOSE',
    currency: 'ap.sale.count.CLOSE', cash_shift_id: 'ap.sale.myDrawer', expires_at: 'ap.sale.count.CLOSE', intent_id: 'ap.sale.count.CLOSE', captured_at: 'ap.sale.count.CLOSE'})])),
  ...Object.fromEntries(['open_handover_sheet', 'register_handover_sheet', 'b04_record_cash_handover'].map(op => [op, Object.freeze({
    from_custodian_id: 'ap.sale.handWho', to_custodian_id: 'ap.sale.handWho', amount: 'ap.sale.handAmount', currency: 'ap.sale.handAmount', actual_at: 'ap.sale.do.HAND',
    expires_at: 'ap.sale.do.HAND', intent_id: 'ap.sale.do.HAND', captured_at: 'ap.sale.do.HAND', sheet_id: 'ap.sale.do.HAND'})])),
  ...Object.fromEntries(['request_cash_difference_approval', 'b04_post_cash_difference'].map(op => [op, Object.freeze({
    site_id: 'ap.site', custodian_id: 'ap.sale.myDrawer ap.sale.otherDrawer', cash_shift_id: 'ap.sale.openedAt', currency: 'ap.sale.difference', actual_at: 'ap.sale.off.at', valid_until: 'ap.desk.ask', sheet_id: 'ap.sale.off.title'})])),
  b04_resolve_invoice_match: Object.freeze({match_id: 'ap.read.supplier_invoices', decision: 'ap.desk.billOther ap.desk.billDrop', other_bill_ids: 'ap.desk.billAlike'}),
  ...Object.fromEntries(['request_bank_account', 'register_bank_account'].map(op => [op, Object.freeze({account_alias: 'ap.desk.bankName', currency: 'ap.desk.paidAmount',
    masked_reference: 'ap.desk.bankLast', ledger_account_id: 'ap.desk.account', review_id: 'ap.desk.bankAdd'})])),
  // The five facts of the bank's document, the same in every step of a payment.
  ...Object.fromEntries(['open_bank_advice', 'register_bank_advice', 'request_supplier_payment_approval'].map(op => [op, Object.freeze({
    bank_account_id: 'ap.desk.bankFrom', external_ref: 'ap.desk.bankRef', amount: 'ap.desk.paidAmount', currency: 'ap.desk.paidAmount', actual_at: 'ap.desk.paidAt',
    expires_at: 'ap.desk.bankPaper', intent_id: 'ap.desk.bankPaper', captured_at: 'ap.desk.bankPaper', evidence_id: 'ap.desk.bankPaper',
    party_id: 'ap.desk.supplier', allocations: 'ap.desk.payBills', site_id: 'ap.desk.aheadFor'})])),
  ...Object.fromEntries(['open_expense_voucher', 'register_expense_voucher', 'request_operating_expense_approval', 'b04_record_operating_expense'].map(op => [op, Object.freeze({
    site_id: 'ap.site', expense_account_id: 'ap.cost.account', amount: 'ap.cost.amount', currency: 'ap.cost.amount', actual_at: 'ap.cost.at', paid_from: 'ap.cost.from', description: 'ap.cost.what',
    party_id: 'ap.cost.party', custodian_id: 'ap.cost.whose', bank_account_id: 'ap.desk.bankFrom', external_ref: 'ap.desk.bankRef', bank_evidence_id: 'ap.desk.bankPaper', due_date: 'ap.desk.due',
    intent_id: 'ap.read.register_expense_voucher', expires_at: 'ap.read.register_expense_voucher', captured_at: 'ap.read.register_expense_voucher', voucher_id: 'ap.read.register_expense_voucher'})])),
  ...Object.fromEntries(['request_expense_reversal_approval', 'b04_reverse_operating_expense'].map(op => [op, Object.freeze({expense_id: 'ap.cost.what', reason: 'ws.field.reason', custodian_id: 'ap.cost.backTo', bank_evidence_id: 'ap.cost.returnPaper'})])),
  ...Object.fromEntries(['open_supplier_voucher', 'register_supplier_voucher', 'request_supplier_cash_approval', 'pay_supplier_in_cash'].map(op => [op, Object.freeze({
    site_id: 'ap.site', custodian_id: 'ap.cost.whose', party_id: 'ap.desk.supplier', amount: 'ap.hand.amount', currency: 'ap.hand.amount', actual_at: 'ap.hand.at', allocations: 'ap.desk.payThis',
    intent_id: 'ap.read.register_supplier_voucher', expires_at: 'ap.read.register_supplier_voucher', captured_at: 'ap.read.register_supplier_voucher', voucher_id: 'ap.read.register_supplier_voucher'})])),
  ...Object.fromEntries(['open_bank_return_advice', 'register_bank_return_advice'].map(op => [op, Object.freeze({bank_account_id: 'ap.cost.returnTo', external_ref: 'ap.desk.bankRef', amount: 'ap.cost.cameBack', currency: 'ap.cost.cameBack',
    actual_at: 'ap.cost.cameAt', expires_at: 'ap.cost.keepReturn', intent_id: 'ap.cost.keepReturn', captured_at: 'ap.cost.keepReturn'})])),
  ...Object.fromEntries(['request_expense_move_approval', 'b04_reclassify_operating_expense'].map(op => [op, Object.freeze({expense_id: 'ap.cost.what', expense_account_id: 'ap.cost.moveTo', reason: 'ws.field.reason'})])),
  ...Object.fromEntries(['request_payment_back_approval', 'reverse_supplier_payment'].map(op => [op, Object.freeze({tender_id: 'ap.payback.payment', case: 'ap.payback.case', bank_evidence_id: 'ap.cost.returnPaper',
    custodian_id: 'ap.cost.backTo', evidence_id: 'ap.desk.papers', reason: 'ws.field.reason'})])),
  ...Object.fromEntries(['request_supplier_return_approval', 'b04_return_supplier_goods'].map(op => [op, Object.freeze({receipt_id: 'ap.sentback.delivery', lines: 'ap.sentback.howMuch ap.desk.conditionTitle ap.make.lot',
    reason: 'ws.field.reason', sheet_id: 'ap.desk.sheetNo'})])),
  ...Object.fromEntries(['request_supplier_credit_back_approval', 'reverse_supplier_credit_note'].map(op => [op, Object.freeze({supplier_credit_note_id: 'ap.read.supplier_credits'})])),
  ...Object.fromEntries(['open_supplier_credit_paper', 'register_supplier_credit_paper'].map(op => [op, Object.freeze({supplier_id: 'ap.desk.supplier', supplier_credit_number: 'ap.credit.number', amount: 'ap.credit.sum', currency: 'ap.credit.sum',
    actual_at: 'ap.credit.date', expires_at: 'ap.credit.number', intent_id: 'ap.credit.number', captured_at: 'ap.credit.number'})])),
  ...Object.fromEntries(['request_supplier_credit_approval', 'recognize_supplier_credit_note'].map(op => [op, Object.freeze({supplier_return_id: 'ap.credit.goodsBack', original_supplier_document_id: 'ap.desk.bill', supplier_credit_number: 'ap.credit.number',
    amount: 'ap.credit.sum', currency: 'ap.credit.sum', credit_lines: 'ap.credit.onPaper', actual_at: 'ap.credit.date', evidence_id: 'ap.credit.paper', other_credit_notes: 'ap.credit.alike'})])),
  request_payment_off_bill_approval: Object.freeze({allocation_id: 'ap.desk.bill', reversal_amount: 'ap.off.amount', currency: 'ap.off.amount', evidence_id: 'ap.desk.papers', reason: 'ws.field.reason'}),
  request_advance_use_approval: Object.freeze({open_item_id: 'ap.desk.bill', tender_id: 'ap.desk.kind.ADVANCE', supplier_credit_id: 'ap.desk.kind.ADVANCE', amount: 'ap.desk.useAmount', currency: 'ap.desk.useAmount'}),
  ...Object.fromEntries(['open_purchase_slip', 'register_purchase_slip'].map(op => [op, Object.freeze({supplier_id: 'ap.desk.supplier', slip_no: 'ap.desk.slipNo', total: 'ap.desk.slipTotal',
    intent_id: 'ap.desk.saveSlip', expires_at: 'ap.desk.saveSlip', captured_at: 'ap.desk.saveSlip'})])),
  ...Object.fromEntries(['request_direct_purchase_approval', 'b04_record_direct_purchase'].map(op => [op, Object.freeze({supplier_id: 'ap.desk.supplier', slip_id: 'ap.desk.slipNo',
    bought_at: 'ap.desk.boughtAt', lines: 'ws.field.item_id ws.field.qty ap.desk.price ap.desk.store'})])),
  ...Object.fromEntries(['open_stock_sheet', 'register_stock_sheet'].map(op => [op, Object.freeze({sheet_kind: 'ap.desk.saveSheet', sheet_no: 'ap.desk.sheetNo',
    intent_id: 'ap.desk.saveSheet', expires_at: 'ap.desk.saveSheet', captured_at: 'ap.desk.saveSheet'})])),
  b04_issue_stock: Object.freeze({location_id: 'ap.desk.store', purpose_ref: 'ap.site', lines: 'ws.field.item_id ws.field.qty', actual_at: 'ap.desk.usedAt', sheet_id: 'ap.desk.sheetNo'}),
  ...Object.fromEntries(['request_waste_approval', 'b04_record_disposition'].map(op => [op, Object.freeze({item_id: 'ws.field.item_id', lot_id: 'ap.make.lot', uom_id: 'ws.field.qty', location_id: 'ap.desk.store',
    disposition_kind: 'ap.desk.conditionTitle', sheet_id: 'ap.desk.sheetNo', approved_limit: 'ap.desk.worth'})])),
  request_chart_definition: Object.freeze({chart_key: 'ap.chart.list', version_key: 'ap.chart.version', artifact_id: 'ap.chart.paper', artifact_hash: 'ap.chart.paper', intent_id: 'ap.chart.paper'}),
  register_chart_definition: Object.freeze({approval_id: 'ap.chart.asked', effective_from: 'ws.field.effective_from'}),
  ...Object.fromEntries(['request_lot_expiry', 'correct_lot_expiry'].map(op => [op, Object.freeze({lot_id: 'ap.make.lot', current_expiry_date: 'ap.make.expiry', expiry_date: 'ap.lot.dateRight', sheet_id: 'ap.desk.sheetNo', review_id: 'ap.lot.now'})])),
  b04_record_count: Object.freeze({location_id: 'ap.desk.store', snapshot_at: 'ap.desk.countedAt', observations: 'ap.desk.counted', sheet_id: 'ap.desk.sheetNo'}),
  ...Object.fromEntries(['request_count_approval', 'b04_approve_count_adjustment'].map(op => [op, Object.freeze({count_id: 'ap.desk.counted', discrepancy_ids: 'ap.desk.pickLine',
    approved_limit: 'ap.desk.worth'})])),
  record_purchase_request_synthetic: Object.freeze({site_id: 'ap.site', lines: 'ws.field.item_id ws.field.qty ws.field.description'}),
});

// The catalog groups the app looks for, in the shape of the server's screen index. An id the old console also has is an addition to that entry.
const group = (g, read, authority, ops) => Object.freeze({group: g, ...(read ? {read} : {}), authority: Object.freeze(authority.split(' ').filter(Boolean)), ops: Object.freeze(ops)});
export const APP_SCREENS = Object.freeze({
  b04_purchase: group('B04', null, 'RecordPurchaseRequestSynthetic ResolveInvoiceMatch RecordDirectPurchase WithdrawPurchaseSlip', {
    record_purchase_request_synthetic: ['manual_purchase_options', 'purchase_requests'], request_purchase_approval: ['purchase_orders'],
    open_delivery_note: ['purchase_orders'], register_delivery_note: ['purchase_orders'], request_receipt_approval: ['purchase_orders'],
    b04_resolve_invoice_match: ['supplier_invoices'],
    open_purchase_slip: ['direct_purchases'], register_purchase_slip: ['direct_purchases'], withdraw_purchase_slip: ['direct_purchases'], request_direct_purchase_approval: ['direct_purchases'],
    b04_record_direct_purchase: [],
  }),
  b04_tenders: group('B04', null, 'RegisterBankAccount RecordOperatingExpense ReverseOperatingExpense ReclassifyOperatingExpense', {request_bank_account: ['bank_accounts'], register_bank_account: ['bank_accounts'], open_bank_advice: ['supplier_payment_desk'],
    register_bank_advice: ['supplier_payment_desk'], request_supplier_payment_approval: ['supplier_payment_desk'], open_expense_voucher: ['operating_expenses'], register_expense_voucher: ['operating_expenses'],
    request_operating_expense_approval: ['operating_expenses'], b04_record_operating_expense: [],
    request_expense_reversal_approval: ['operating_expenses'], b04_reverse_operating_expense: [],
    open_bank_return_advice: ['operating_expenses'], register_bank_return_advice: ['operating_expenses'], request_expense_move_approval: ['operating_expenses'], b04_reclassify_operating_expense: []}),
  supplier_cash: group('B04', 'supplier_cash', 'PaySupplierInCash', {open_supplier_voucher: ['supplier_cash'], register_supplier_voucher: ['supplier_cash'], request_supplier_cash_approval: ['supplier_cash'], pay_supplier_in_cash: ['supplier_cash']}),
  payments_back: group('B04', 'payments_back', 'ReverseSupplierPayment', {request_payment_back_approval: ['payments_back'], reverse_supplier_payment: ['payments_back']}),
  supplier_returns: group('B04', 'supplier_returns', 'ReturnSupplierGoods', {request_supplier_return_approval: ['supplier_returns']}),
  supplier_credits_back: group('B04', 'supplier_credits_back', 'ReverseSupplierCreditNote', {request_supplier_credit_back_approval: ['supplier_credits_back'], reverse_supplier_credit_note: ['supplier_credits_back']}),
  supplier_credits: group('B04', 'supplier_credits', 'RecognizeSupplierCreditNote', {open_supplier_credit_paper: ['supplier_credits'], register_supplier_credit_paper: ['supplier_credits'], request_supplier_credit_approval: ['supplier_credits'],
    recognize_supplier_credit_note: ['supplier_credits']}),
  b04_open_items: group('B04', null, '', {request_advance_use_approval: ['supplier_payment_desk'], request_payment_off_bill_approval: ['paid_bills']}),
  // The old console's entry names the permissions of this group already.
  openings: group('B03', 'openings', '', {request_opening_approval: ['opening_plan']}),
  recipes: group('B04', 'recipes', 'PublishRecipeBOM', {request_recipe: ['recipes'], publish_recipe: ['recipes']}),
  business_options: group('B04', 'business_options', 'SetBusinessOption', {set_business_option: ['business_options'], request_business_option: ['business_options']}),
  account_roles: group('B04', 'account_roles', 'SetAccountRole', {set_account_role: ['account_roles'], request_account_role_change: ['account_roles']}),
  account_names: group('B04', 'account_names', 'SetAccountName', {set_account_name: ['account_names']}),
  item_settings: group('B03', 'item_settings', 'SetBusinessItemProfile', {set_item_settings: ['item_settings'], set_item_aside: ['item_settings']}),
  production: group('B04', 'work_orders', 'ReleaseWorkOrder ConsumeInputs ReturnInputs RecordYield CancelWorkOrder ReverseYield',
    {release_work_order: ['work_orders'], consume_inputs: ['work_orders'], return_inputs: ['work_orders'], request_yield_approval: ['work_orders'], record_yield: ['work_orders'], request_work_order_cancellation: ['work_orders'], cancel_work_order: ['work_orders'], request_yield_reversal_approval: ['work_orders'], reverse_yield: ['work_orders']}),
  transformations: group('B04', 'transformations', 'TransformLot', {request_transform_approval: ['transformations'], transform_lot: ['transformations']}),
  charts: group('B04', 'charts', 'RegisterRuleDefinition RegisterRuleDefinitionEvidence PublishChartOfAccounts', {request_chart_definition: ['charts'], register_chart_definition: ['charts']}),
  lots: group('B04', 'lots', 'CorrectLotExpiry', {request_lot_expiry: ['lots'], correct_lot_expiry: ['lots']}),
  b04_stock: group('B04', null, '', {request_stock_reversal: ['stock_movements'], request_waste_approval: ['stock_places']}),
  b04_transfer: group('B04', null, 'SettleTransfer', {open_stock_sheet: ['stock_places'], register_stock_sheet: ['stock_places'], request_count_approval: ['stock_counts'],
    request_transfer_settlement_approval: ['stock_transfers'], b04_settle_transfer: ['stock_transfers']}),
  sales_setup: group('B04', 'sales_setup', 'SetSalesSettings PreparePriceList ApprovePrice', {set_sales_settings: ['sales_setup'], prepare_price_list: ['sales_setup'], approve_price: ['sales_setup']}),
  sales_counter: group('B04', 'sales_counter', 'CommitOrder', {commit_order: ['sales_counter']}),
  customer_advance: group('B04', 'sales_counter', 'AllocateOpenItem RecordVerifiedRefund', {use_customer_advance: ['sales_counter'], request_advance_refund_approval: ['sales_counter']}),
  sale_return: group('B04', 'sale', 'CancelOrder AcceptReturn RegisterSaleReturnEvidence', {open_return_slip: ['sale'], register_return_slip: ['sale'], request_sale_return_approval: ['sale'], cancel_order: ['sale'], request_part_return_approval: ['sale'], accept_return: ['sale']}),
  cash_drawers: group('B04', 'cash_drawers', 'ManageCashShift RegisterCashCountEvidence RecordCashHandover', {open_cash_sheet: ['cash_drawers'], register_cash_sheet: ['cash_drawers'], b04_manage_cash_shift: ['cash_drawers'],
    request_cash_difference_approval: ['cash_drawers'], b04_post_cash_difference: ['cash_drawers'],
    open_handover_sheet: ['cash_drawers'], register_handover_sheet: ['cash_drawers'], b04_record_cash_handover: ['cash_drawers']}),
  verified_profile: group('B02', 'activation_status', 'ActivateProfile', {activate_profile_verified: []}),
  pack_retirement: group('B02', 'pack_assignments', 'RetirePack', {retire_pack: ['pack_assignments'], transition_capability_assignment: []}),
  reactivation: group('B02', 'business_reactivation', 'ConfigureBusinessReactivation', {set_business_reactivation: []}),
  approval_subjects: group('B02', 'approval_subjects', 'approval_settings.register_action', {register_approval_subject: []}),
  evidence: group('B03', 'evidence_intents', 'OpenEvidenceIntent', {open_evidence_intent: []}),
  evidence_places: group('B03', 'evidence_places', 'OpenEvidenceIntent RegisterOpeningSourceEvidence RegisterRuleDefinitionEvidence', {}),
  rule_evidence: group('B03', 'rule_evidence', 'RegisterRuleDefinitionEvidence', {register_rule_definition_evidence: []}),
  opening_evidence: group('B03', 'opening_evidence', 'RegisterOpeningSourceEvidence', {register_opening_source_evidence: []}),
  method_definitions: group('B03', 'method_definitions', 'RecordEvidence ReviewCapabilityRegistration RegisterCapability RegisterRuleDefinition',
    {record_release_evidence: ['method_definitions'], review_capability_registration: ['method_definitions'], register_capability: ['method_definitions'],
      request_method_definition: ['method_definitions'], register_method_definition: ['method_definitions']}),
  opening_staging: group('B03', 'opening_staging', 'StageOpeningR1', {stage_opening_r1: []}),
  scenarios: group('B03', 'scenario_runs', 'RunScenario', {run_scenario: []}),
  impact: group('B03', 'impact_previews', 'CreateImpactPreview', {create_impact_preview: ['scenario_runs']}),
  tracking_history: group('B03', 'tracking_versions', 'EnableTracking', {enable_tracking_synthetic: ['impact_previews']}),
  preview_targets: group('B03', 'preview_targets', 'CreateImpactPreview', {}),
  projection: group('B03', 'read_scoped_projection', 'ReadScopedProjection RefreshProjection', {refresh_projection: []}),
  projection_choices: group('B03', 'projection_choices', 'ReadScopedProjection', {}),
  metric_publication: group('B03', 'metric_definitions', 'PublishMetricDefinition', {publish_metric_definition: []}),
  report_publication: group('B03', 'report_definitions', 'PublishReport', {publish_report: []}),
  publications: group('B03', 'master_attributes', 'PublishMasterAttribute',
    {request_attribute_publication: ['master_attributes'], publish_master_attribute: ['master_attributes']}),
});

// The part of APP_SCREENS that applies to a server with these operations (its CONSOLE_OPS). Operations it does not have yet are left out, and a
// group with a list appears with that list.
export function servedScreens(ops) {
  const actions = new Set(Object.values(ops).map(o => o.action));
  return Object.fromEntries(Object.entries(APP_SCREENS).map(([id, s]) => [id, {...s, authority: s.authority.filter(a => actions.has(a)),
    ops: Object.fromEntries(Object.entries(s.ops).filter(([op]) => Object.hasOwn(ops, op)))}])
    .filter(([, s]) => s.read ? Object.hasOwn(ops, s.read) : Object.keys(s.ops).length));
}
