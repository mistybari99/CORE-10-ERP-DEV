// Q151 • node tests/q147-contributions.mjs [--self-test | --reject NAME]
// --self-test checks named refusals and the valid map. Use --reject with
// one of those names to see the nonzero exit for that specific input.
// Run directly in a clone that already has all pinned objects. No checkout of a
// sibling, product execution, merge, reconstructed file or candidate is needed.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const sales = 'web/app-sales.js';
const screens = 'tests/app-sales-screens.test.mjs';
const buying = 'web/app-buying.js';
const slice = 'tests/app-slice1-screens.test.mjs';
const main = 'web/app-main.js';
const subjects = 'web/app-subjects.js';
const shell = 'web/shell.js';
const drawer = 'tests/app-open-bill-drawer.test.mjs';
const quantity = 'tests/app-counter-quantity.test.mjs';
const day = 'tests/app-shop-day-context.test.mjs';
const refusal = 'tests/app-sales.test.mjs';
const ledger = 'tests/app-ledger-entity-context.test.mjs';
const home = 'tests/app-home-readiness-browser.test.mjs';
const editor = 'tests/app-publication-deferred.test.mjs';
const transfer = 'tests/app-stock-transfer.test.mjs';
const receipt = 'tests/app-goods-receipt.test.mjs';

// Name, sole parent, full commit, full tree, exact changed paths. The two
// anchors have external parents. #574 is ONLY the old preimage for two tests.
const history = [
  [574, 'efc110ac7db8f85fd3cfafbe91c9c1d9593b8cd3', '0a208b14f5bfc43ace6248921fd56d238f497508', '066863e956342ad99f3fd05ffbfed4e6b97720ab'],
  [582, '4878d84bd491d25bbf0b177f5857a39c3db4b30e', '7b7aaae6e156b06f529a9c2645e92ce2c91a13d3', '83469fa49bc74cba9ac692fd4cc00b1741f2ab17'],
  [583, 582, '0ad8435b916c8a9e1755078f026cc470f10a181b', '1990607230d09fe6127833d15ab3dda8d3627e5d', [sales, screens]],
  ['585.1', 583, '7f3c5510d9b06018924342f0eabcbcbab67f9849', '6ddefbd2484389c79b8448460fa581dbbf74b804', [sales, screens]],
  [585, '585.1', 'd744c1a83b7df8ac6b16741e3626ef8547876daf', 'c963a10f6d7750f3ace494586041ec368bc71343', [sales, screens]],
  [586, 585, '11846e42d8efd9b805b529333f878c30f005be7e', '10ad08c1d5986932c32c72aaa481b0d85845afce', [screens]],
  [588, 583, 'ba01f0773652a042fcd622b9b3c433c9e2c3dc3a', '6f84ee40171374bf143c41b6253181bd4dce346b', [sales, quantity]],
  ['591.1', 588, '8bedf2b349b85c011793adb2facee639d51f491f', '25f1622097f91af1e2a60b2f973cd643e13acd24', [sales, drawer]],
  [591, '591.1', '4dc03daf42ebe0e4664e7c49a97192f346d67bf3', '33050d53a0027768af7cf8b51b28699bf7939418', [drawer]],
  [589, 583, '627df18ff786495cc39b11eb0ce60a05341e7fac', '81718f8560c9e39712735b074da6f181443e3c58', [sales, day]],
  [592, 589, 'fcba73d620cd1deca53941442765d33d5319ca37', 'c076b4b8e3dc0e45a7fb45dd3ce8bb8d7ca82c16', [refusal]],
  [590, 582, 'e26a46138b50678201000c65e2686383dd2bd556', '5f7c0b001868d700f8c47bf443bd261a2207a361', [main, ledger]],
  [593, 582, 'ff229b704bdb06bc99f8a1beeb4a9dc42e78ecee', 'f1edad7ab84f7aab339eb046a16f436d8a6a58b2', [shell, home]],
  [594, 593, 'bfff611ff751c46c48593e946796844cc48ef11a', '0c4dff7f2e29f3f25fc1db940bb8526d931b4183', [main, subjects, editor]],
  ['584.1', 582, '71bd9c4f481c487741e1c79e5c6fcfa12d684a54', '6d62238cb73071722327610339ddeabcbb4cb8f4', [buying, slice]],
  ['584.2', '584.1', 'cb003b3d291ca9cb3726d13ad3d7a8888fb8b048', '8bfb0ce9ef47e92d4ded5fbc173d63f344e83c55', [buying, slice]],
  ['584.3', '584.2', 'aad78a841687134e24c56e3a7f91ff0fc38da64e', 'dc6e531d00d403b8d66f4f2626bd68b76b9ac05f', [buying, slice]],
  ['584.4', '584.3', 'd75d55759ed20f24359ef5d38b0846d1ed9b54f5', '3a8f77795347d2f8438b93277f966c175618dfd3', [buying, slice]],
  [584, '584.4', '184d894d7df5b2c53c2fca9981dc031740febd37', '52382ef6f5f1c988ad2bc536a25912c85a268163', [buying, slice]],
  [579, 574, '9ed4fdb83b50608777678e11bdb65e9fad4b92c0', '877f6e3afbf3377bd21c61594f15148e474aa567', [transfer]],
  [581, 574, '4d008833727e69832429b247474ae4a0206ed715', 'b86ae70068fabeb23f9ad8618194109a2ee62ce2', [receipt]],
];

