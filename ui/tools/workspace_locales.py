#!/usr/bin/env python3
"""Source of web/workspace-locales.json (UI thread, ui/workspace; ENGINEERING DRAFT, native review pending).

The workspace screens use their own catalog in the shared schema (core10.language-bundle/1), with the profiles and the
terms copied from web/locales.json, so the shared avoid-word and term-usage checks apply unchanged. web/locales.json itself
is a shared file and is not edited here; ui/handoff/ carries the merge if the Lead prefers one catalog.

Each row: key, type, terms, params, EN, BN, ENG_BNG. Run: python3 ui/tools/workspace_locales.py (writes the JSON).
"""
import json, pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
L, H, S, M, E, G, A, T = 'label', 'heading', 'status', 'message', 'error', 'guidance', 'accessibility', 'template'
W, AU, REF, REG, SUS, VER, PUB, REV, ROLE, OWN, TEN, ST, APR, SET, LIM = ('LT-WORKSPACE', 'LT-AUTHORITY', 'LT-REFERENCE', 'LT-REGISTER',
    'LT-SUSPEND', 'LT-VERSION', 'LT-PUBLISH', 'LT-REVIEW', 'LT-ROLE', 'LT-OWNER', 'LT-TENANT', 'TERM-011', 'TERM-042', 'TERM-004', 'TERM-043')