// One row per source contribution, in its own base's coordinates. These
// zero-context boundaries are fixed, not inferred by a fuzzy match at run time.
// [old byte offset, removed bytes, inserted bytes, optional ordered guard].
// Old and new gaps must match exactly, including line endings and UTF-8 bytes.
const plan = [
  [582, 583, screens, [[36997, 0, 4270], [89492, 0, 1674, 'shiftTest']]],
  [582, 583, sales, [
    [16045, 0, 1896, 'counterShift'], [18072, 27, 32], [18763, 154, 180], [19351, 0, 70],
    [19681, 161, 215], [21369, 0, 48], [21446, 160, 165], [26743, 162, 171, 'chosenSale'],
    [27056, 121, 109], [27228, 45, 0],
  ]],
  [583, 586, screens, [[41267, 0, 9822, 'refundTest'], [95436, 0, 14895, 'splitTest']]],
  [583, 586, sales, [
    [6104, 0, 37, 'refundSession'], [72942, 0, 184], [73222, 147, 538, 'refundAuthority'],
    [81729, 0, 7188, 'refundRecovery'], [81758, 204, 50, 'partial'], [82233, 298, 121],
    [84550, 227, 68, 'whole'], [85008, 141, 87], [85338, 263, 121], [89889, 0, 117, 'lockedVoucher'],
  ]],
  [583, 591, quantity, [[0, 0, 8764, 'stepTest']]],
  [583, 591, drawer, [[0, 0, 12290, 'drawerTest']]],
  [583, 591, sales, [
    [20664, 180, 147], [21405, 0, 63], [21524, 0, 58], [26224, 0, 901, 'unfinished'], [26414, 236, 292],
    [26733, 145, 159], [26997, 302, 321], [27905, 56, 63], [28031, 108, 109, 'repeatItem'],
    [30839, 0, 2828, 'chosenDrawer'], [30859, 40, 372, 'shopRead'], [31075, 317, 415],
  ]],
  [583, 592, refusal, [
    [20043, 126, 141, 'cancel'], [24342, 127, 149, 'awaitRefusal'], [28743, 257, 286, 'refund'],
  ]],
  [583, 592, day, [[0, 0, 14381, 'dayTest']]],
  [583, 592, sales, [[66446, 135, 243, 'siteDay'], [67409, 236, 344, 'dayReset']]],
  [582, 590, ledger, [[0, 0, 12251, 'entityTest']]],
  [582, 590, main, [[127567, 209, 328, 'entity']]],
  [582, 594, home, [[0, 0, 17260, 'homeTest']]],
  [582, 594, editor, [[0, 0, 23287, 'editorTest']]],
  [582, 594, main, [[287618, 11490, 0, 'removedEditor'], [310314, 167, 1349, 'onDemand']]],
  [582, 594, subjects, [[170, 56, 75], [5627, 0, 10726, 'publication']]],
  [582, 594, shell, [
    [2885, 0, 29], [6299, 66, 108], [6455, 73, 134, 'failedImport'], [11373, 60, 551],
    [22313, 77, 390, 'explicitRetry'],
  ]],
  [582, 584, slice, [[46780, 0, 58905, 'approvalTest']]],
  [582, 584, buying, [
    [73283, 0, 39, 'receiptMemory'], [136319, 0, 363], [136337, 19, 7935, 'dispatch'], [136519, 25, 60],
    [136622, 0, 378], [136658, 0, 171], [136727, 546, 3972, 'recovery'], [137297, 0, 1383, 'expiry'],
    [137462, 91, 73], [138025, 90, 164], [138337, 73, 69], [138519, 230, 314],
    [139805, 57, 108], [140604, 802, 0], [141432, 34, 2193], [141510, 166, 1042], [141702, 0, 45],
    [141956, 176, 256], [142243, 0, 35], [143228, 0, 92], [143448, 97, 295], [143764, 69, 180],
    [144050, 0, 738, 'submitted'], [144256, 315, 566], [144850, 0, 89], [145030, 27, 114],
  ]],
  [574, 579, transfer, [[32676, 0, 4073, 'settledTest']]],
  [574, 581, receipt, [[52716, 0, 12191, 'correctionTest']]],
];

// Ordered literals explain what the pinned bytes protect. Match inside the
// named hunk only. They are not substitutes for checking the entire blobs.
const guards = {
  counterShift: ['const counterChoices=', 'duplicates.has(id)', 'const counterSend=', 'await counter.load()',
    'shift!==draft.till', 'await step(op,input,scope)'],
  chosenSale: ["counterSend('commit_order'", 'cash_shift_id:draft.till'],
  shiftTest: ['S12 keeps an eligible shift and refuses a replacement'],
  refundSession: ['const refundSessions=new WeakMap()'],
  refundAuthority: ["refund='RecordVerifiedRefund'", 'facts.length===1 && facts[0].allowed===true'],
  refundRecovery: ['function stillDue(request)', 'obligation(sale,due)!==binding',
    'p.tender_id===input.original_tender_id', 'lines.length===1', 'id===input.cash_shift_id',
    'attempts.get(request.signature)?.key===request.key', 'body.input!==input', 'body.scope_id!==scope',
    'k!==request.key || !hasRefundKey(request)', 'return ctx.post(name,body)',
    'function recoverRefund(memory)', 'hasRefundKey(request) && stillDue(request)',
    "button('ap.again',refresh)", 'await voucher.load()', 'eligible()) await sendRefund(memory,request,true)'],
  partial: ['refundDrawer(p)'],
  whole: ['refundDrawer(c)'],
  lockedVoucher: ['voucherMemory().pending', 'return recoverRefund(voucherMemory())'],
  refundTest: ['const locked=applied', 'changed replay envelope', 'only a read', 'no automatic retry',
    "mode==='race'?'REPLAYED':'COMMITTED'", 'same(receipts.size,1)', 'original allocation', 'next allocation needs a distinct key'],
  splitTest: ['[false,true]', 'B31 voucher drawer binding and retry', "'applied-removed','lost-removed','applied-retained','miss','race'",
    'B31 voucher tab return preserves choices'],
  unfinished: ['const stepQuantity=', 'validRequestQuantity(line.qty)', 'if (next===null', 'qty.focus()', 'return;', 'line.qty=plain(next)'],
  repeatItem: ['if (index!==-1) return stepQuantity(index,POINT)', 'basket.push('],
  chosenDrawer: ['const billIdentity=', 'matches.length===1', 'function clearChoice()', 'function collect(',
    'await moneyPage.load()', 'matches.length!==1', 'identity!==billIdentity(now)', 'shift!==draft.collection.shift',
    '!billChoices(now)', 'if (extra!==keep) return clearChoice()', "await step('b04_record_cash_tender',{cash_shift_id:shift"],
  shopRead: ["await shopRead('sales_counter')", 'state.book.site_id!==state.site', 'state.book.business_id!==r.business', 'clearChoice()'],
  stepTest: ['S12 steps and repeated goods protect unfinished quantities'],
  drawerTest: ['Open bills require a current eligible drawer'],
  siteDay: ['const selected=state.draft.day', "ask('shop_day',{business_id:r.business,site_id:state.site", 'day:selected'],
  dayReset: ['!input.value || input.value>b.today', 'input.value=b.day', 'return;', 'state.draft.day=input.value', 'day.load()'],
  dayTest: ['S13 and B43 keep totals and follow-up links bound to the applied shop and day'],
  cancel: ['[cancel_order]'],
  awaitRefusal: ["await refused(send('kash','accept_return'", 'APPROVAL_INVALID', '[accept_return]'],
  refund: ['[b04_record_verified_refund]'],
  entity: ['const entity=money && publicName(row.entity_label)', "entity && t('ap.evScope')", 'ledgerName(row.document_label)'],
  entityTest: ['B42/B46 keep legal names on their own authorized rows and in local search'],
  failedImport: ['if (consoleMode || workspaceMount) return', 'appImportFailed = true', 'if (workspaceSession) render()'],
  explicitRetry: ["retry.addEventListener('click'", 'appImportFailed && workspaceSession', '!document.hidden', 'location.reload()'],
  homeTest: ['Home keeps access recoverable until the app takes a verified workspace'],
  removedEditor: ['function publicationPage(r,ws,place,catalog,bar)'],
  onDemand: ["editors.get('subjects')?.publicationPage", "if (!publicationPage) return loadEditor(r,bar,'subjects',()=>import('./app-subjects.js'))",
    'return publicationPage({r,ws', 'here:()=>source===data', 'source.restore?.key!==key'],
  publication: ['export function publicationPage(ctx)', 'const ready = () => synthetic(marker(),ws)',
    'if (!ready())', 'if (!row || submit.disabled || !form.isConnected', 'cache.get(key)!==state', '!here() || !ready()'],
  editorTest: ['C168 publication waits for the shared editor and keeps live scope and approval checks'],
  receiptMemory: ['const pendingReceipts = new WeakMap()'],
  dispatch: ['const eligible=()', 'receive.sameReceipt(input,binding.receipt)', 'retry && state.recovery===pending',
    'receive.candidate(order,binding)', "current?.state==='APPROVED'", '!await receive.authorized(site,scope)',
    'if (!eligible() || (pending && !receive.bound(pending)))', 'await sendAttempt(', 'if (!eligible())',
    'wire!==pending.wire', 'receipts.set(slot,pending)', 'return ctx.post(op,body)'],
  recovery: ['receive.pending(po)!==pending', 'body.po_id!==po', "p.location_kind==='STORE'",
    'const visibleMatches=', '!visibleMatches() || !await receive.authorized(site,scope) || !receive.bound(pending) || !visibleMatches()'],
  expiry: ['x.request_id===request.request_id', 'Date.parse(x.valid_until)>clock()', 'receive.sameReceipt(x.receipt,request.receipt)'],
  submitted: ['request_id:valid ? result.approval_request_id : null', 'structuredClone({po_id,note_id,actual_at,receipt_lines})'],
  approvalTest: ['B18 consumed approval', 'B18 same-form approval', 'B18 approval must outlive the final receiver lookup'],
  settledTest: ['late replay', 'REPLAYED', 'changed the settled read'],
  correctionTest: ['remaining flour can arrive at TWO', 'replay.body.receipt', "200,'REPLAYED',proof"],
};