ROWS = [
  # ---- shell of the screens
  ('ws.title', H, [W], {}, 'Work in this workspace', 'এই ওয়ার্কস্পেসে কাজ', 'Workspace Work'),
  ('ws.workspace', L, [W], {}, 'Workspace', 'ওয়ার্কস্পেস', 'Workspace'),
  ('ws.screen', L, [], {}, 'Screen', 'স্ক্রিন', 'Screen'),
  ('ws.group.B02', L, [W], {}, 'Workspace and staff', 'ওয়ার্কস্পেস ও স্টাফ', 'Workspace & Staff'),
  ('ws.group.B03', L, [], {}, 'Master records', 'মাস্টার রেকর্ড', 'Master Records'),
  ('ws.group.B04', L, [ST], {}, 'Accounts and stock', 'হিসাব ও স্টক', 'Accounts & Stock'),
  ('ws.demo', M, [W], {}, 'DEMO workspace: test data made through the system by test users. Nothing here is a real business record.',
     'DEMO ওয়ার্কস্পেস: টেস্ট ইউজাররা সিস্টেম দিয়ে এই টেস্ট ডেটা বানিয়েছে। এখানে কিছুই আসল ব্যবসার রেকর্ড নয়।',
     'DEMO Workspace: Test User-রা System দিয়ে এই Test Data বানিয়েছে। এখানে কিছুই আসল Business Record নয়।'),
  ('ws.loading', S, [], {}, 'Loading…', 'লোড হচ্ছে…', 'লোড হচ্ছে…'),
  ('ws.sending', S, [], {}, 'Sending to the server…', 'সার্ভারে পাঠানো হচ্ছে…', 'Server-এ পাঠানো হচ্ছে…'),
  ('ws.empty', M, [], {}, 'Nothing here yet.', 'এখানে এখনো কিছু নেই।', 'এখানে এখনো কিছু নেই।'),
  ('ws.actions', H, [], {}, 'What you can do', 'আপনি যা করতে পারেন', 'Actions'),
  ('ws.members', H, [], {}, 'Members', 'সদস্যরা', 'Members'),
  ('ws.choose', L, [], {}, 'Choose…', 'বেছে নিন…', 'Choose…'),
  ('ws.startNow', L, [], {}, 'Now', 'এখন', 'Now'),
  ('ws.startLater', L, [], {}, 'Pick a time', 'সময় বেছে নিন', 'Pick a Time'),
  ('ws.yes', L, [], {}, 'Yes', 'হ্যাঁ', 'Yes'),
  ('ws.no', L, [], {}, 'No', 'না', 'No'),
  ('ws.memberLabel', L, [], {'id': 'text'}, 'Member {id}', 'সদস্য {id}', 'Member {id}'),
  ('ws.yourAuthority', T, [AU], {'n': 'count'}, 'Your authority here: {n, plural, one {# action allowed} other {# actions allowed}}',
     'এখানে আপনার অথরিটি: {n}টি কাজ করতে পারবেন', 'এখানে আপনার Authority: {n}টি Action করতে পারবেন'),
  ('ws.allowedUntil', T, [], {'until': 'text'}, 'Allowed until {until}', '{until} পর্যন্ত করতে পারবেন', '{until} পর্যন্ত করতে পারবেন'),
  ('ws.allowedOpen', S, [], {}, 'Allowed, no end date', 'করতে পারবেন, শেষ তারিখ নেই', 'করতে পারবেন, End Date নেই'),
  ('ws.notAllowed', T, [], {'fact': 'text'}, 'You cannot do this now: {fact}', 'আপনি এখন এটি করতে পারবেন না: {fact}', 'আপনি এখন এটি করতে পারবেন না: {fact}'),
  ('ws.missing', T, [], {'fields': 'text'}, 'Fill in: {fields}', 'এগুলো পূরণ করুন: {fields}', 'এগুলো পূরণ করুন: {fields}'),
  ('ws.committed', M, [], {}, 'Done. The server recorded it. Receipt:', 'হয়ে গেছে। সার্ভার এটি রেকর্ড করেছে। রসিদ:', 'হয়ে গেছে। Server এটি Record করেছে। Receipt:'),
  ('ws.replayed', M, [], {}, 'This was already done earlier by the same request. Nothing new was recorded. Receipt:',
     'একই অনুরোধে এটি আগেই হয়েছিল। নতুন কিছু রেকর্ড হয়নি। রসিদ:', 'একই Request-এ এটি আগেই হয়েছিল। নতুন কিছু Record হয়নি। Receipt:'),
  ('ws.recordedHeld', M, [], {}, 'The server recorded this request but held it. It was not applied.', 'সার্ভার অনুরোধটি রেকর্ড করেছে, কিন্তু আটকে রেখেছে। এটি কার্যকর হয়নি।', 'Server Request-টি Record করেছে, কিন্তু Hold করেছে। এটি কার্যকর হয়নি।'),
  ('ws.holdUnnamed', M, [], {}, 'This is not open yet.', 'এটি এখনো চালু হয়নি।', 'এটি এখনো চালু হয়নি।'),
  ('ws.holdRef', L, [REF], {'ref': 'text'}, 'Reference: {ref}', 'রেফারেন্স: {ref}', 'Reference: {ref}'),
  # ---- outcomes of a control
  ('ws.outcome.HELD', S, [], {}, 'Not open yet', 'এখনো চালু হয়নি', 'এখনো চালু হয়নি'),
  ('ws.outcome.REAL_ONLY', S, [], {}, 'Real business only', 'শুধু আসল ব্যবসার জন্য', 'শুধু Real Business-এর জন্য'),
  ('ws.outcome.NOT_ALLOWED', S, [], {}, 'Not allowed for you', 'আপনার জন্য খোলা নেই', 'আপনার জন্য খোলা নেই'),
  ('ws.outcome.unknown', S, [], {}, 'Status not known', 'অবস্থা জানা নেই', 'Status জানা নেই'),
  # ---- authority facts (iam.resolve_scope_fact), in plain words
  ('ws.fact.ROOT_ALLOW_FACT', S, [W], {}, 'Allowed for the whole workspace', 'পুরো ওয়ার্কস্পেসে করতে পারবেন', 'পুরো Workspace-এ করতে পারবেন'),
  ('ws.fact.SCOPED_ALLOW_FACT', S, [], {}, 'Allowed at this part only', 'শুধু এই অংশে করতে পারবেন', 'শুধু এই Scope-এ করতে পারবেন'),
  ('ws.fact.DELEGATED_ALLOW_FACT', S, [], {}, 'Allowed through a grant passed on to you', 'অন্যের দেওয়া গ্রান্টে করতে পারবেন', 'অন্যের দেওয়া Grant-এ করতে পারবেন'),
  ('ws.fact.DENY_FACT', S, [], {}, 'A blocking grant stops you', 'একটি নিষেধ গ্রান্ট আপনাকে আটকে রেখেছে', 'একটি Deny Grant আপনাকে আটকে রেখেছে'),
  ('ws.fact.NO_CURRENT_GRANT', S, [], {}, 'You have no current grant for this', 'এর জন্য আপনার এখন কোনো গ্রান্ট নেই', 'এর জন্য আপনার এখন কোনো Grant নেই'),
  ('ws.fact.NOT_A_MEMBER', S, [W], {}, 'You are not a member of this workspace', 'আপনি এই ওয়ার্কস্পেসের সদস্য নন', 'আপনি এই Workspace-এর Member নন'),
  ('ws.fact.ACTION_NOT_REGISTERED', S, [], {}, 'This action is not registered', 'এই কাজটি রেজিস্টার করা নেই', 'এই Action রেজিস্টার করা নেই'),
  ('ws.fact.SCOPE_NOT_CURRENT', S, [], {}, 'This part is not current', 'এই অংশটি এখন চালু নেই', 'এই Scope এখন চালু নেই'),
  ('ws.fact.ANCESTOR_GRANT_NOT_INHERITED', S, [], {}, 'A grant at a higher level does not carry down here', 'উপরের স্তরের গ্রান্ট এখানে খাটে না', 'উপরের Level-এর Grant এখানে খাটে না'),
  ('ws.fact.UNRESOLVED_ANCESTRY', S, [], {}, 'Where this part sits could not be checked', 'এই অংশটি কোথায় আছে যাচাই করা যায়নি', 'এই Scope কোথায় আছে যাচাই করা যায়নি'),
  ('ws.fact.TENANT_SUSPENDED', S, [W, SUS], {}, 'The workspace is suspended', 'ওয়ার্কস্পেস সাসপেন্ড করা আছে', 'Workspace Suspend করা আছে'),
  # ---- refusals (route codes), plain words; the server never sends its own text
  ('ws.err.not_authorized', E, [AU], {}, 'You do not have current authority for this. Nothing was changed.', 'এর জন্য আপনার এখন অথরিটি নেই। কিছুই বদলানো হয়নি।', 'এর জন্য আপনার এখন Authority নেই। কিছুই বদলানো হয়নি।'),
  ('ws.err.held', E, [], {}, 'This is not open yet. Nothing was changed.', 'এটি এখনো চালু হয়নি। কিছুই বদলানো হয়নি।', 'এটি এখনো চালু হয়নি। কিছুই বদলানো হয়নি।'),
  ('ws.err.real_only', E, [], {}, 'This works only for a real, activated business. Nothing was changed.', 'এটি শুধু চালু করা আসল ব্যবসার জন্য। কিছুই বদলানো হয়নি।', 'এটি শুধু Activate করা Real Business-এর জন্য। কিছুই বদলানো হয়নি।'),
  ('ws.err.conflict', E, [], {}, 'This clashes with an earlier request or an existing record. Nothing was changed.', 'এটি আগের একটি অনুরোধ বা থাকা রেকর্ডের সাথে মেলে না। কিছুই বদলানো হয়নি।', 'এটি আগের একটি Request বা থাকা Record-এর সাথে মেলে না। কিছুই বদলানো হয়নি।'),
  ('ws.err.refused_invalid', E, [], {}, 'Some details were not accepted. Check them and try again. Nothing was changed.', 'কিছু তথ্য গ্রহণ করা হয়নি। দেখে আবার চেষ্টা করুন। কিছুই বদলানো হয়নি।', 'কিছু Detail গ্রহণ করা হয়নি। দেখে আবার চেষ্টা করুন। কিছুই বদলানো হয়নি।'),
  ('ws.err.retry', E, [], {}, 'The system was busy. Try again; the same request is never done twice.', 'সিস্টেম ব্যস্ত ছিল। আবার চেষ্টা করুন; একই অনুরোধ কখনো দুবার হয় না।', 'System ব্যস্ত ছিল। আবার চেষ্টা করুন; একই Request কখনো দুবার হয় না।'),
  ('ws.err.unavailable', E, [], {}, 'The service did not answer. Try again; the same request is never done twice.', 'সার্ভিস উত্তর দেয়নি। আবার চেষ্টা করুন; একই অনুরোধ কখনো দুবার হয় না।', 'Service উত্তর দেয়নি। আবার চেষ্টা করুন; একই Request কখনো দুবার হয় না।'),
  ('ws.err.unauthenticated', E, [], {}, 'Your sign-in has ended. Sign in again.', 'আপনার সাইন ইন শেষ হয়েছে। আবার সাইন ইন করুন।', 'আপনার Sign in শেষ হয়েছে। আবার Sign in করুন।'),
  ('ws.err.invalid_request', E, [], {}, 'The request was not understood. Nothing was changed.', 'অনুরোধটি বোঝা যায়নি। কিছুই বদলানো হয়নি।', 'Request বোঝা যায়নি। কিছুই বদলানো হয়নি।'),
  # ---- screens
  ('ws.screen.overview', L, [W], {}, 'Workspace overview', 'ওয়ার্কস্পেসের সারসংক্ষেপ', 'Workspace Overview'),
  ('ws.intro.overview', G, [W], {}, 'What this workspace is, its state, and what you yourself can do here. Every action is checked again by the server when you use it.',
     'এই ওয়ার্কস্পেস কী, এর অবস্থা, আর এখানে আপনি নিজে কী করতে পারেন। প্রতিটি কাজ করার সময় সার্ভার আবার যাচাই করে।',
     'এই Workspace কী, এর Status, আর এখানে আপনি নিজে কী করতে পারেন। প্রতিটি Action করার সময় Server আবার যাচাই করে।'),
  ('ws.screen.staff', L, [AU], {}, 'Staff and authority', 'স্টাফ ও অথরিটি', 'Staff & Authority'),
  ('ws.intro.staff', G, [AU], {}, 'Who has which authority here, from when and until when. Giving or revoking authority is checked by the server, and each change gets a receipt.',
     'এখানে কার কোন অথরিটি আছে, কবে থেকে কবে পর্যন্ত। অথরিটি দেওয়া বা বাতিল করা সার্ভার যাচাই করে, আর প্রতিটি পরিবর্তনের রসিদ থাকে।',
     'এখানে কার কোন Authority আছে, কবে থেকে কবে পর্যন্ত। Authority দেওয়া বা Revoke করা Server যাচাই করে, আর প্রতিটি Change-এর Receipt থাকে।'),
  ('ws.screen.approval', L, [APR, SET], {}, 'Approval settings', 'অ্যাপ্রুভাল সেটিংস', 'Approval Settings'),
  ('ws.intro.approval', G, [APR, SET], {}, 'Approval rules are set in the approval settings panel on this page.',
     'অ্যাপ্রুভালের নিয়ম এই পাতার অ্যাপ্রুভাল সেটিংস অংশে ঠিক করা হয়।', 'Approval-এর নিয়ম এই Page-এর Approval Settings অংশে ঠিক করা হয়।'),
  ('ws.open.approval', L, [APR, SET], {}, 'Open approval settings', 'অ্যাপ্রুভাল সেটিংস খুলুন', 'Open Approval Settings'),
  # ---- commands (button text)
  ('ws.op.grant_authority', L, [AU], {}, 'Give authority', 'অথরিটি দিন', 'Give Authority'),
  ('ws.op.revoke_authority', L, [], {}, 'Revoke this grant', 'এই গ্রান্ট বাতিল করুন', 'Revoke Grant'),
  ('ws.op.grant_authority_below_root', L, [AU], {}, 'Give authority for one branch or site', 'একটি শাখা বা সাইটের জন্য অথরিটি দিন', 'Give Branch/Site Authority'),
  # ---- why a control is held (writer hold keys), plain words
  ('ws.hold.SCOPE_BELOW_TENANT_ROOT_UNSUPPORTED', M, [AU, W], {}, 'Authority for a single branch, site or location is not open yet. For now authority can be given for the whole workspace only.',
     'একটি শাখা, সাইট বা লোকেশনের জন্য অথরিটি এখনো চালু হয়নি। এখন শুধু পুরো ওয়ার্কস্পেসের জন্য অথরিটি দেওয়া যায়।',
     'একটি Branch, Site বা Location-এর জন্য Authority এখনো চালু হয়নি। এখন শুধু পুরো Workspace-এর জন্য Authority দেওয়া যায়।'),
  ('ws.hold.RECORD_SELECTOR_NARROWING_UNSUPPORTED', M, [AU], {}, 'Authority limited to some records only is not open yet.', 'শুধু কিছু রেকর্ডের জন্য অথরিটি এখনো চালু হয়নি।', 'শুধু কিছু Record-এর জন্য Authority এখনো চালু হয়নি।'),
  ('ws.hold.FIELD_NARROWING_UNSUPPORTED', M, [AU], {}, 'Authority limited to some fields only is not open yet.', 'শুধু কিছু ঘরের জন্য অথরিটি এখনো চালু হয়নি।', 'শুধু কিছু Field-এর জন্য Authority এখনো চালু হয়নি।'),
  ('ws.hold.COMPETENCY_UNSUPPORTED', M, [], {}, 'Checking a skill or qualification before giving this is not open yet.', 'এটি দেওয়ার আগে দক্ষতা বা যোগ্যতা যাচাই এখনো চালু হয়নি।', 'এটি দেওয়ার আগে Skill বা Qualification যাচাই এখনো চালু হয়নি।'),
  ('ws.hold.CONTEXT_RULE_UNSUPPORTED', M, [], {}, 'Conditions such as time of day or amount are not open yet.', 'সময় বা পরিমাণের মতো শর্ত এখনো চালু হয়নি।', 'সময় বা Amount-এর মতো Condition এখনো চালু হয়নি।'),
  # ---- field names
  ('ws.field.tenant_name', L, [W], {}, 'Workspace name', 'ওয়ার্কস্পেসের নাম', 'Workspace Name'),
  ('ws.field.tenant_state', L, [W], {}, 'Workspace state', 'ওয়ার্কস্পেসের অবস্থা', 'Workspace Status'),
  ('ws.field.scope_kind', L, [], {}, 'Level', 'স্তর', 'Level'),
  ('ws.field.tenant_version', L, [VER], {}, 'Version', 'ভার্সন', 'Version'),
  ('ws.field.state', L, [], {}, 'State', 'অবস্থা', 'Status'),
  ('ws.field.effect', L, [], {}, 'Allow or block', 'দেবে না আটকাবে', 'Allow / Deny'),
  ('ws.field.principal_id', L, [], {}, 'Person', 'ব্যক্তি', 'Person'),
  ('ws.field.subject_id', L, [], {}, 'Person', 'ব্যক্তি', 'Person'),
  ('ws.field.action_key', L, [], {}, 'Action', 'কাজ', 'Action'),
  ('ws.field.valid_from', L, [], {}, 'From', 'কবে থেকে', 'From'),
  ('ws.field.valid_to', L, [], {}, 'Until', 'কবে পর্যন্ত', 'Until'),
  ('ws.field.ended_at', L, [], {}, 'Ended at', 'শেষ হয়েছে', 'Ended At'),
  ('ws.field.delegable', L, [], {}, 'Can pass it on', 'অন্যকে দিতে পারবে', 'Can Delegate'),
  ('ws.field.reason', L, [], {}, 'Reason', 'কারণ', 'Reason'),
  ('ws.field.grant_id', L, [], {}, 'Grant', 'গ্রান্ট', 'Grant'),
  ('ws.field.membership_id', L, [], {}, 'Membership', 'সদস্যপদ', 'Membership'),
  ('ws.field.revoked_at', L, [], {}, 'Revoked at', 'বাতিলের সময়', 'Revoked At'),
  ('ws.field.created_at', L, [], {}, 'Recorded at', 'রেকর্ডের সময়', 'Recorded At'),
  ('ws.field.recorded_at', L, [], {}, 'Recorded at', 'রেকর্ডের সময়', 'Recorded At'),
  ('ws.field.scope_id', L, [], {}, 'Part', 'অংশ', 'Scope'),
  ('ws.field.tenant_id', L, [W], {}, 'Workspace', 'ওয়ার্কস্পেস', 'Workspace'),
  ('ws.field.parent_grant_id', L, [], {}, 'Passed on from', 'যার থেকে পাওয়া', 'Delegated From'),
  ('ws.field.command_id', L, [REF], {}, 'Reference', 'রেফারেন্স', 'Reference'),
  ('ws.field.revision_epoch', L, [], {}, 'Change number', 'পরিবর্তন নম্বর', 'Change No.'),
  ('ws.field.hold_reason', L, [], {}, 'Why held', 'কেন আটকে আছে', 'Hold Reason'),
  ('ws.field.revoked_grant_ids', L, [], {}, 'Grants ended', 'যে গ্রান্ট শেষ হলো', 'Grants Ended'),
  ('ws.value.COMMITTED', L, [], {}, 'Done', 'হয়ে গেছে', 'Done'),
  # ---- shown values
  ('ws.value.ACTIVE', L, [], {}, 'Active', 'চালু', 'Active'),
  ('ws.value.SUSPENDED', L, [SUS], {}, 'Suspended', 'সাসপেন্ড', 'Suspended'),
  ('ws.value.CURRENT', L, [], {}, 'Current', 'চালু আছে', 'Current'),
  ('ws.value.REVOKED', L, [], {}, 'Revoked', 'বাতিল', 'Revoked'),
  ('ws.value.EXPIRED', L, [], {}, 'Expired', 'মেয়াদ শেষ', 'Expired'),
  ('ws.value.FUTURE', L, [], {}, 'Starts later', 'পরে শুরু হবে', 'Starts Later'),
  ('ws.value.ALLOW', L, [], {}, 'Allow', 'দেবে', 'Allow'),
  ('ws.value.DENY', L, [], {}, 'Block', 'আটকাবে', 'Deny'),
  ('ws.value.SUPPORTED', L, [], {}, 'Open', 'চালু', 'Open'),
  ('ws.value.HELD', L, [], {}, 'Not open yet', 'এখনো চালু হয়নি', 'এখনো চালু হয়নি'),
  ('ws.value.TENANT', L, [W], {}, 'Whole workspace', 'পুরো ওয়ার্কস্পেস', 'Whole Workspace'),
  ('ws.value.BUSINESS', L, [], {}, 'Business', 'ব্যবসা', 'Business'),
  ('ws.value.ENTITY', L, [], {}, 'Entity', 'এনটিটি', 'Entity'),
  ('ws.value.SITE', L, [], {}, 'Site', 'সাইট', 'Site'),
  ('ws.value.LOCATION', L, [], {}, 'Location', 'লোকেশন', 'Location'),
]


def build():
    base = json.loads((ROOT / 'web/locales.json').read_text())
    bundle = {
        'schema': base['schema'], 'bundle_version': 'ui-workspace-1',
        'source': base['source'],
        'review': {'status': 'ENGINEERING_DRAFT_UI_THREAD_NATIVE_DOMAIN_REVIEW_PENDING',
                   'note': 'UI thread draft for the workspace screens. Automated checks only; native and domain review is a separate Owner review.'},
        'profiles': base['profiles'], 'system_default': base['system_default'], 'fallback': base['fallback'],
        'eng_bng_style': base.get('eng_bng_style'), 'terms': base['terms'], 'messages': {},
    }
    for key, typ, terms, params, en, bn, eb in ROWS:
        if key in bundle['messages']:
            raise SystemExit('duplicate key ' + key)
        entry = {'type': typ, 'terms': terms}
        if params:
            entry['params'] = params
        entry.update({'EN': en, 'BN': bn, 'ENG_BNG': eb})
        bundle['messages'][key] = entry
    return bundle


if __name__ == '__main__':
    out = ROOT / 'web/workspace-locales.json'
    out.write_text(json.dumps(build(), ensure_ascii=False, indent=1) + '\n')
    print(out, len(ROWS))