function requireProof(ok, code, where) {
  if (!ok) throw Object.assign(new Error(code + ' • ' + where), { code });
}

function checkObject(type, id, raw) {
  const hash = createHash('sha1').update(type + ' ' + raw.length + '\0').update(raw).digest('hex');
  requireProof(hash === id, 'object identity', type + ' ' + id);
}

// Only cat-file, with literal full IDs. No ref resolution, checkout filters,
// replacement objects, remote transports or implicit partial-clone fetching.
const cache = new Map();
function object(type, id) {
  requireProof(/^[0-9a-f]{40}$/.test(id), 'object id', type);
  const key = type + ':' + id;
  if (!cache.has(key)) {
    let raw;
    try {
      raw = execFileSync('git', ['--no-replace-objects', 'cat-file', type, id], {
        cwd: fileURLToPath(new URL('..', import.meta.url)),
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_OPTIONAL_LOCKS: '0' },
        stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024,
      });
    } catch {
      throw new Error('Local Git object unavailable • ' + key);
    }
    checkObject(type, id, raw);
    cache.set(key, raw);
  }
  return cache.get(key);
}

// Expand just the two directories allowed to change. Every other entry
// (including an entire nested directory) must retain its exact mode and ID.
function entries(tree) {
  const files = new Map();
  function visit(id, prefix) {
    const raw = object('tree', id);
    for (let at = 0; at < raw.length;) {
      // Git tree record = mode SP name NUL 20 binary bytes.
      const space = raw.indexOf(32, at), nul = raw.indexOf(0, space + 1);
      requireProof(space > at && nul > space + 1 && nul + 21 <= raw.length, 'tree record', id);
      const mode = raw.toString('ascii', at, space);
      const path = prefix + raw.toString('latin1', space + 1, nul);
      const oid = raw.toString('hex', nul + 1, nul + 21);
      if (path === 'web' || path === 'tests') {
        requireProof(mode === '40000', 'directory mode', path);
        visit(oid, path + '/');
      } else {
        requireProof(!files.has(path), 'duplicate entry', path);
        files.set(path, { mode, oid });
      }
      at = nul + 21;
    }
  }
  visit(tree, '');
  return files;
}

function same(a, b) {
  return a?.oid === b?.oid && a?.mode === b?.mode;
}

function changes(before, after) {
  return [...new Set([...before.keys(), ...after.keys()])].filter(p => !same(before.get(p), after.get(p)));
}

function checkParent(parents, expected, ref) {
  requireProof(parents.length === 1 && parents[0] === expected, 'sole parent', '#' + ref);
}

function checkPaths(before, after, expected, ref) {
  const changed = changes(before, after);
  requireProof(changed.length === expected.length && changed.every(p => expected.includes(p)), 'changed paths', '#' + ref);
  for (const path of changed) {
    const old = before.get(path), next = after.get(path);
    requireProof((!old || old.mode === '100644') && next?.mode === '100644', 'file mode', '#' + ref + ' ' + path);
    if (old) object('blob', old.oid);
    object('blob', next.oid);
  }
}

function readHistory() {
  const revisions = new Map();
  for (const [ref, parent, id, tree, paths] of history) {
    requireProof(!revisions.has(ref), 'duplicate revision', ref);
    const header = object('commit', id).toString('latin1').split('\n\n', 1)[0].split('\n');
    requireProof(header[0] === 'tree ' + tree, 'tree pin', '#' + ref);
    const parents = header.filter(s => s.startsWith('parent ')).map(s => s.slice(7));
    const previous = revisions.get(parent);
    checkParent(parents, paths ? previous?.id : parent, ref);
    const files = entries(tree);
    if (paths) checkPaths(previous.files, files, paths, ref);
    revisions.set(ref, { id, files, parent: paths ? parent : null });
  }
  return revisions;
}

function ordered(bytes, name, where) {
  const words = guards[name];
  requireProof(Array.isArray(words) && words.length, 'unknown guard', name);
  let cursor = 0;
  for (const word of words) {
    const index = bytes.indexOf(word, cursor);
    requireProof(index >= 0, 'guard ' + name, where);
    cursor = index + Buffer.byteLength(word);
  }
}

// Half-open byte coordinates. A zero-width edit occupies a point. Refuse
// coincident inserts and inserts on an edit boundary with ambiguous order.
function disjoint(ranges) {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i];
    const insert = a.start === a.end || b.start === b.end;
    requireProof(a.end < b.start || (!insert && a.end === b.start), 'overlap', a.where + ' / ' + b.where);
  }
}

// Zero-context changes cannot absorb a line common to the old and new
// slices. Otherwise an oversized range could hide two independent edits.
function checkHunk(deleted, inserted, where) {
  if (!deleted.length || !inserted.length) return;
  const lines = bytes => bytes.toString('latin1').split('\n').slice(0, -1);
  const removed = new Set(lines(deleted));
  requireProof(!lines(inserted).some(line => removed.has(line)), 'unchanged line in hunk', where);
}

function intervals(old, next, spans, label) {
  let left = 0, right = 0;
  const ranges = [];
  const boundary = (bytes, n) => n === 0 || bytes[n - 1] === 10;
  for (const [start, removed, added, guard] of spans) {
    const where = label + ' @' + start;
    const end = start + removed, to = right + (start - left), until = to + added;
    requireProof([start, removed, added].every(n => Number.isSafeInteger(n) && n >= 0) &&
      start >= left && removed + added > 0 && end <= old.length && until <= next.length, 'interval', where);
    requireProof(boundary(old, start) && boundary(old, end) && boundary(next, to) && boundary(next, until),
      'line boundary', where);
    requireProof(old.subarray(left, start).equals(next.subarray(right, to)), 'unchanged context', where);
    const deleted = old.subarray(start, end), inserted = next.subarray(to, until);
    checkHunk(deleted, inserted, where);
    if (guard) ordered(added ? inserted : deleted, guard, where);
    ranges.push({ start, end, to, until, guard, where });
    left = end;
    right = until;
  }
  requireProof(old.subarray(left).equals(next.subarray(right)), 'unaccounted bytes', label);
  return ranges;
}

// Each child line is measured once against its own common base. In
// particular #583 is not applied three times, nor is #584 split into five.
const bases = new Map([[583, 582], [586, 583], [591, 583], [592, 583],
  [590, 582], [594, 582], [584, 582], [579, 574], [581, 574]]);

function confirmPreimage(old, current, path) {
  requireProof(old?.mode === '100644' && same(old, current), 'preimage', path);
}

// List actual writers on this path, separately from the terminal source.
// For example #586 changes the assertions only. Its sales code comes from #585.
function pathHistory(revisions, base, tip, path) {
  const writers = [];
  for (let at = tip; at !== base;) {
    const { files, parent } = revisions.get(at);
    requireProof(parent !== null, 'unrelated base', '#' + base + ' -> #' + tip);
    if (!same(files.get(path), revisions.get(parent).files.get(path))) writers.unshift(at);
    at = parent;
  }
  return writers;
}

// #591 touches the very same file on both sides of #588's six quantity
// changes. Compare their exact inserted bytes at the two different offsets.
function checkQuantity(old, next, spans, ranges, earlier) {
  const quantityRanges = intervals(old, earlier, spans.slice(3, 9), '#583 -> #588 ' + sales);
  for (const [i, prior] of quantityRanges.entries()) {
    const current = ranges[i + 3];
    requireProof(earlier.subarray(prior.to, prior.until).equals(next.subarray(current.to, current.until)),
      'quantity drift', current.where);
    current.retained = 588;
  }
}

function verify(revisions, rows) {
  const files = ref => revisions.get(ref).files;
  const required = new Set();
  for (const [tip, base] of bases) {
    for (const path of changes(files(base), files(tip))) required.add(tip + ':' + path);
  }
  const paths = new Set(), byBase = new Map(), report = [];
  const unchecked = new Set(Object.keys(guards));
  for (const [base, tip, path, spans] of rows) {
    const label = '#' + base + ' -> #' + tip + ' ' + path;
    requireProof(bases.get(tip) === base, 'source base', label);
    requireProof(required.delete(tip + ':' + path), 'duplicate or unexpected source', label);
    const before = files(base).get(path), after = files(tip).get(path);
    if (base === 574) confirmPreimage(before, files(582).get(path), path);
    const old = before ? object('blob', before.oid) : Buffer.alloc(0);
    const next = object('blob', after.oid);
    const ranges = intervals(old, next, spans, label);
    if (tip === 591 && path === sales) {
      checkQuantity(old, next, spans, ranges, object('blob', files(588).get(path).oid));
    }
    for (const range of ranges) {
      if (range.guard) requireProof(unchecked.delete(range.guard), 'duplicate guard', range.where);
    }
    // Only the two proven identical test preimages can share #582 coordinates.
    const key = (base === 574 ? 582 : base) + ':' + path;
    if (!byBase.has(key)) byBase.set(key, []);
    byBase.get(key).push(...ranges);
    paths.add(path);
    const writers = pathHistory(revisions, base, tip, path);
    report.push({ label, writers, old: before?.oid ?? 'absent', next: after.oid, ranges });
  }
  requireProof(!required.size, 'missing source', [...required].join(', '));
  requireProof(paths.size === 16, 'path count', paths.size);
  requireProof(!unchecked.size, 'missing guard', [...unchecked].join(', '));
  for (const ranges of byBase.values()) disjoint(ranges);
  return report;
}

// These substitutions take the original bytes of one sibling in isolation.
// Search its ENTIRE file, so a line shift alone cannot explain the refusal.
function negativeControls(revisions) {
  const files = tip => revisions.get(tip).files;
  const bytes = (tip, path) => object('blob', files(tip).get(path).oid);
  const omission = (tip, path, name) =>
    [tip + '-missing-' + name, 'guard ' + name, () => ordered(bytes(tip, path), name, '#' + tip + ' ' + path)];
  const edit = (tip, path, change) => () => verify(revisions, plan.map(row =>
    row[1] === tip && row[2] === path ? change(row) : row));
  const overlap = (start, end) => () => disjoint([
    { start: 81729, end: 81729, where: '#586 refund insertion' },
    { start, end, where: 'conflicting interval' },
  ]);
  const checkLedger = overrides => checkPaths(files(582), new Map([...files(590), ...overrides]), [main, ledger], 590);
  return [
    omission(591, sales, 'refundRecovery'),
    omission(592, sales, 'refundRecovery'),
    omission(594, main, 'entity'),
    omission(590, main, 'onDemand'),
    omission(586, sales, 'chosenDrawer'),
    omission(586, sales, 'unfinished'),
    omission(591, sales, 'siteDay'),
    omission(585, screens, 'refundTest'),
    omission('584.4', buying, 'dispatch'),
    ['wrong-parent', 'sole parent', () => checkParent([revisions.get(582).id], revisions.get(585).id, 586)],
    ['wrong-base', 'source base', edit(586, sales, ([, ...rest]) => [582, ...rest])],
    ['wrong-mode', 'file mode', () => checkLedger([[main, { ...files(590).get(main), mode: '100755' }]])],
    ['extra-path', 'changed paths', () => checkLedger([[shell, files(594).get(shell)]])],
    ['preimage-drift', 'preimage', () => confirmPreimage(files(574).get(transfer), files(579).get(transfer), transfer)],
    ['stale-blob', 'object identity', () => checkObject('blob', files(586).get(sales).oid, bytes(591, sales))],
    ['reordered-guard', 'guard entity', () => ordered(Buffer.from(
      "ledgerName(row.document_label) entity && t('ap.evScope') const entity=money && publicName(row.entity_label)"
    ), 'entity', main)],
    ['missing-file', 'missing source', () => verify(revisions, plan.filter(row => row[2] !== receipt))],
    ['missing-guard', 'missing guard', edit(590, main, ([a, b, p]) => [a, b, p, [[127567, 209, 328]]])],
    ['double-source', 'duplicate or unexpected source', () => verify(revisions, [...plan, plan[0]])],
    ['missing-hunk', 'unaccounted bytes', edit(592, sales, ([a, b, p, s]) => [a, b, p, s.slice(0, 1)])],
    ['repeated-hunk', 'interval', edit(590, main, ([a, b, p, s]) => [a, b, p, [...s, ...s]])],
    ['negative-index', 'interval', edit(590, main, ([a, b, p]) => [a, b, p, [[-1, 209, 328]]])],
    ['outside-blob', 'interval', edit(590, main, ([a, b, p]) => [a, b, p, [[127567, 209, 999999]]])],
    ['shifted-boundary', 'line boundary', edit(590, main, ([a, b, p]) => [a, b, p, [[127568, 208, 327]]])],
    ['swallowed-context', 'unchanged line in hunk', () => {
      const original = bytes(582, main), next = bytes(590, main);
      const n = original.indexOf(10, 127776) + 1 - 127776;
      intervals(original, next, [[127567, 209 + n, 328 + n, 'entity']], main);
    }],
    ['altered-context', 'unchanged context', () => {
      const altered = Buffer.from(bytes(590, main));
      altered[0] ^= 1;
      intervals(bytes(582, main), altered, [[127567, 209, 328]], main);
    }],
    ['deleted-guard', 'guard entity', () => {
      const altered = Buffer.from(bytes(590, main));
      altered[altered.indexOf('publicName(row.entity_label)')] = 32;
      intervals(bytes(582, main), altered, [[127567, 209, 328, 'entity']], main);
    }],
    ['coincident-inserts', 'overlap', overlap(81729, 81729)],
    ['inside-replacement', 'overlap', overlap(81728, 81730)],
    ['overlapping-ranges', 'overlap', () => disjoint([
      { start: 127567, end: 127776, where: '#590 ledger' },
      { start: 127775, end: 127777, where: 'conflicting range' },
    ])],
  ];
}

function run(args) {
  const revisions = readHistory();
  const controls = negativeControls(revisions);
  // --reject NAME exposes the same refusal and process exit for a single
  // built-in case. Never accept a caller-supplied tree, path or Git revision.
  if (args[0] === '--reject' && args.length === 2) {
    const control = controls.find(([name]) => name === args[1]);
    requireProof(control, 'unknown control', 'use a built-in name');
    control[2]();
    throw new Error('Negative control unexpectedly accepted');
  }
  const selfTest = args.length === 1 && args[0] === '--self-test';
  requireProof(!args.length || selfTest, 'usage', 'node tests/q147-contributions.mjs [--self-test | --reject NAME]');
  if (selfTest) {
    for (const [name, code, attempt] of controls) {
      try {
        attempt();
      } catch (error) {
        if (error.code !== code) throw error;
        console.log('REJECTED', name, error.message);
        continue;
      }
      throw new Error('Negative control unexpectedly accepted • ' + name);
    }
  }

  const report = verify(revisions, plan);
  for (const { label, writers, old, next, ranges } of report) {
    console.log(label, 'via #' + writers.join(' -> #'), '100644', old, '->', next);
    for (const { start, end, to, until, guard, retained } of ranges) {
      const note = [guard, retained && 'retained #' + retained].filter(Boolean);
      console.log('  [' + start + ',' + end + ') -> [' + to + ',' + until + ')', ...note);
    }
  }
  const count = report.reduce((n, row) => n + row.ranges.length, 0);
  console.log('SOURCE MAP ONLY • 16 paths,', report.length, 'contributions,', count, 'hunks. No candidate or integration proof.');
}

if (import.meta.main === undefined) throw new Error('Use the repository Node version for import.meta.main');
if (import.meta.main) {
  try {
    run(process.argv.slice(2));
  } catch (error) {
    console.error('REFUSED • ' + error.message);
    process.exitCode = 1;
  }
}
