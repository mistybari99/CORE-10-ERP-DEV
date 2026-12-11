"""Workspace words for slice B02-E (business and sites). Imported by workspace_locales.py.

Each row: key, type, terms, params, EN, BN, ENG_BNG (same shape as ROWS there). ENGINEERING DRAFT, native review pending.
"""
L, H, S, M, E, G = 'label', 'heading', 'status', 'message', 'error', 'guidance'


def op(key, en, bn, eb):
    return ('ws.op.' + key, L, [], {}, en, bn, eb)


def field(key, en, bn, eb):
    return ('ws.field.' + key, L, [], {}, en, bn, eb)


def hint(key, en, bn, eb):
    return ('ws.hint.' + key, G, [], {}, en, bn, eb)


def value(key, en, bn, eb):
    return ('ws.value.' + key, L, [], {}, en, bn, eb)


def reason(key, en, bn, eb):
    return ('ws.reason.' + key, M, [], {}, en, bn, eb)


B02E_ROWS = [
  ('ws.screen.business', L, [], {}, 'Business and sites', 'ব্যবসা ও শাখা', 'Business ও Sites'),
  ('ws.intro.business', G, [], {},
   'Your legal companies, the businesses under them, their sites (shops, branches, stores) and the places inside a site. Pausing, reopening or closing a site needs the paper records listed here.',
   'আপনার আইনি কোম্পানি, তার অধীনের ব্যবসা, ব্যবসার শাখা (দোকান, ব্রাঞ্চ, গুদাম) আর শাখার ভেতরের জায়গাগুলো। শাখা থামাতে, আবার খুলতে বা বন্ধ করতে এখানে দেখানো কাগজের রেকর্ড লাগে।',
   'আপনার Legal Company, তার অধীনের Business, Business-এর Site (দোকান, Branch, গুদাম) আর Site-এর ভেতরের জায়গাগুলো। Site থামাতে, আবার খুলতে বা বন্ধ করতে এখানে দেখানো Record লাগে।'),
  ('ws.businesses', H, [], {}, 'Businesses', 'ব্যবসা', 'Business'),
  ('ws.entities', H, [], {}, 'Legal companies', 'আইনি কোম্পানি', 'Legal Company'),
  ('ws.locations', H, [], {}, 'Places inside sites', 'শাখার ভেতরের জায়গা', 'Site-এর ভেতরের জায়গা'),
  ('ws.evidenceLabel', L, [], {'id': 'text', 'type': 'text'}, 'Record {id} · {type}', 'রেকর্ড {id} · {type}', 'Record {id} · {type}'),
  # ---- commands
  op('provision_legal_entity', 'Add a legal company', 'আইনি কোম্পানি যোগ করুন', 'Legal Company যোগ করুন'),
  op('provision_business', 'Add a business', 'ব্যবসা যোগ করুন', 'Business যোগ করুন'),
  op('transition_business_lifecycle', 'Pause, reopen or archive the business', 'ব্যবসা থামান, আবার খুলুন বা আর্কাইভ করুন', 'Business থামান, আবার খুলুন বা Archive করুন'),
  op('create_site', 'Open a site', 'শাখা খুলুন', 'Site খুলুন'),
  op('configure_location', 'Add a place in this site', 'এই শাখায় জায়গা যোগ করুন', 'এই Site-এ জায়গা যোগ করুন'),
  op('pause_site', 'Pause this site', 'শাখা সাময়িক থামান', 'Site Pause করুন'),
  op('resume_site', 'Reopen this site', 'শাখা আবার খুলুন', 'Site আবার খুলুন'),
  op('close_site', 'Close this site for good', 'শাখা পুরোপুরি বন্ধ করুন', 'Site পুরোপুরি বন্ধ করুন'),
  # ---- fields
  field('legal_name', 'Legal name', 'আইনি নাম', 'Legal নাম'),
  field('base_currency', 'Currency', 'মুদ্রা', 'Currency'),
  hint('base_currency', '3 capital letters, e.g. BDT.', '৩টি বড় হাতের ইংরেজি অক্ষর, যেমন BDT।', '৩টি Capital অক্ষর, যেমন BDT।'),
  field('jurisdiction_key', 'Country or area code', 'দেশ বা এলাকার কোড', 'দেশ বা এলাকার Code'),
  hint('jurisdiction_key', 'e.g. BD.', 'যেমন BD।', 'যেমন BD।'),
  field('evidence_id', 'Supporting record (optional)', 'সহায়ক রেকর্ড (ঐচ্ছিক)', 'Supporting Record (Optional)'),
  field('business_name', 'Business name', 'ব্যবসার নাম', 'Business-এর নাম'),
  field('locale', 'Language', 'ভাষা', 'ভাষা'),
  field('timezone', 'Time zone', 'সময় অঞ্চল', 'Time Zone'),
  hint('timezone', 'e.g. Asia/Dhaka.', 'যেমন Asia/Dhaka।', 'যেমন Asia/Dhaka।'),
  field('transition', 'Change', 'পরিবর্তন', 'Change'),
  field('review_evidence_id', 'Record of the check', 'যাচাইয়ের রেকর্ড', 'Check-এর Record'),
  field('reconciliation_ids', 'Records showing everything is settled', 'সব মিটে গেছে তার রেকর্ড', 'সব মিটে গেছে তার Record'),
  field('disposition_plan_id', 'Record of the plan for stock and staff', 'মাল ও কর্মীদের পরিকল্পনার রেকর্ড', 'মাল ও Staff-এর Plan-এর Record'),
  field('site_name', 'Site name', 'শাখার নাম', 'Site-এর নাম'),
  field('site_code', 'Site code', 'শাখার কোড', 'Site Code'),
  field('site_kind', 'Site type', 'শাখার ধরন', 'Site-এর ধরন'),
  hint('site_kind', 'Capital letters, e.g. SHOP or STORE.', 'বড় হাতের ইংরেজি অক্ষর, যেমন SHOP বা STORE।', 'Capital অক্ষর, যেমন SHOP বা STORE।'),
  field('site_id', 'Site', 'শাখা', 'Site'),
  field('location_code', 'Place code', 'জায়গার কোড', 'জায়গার Code'),
  field('location_kind', 'Place type', 'জায়গার ধরন', 'জায়গার ধরন'),
  hint('location_kind', 'Capital letters, e.g. SHELF or ROOM.', 'বড় হাতের ইংরেজি অক্ষর, যেমন SHELF বা ROOM।', 'Capital অক্ষর, যেমন SHELF বা ROOM।'),
  field('location_id', 'Place', 'জায়গা', 'জায়গা'),
  field('parent_location_id', 'Inside which place (optional)', 'কোন জায়গার ভেতরে (ঐচ্ছিক)', 'কোন জায়গার ভেতরে (Optional)'),
  field('subkind', 'Type', 'ধরন', 'ধরন'),
  field('entity_scope_id', 'Company area', 'কোম্পানির এলাকা', 'Company Scope'),
  field('business_scope_id', 'Business area', 'ব্যবসার এলাকা', 'Business Scope'),
  field('site_scope_id', 'Site area', 'শাখার এলাকা', 'Site Scope'),
  field('location_scope_id', 'Place area', 'জায়গার এলাকা', 'জায়গার Scope'),
  field('association_id', 'Company link', 'কোম্পানির সাথে সংযোগ', 'Company Link'),
  field('locale_policy_id', 'Language setting', 'ভাষার সেটিং', 'ভাষার Setting'),
  field('custodian_link_id', 'Person in charge link', 'দায়িত্বপ্রাপ্ত ব্যক্তির সংযোগ', 'দায়িত্বপ্রাপ্ত ব্যক্তির Link'),
  field('lifecycle_id', 'Change record', 'পরিবর্তনের রেকর্ড', 'Change Record'),
  # ---- values
  value('PAUSED', 'Paused', 'সাময়িক থামানো', 'Paused'),
  value('CLOSED', 'Closed', 'বন্ধ', 'Closed'),
  value('ARCHIVED', 'Archived', 'আর্কাইভ করা', 'Archived'),
  value('PAUSE', 'Pause', 'থামান', 'Pause'),
  value('ARCHIVE', 'Archive', 'আর্কাইভ', 'Archive'),
  value('BN', 'Bangla', 'বাংলা', 'বাংলা'),
  value('ENG_BNG', 'Eng-Bng', 'ইংরেজি-বাংলা', 'Eng-Bng'),
  value('EN', 'English', 'ইংরেজি', 'English'),
  # ---- the writers' own refusal tokens, in plain words
  reason('legal_entity_request_invalid', 'Fill in the name, a 3-letter currency, the country code and the start time.',
         'নাম, ৩ অক্ষরের মুদ্রা, দেশের কোড আর শুরুর সময় দিন।', 'নাম, ৩ অক্ষরের Currency, দেশের Code আর শুরুর সময় দিন।'),
  reason('legal_entity_setup_key_already_used', 'This company was already added with this request.', 'এই অনুরোধে কোম্পানিটি আগেই যোগ হয়েছে।', 'এই Request-এ Company আগেই যোগ হয়েছে।'),
  reason('business_request_invalid', 'Fill in the company, name, profile, language, currency, time zone and start time.',
         'কোম্পানি, নাম, প্রোফাইল, ভাষা, মুদ্রা, সময় অঞ্চল আর শুরুর সময় দিন।', 'Company, নাম, Profile, ভাষা, Currency, Time Zone আর শুরুর সময় দিন।'),
  reason('business_currency_not_entity_currency', "The business must use its company's currency.", 'ব্যবসাকে তার কোম্পানির মুদ্রাই ব্যবহার করতে হবে।', 'Business-কে তার Company-র Currency-ই ব্যবহার করতে হবে।'),
  reason('business_entity_not_current_in_tenant', 'That company is not active here.', 'ওই কোম্পানি এখানে চালু নেই।', 'ওই Company এখানে চালু নেই।'),
  reason('business_profile_not_ready', 'That profile is not ready to use.', 'ওই প্রোফাইল এখনো ব্যবহারের জন্য তৈরি নয়।', 'ওই Profile এখনো Use করার জন্য Ready নয়।'),
  reason('business_setup_key_already_used', 'This business was already added with this request.', 'এই অনুরোধে ব্যবসাটি আগেই যোগ হয়েছে।', 'এই Request-এ Business আগেই যোগ হয়েছে।'),
  reason('locale_profile_unknown', 'Choose one of the three languages.', 'তিনটি ভাষার একটি বেছে নিন।', 'তিনটি ভাষার একটি Choose করুন।'),
  reason('timezone_unknown', 'That time zone is not known. Write it like Asia/Dhaka.', 'এই সময় অঞ্চল চেনা নয়। Asia/Dhaka-র মতো করে লিখুন।', 'এই Time Zone চেনা নয়। Asia/Dhaka-র মতো করে লিখুন।'),
  reason('location_request_invalid', 'Fill in the site, a place code, its type and the start time.', 'শাখা, জায়গার কোড, তার ধরন আর শুরুর সময় দিন।', 'Site, জায়গার Code, তার ধরন আর শুরুর সময় দিন।'),
  reason('location_code_already_used', 'This site already has a place with that code.', 'এই শাখায় ওই কোডের জায়গা আগেই আছে।', 'এই Site-এ ওই Code-এর জায়গা আগেই আছে।'),
  reason('location_custodian_not_current_member', 'The person in charge must be a current member.', 'দায়িত্বপ্রাপ্ত ব্যক্তিকে এখনকার সদস্য হতে হবে।', 'দায়িত্বপ্রাপ্ত ব্যক্তিকে এখনকার Member হতে হবে।'),
  reason('location_parent_not_in_site', 'The outer place must be in the same site.', 'বাইরের জায়গাটি একই শাখায় হতে হবে।', 'বাইরের জায়গাটি একই Site-এ হতে হবে।'),
  reason('location_site_not_active_in_tenant', 'Places can be added only to an open site.', 'শুধু খোলা শাখায় জায়গা যোগ করা যায়।', 'শুধু খোলা Site-এ জায়গা যোগ করা যায়।'),
  reason('business_lifecycle_request_invalid', 'Choose the change, give a reason, the record of the check and at least one settling record.',
         'পরিবর্তন বেছে নিন, কারণ দিন, যাচাইয়ের রেকর্ড আর অন্তত একটি মিটে যাওয়ার রেকর্ড দিন।', 'Change বেছে নিন, কারণ দিন, Check-এর Record আর অন্তত একটি মিটে যাওয়ার Record দিন।'),
  reason('business_not_in_tenant', 'That business is not here.', 'ওই ব্যবসা এখানে নেই।', 'ওই Business এখানে নেই।'),
  reason('business_version_conflict', 'Someone changed this business just now. Reload and try again.', 'এইমাত্র কেউ ব্যবসাটি বদলেছে। আবার লোড করে চেষ্টা করুন।', 'এইমাত্র কেউ Business বদলেছে। Reload করে আবার চেষ্টা করুন।'),
  reason('business_state_does_not_allow_pause', 'Only an active business can be paused.', 'শুধু চালু ব্যবসা থামানো যায়।', 'শুধু Active Business Pause করা যায়।'),
  reason('business_state_does_not_allow_resume', 'Only a paused business can be reopened.', 'শুধু থামানো ব্যবসা আবার খোলা যায়।', 'শুধু Paused Business আবার খোলা যায়।'),
  reason('business_state_does_not_allow_archive', 'This business cannot be archived now.', 'এই ব্যবসা এখন আর্কাইভ করা যাবে না।', 'এই Business এখন Archive করা যাবে না।'),
  reason('business_archive_requires_closed_sites', 'Close every site of this business first.', 'আগে এই ব্যবসার সব শাখা বন্ধ করুন।', 'আগে এই Business-এর সব Site বন্ধ করুন।'),
  reason('site_command_request_invalid', 'Some details are missing. Fill in every field.', 'কিছু তথ্য বাকি আছে। সব ঘর পূরণ করুন।', 'কিছু তথ্য বাকি আছে। সব Field পূরণ করুন।'),
  reason('site_business_not_active_in_tenant', 'A site can be opened only under an active business here.', 'এখানকার চালু ব্যবসার অধীনেই শুধু শাখা খোলা যায়।', 'এখানকার Active Business-এর অধীনেই শুধু Site খোলা যায়।'),
  reason('site_not_in_tenant', 'That site is not here.', 'ওই শাখা এখানে নেই।', 'ওই Site এখানে নেই।'),
  reason('site_state_does_not_allow_pause', 'Only an open site can be paused.', 'শুধু খোলা শাখা থামানো যায়।', 'শুধু খোলা Site Pause করা যায়।'),
  reason('site_state_does_not_allow_resume', 'Only a paused site can be reopened.', 'শুধু থামানো শাখা আবার খোলা যায়।', 'শুধু Paused Site আবার খোলা যায়।'),
  reason('site_state_does_not_allow_close', 'This site is already closed.', 'এই শাখা আগেই বন্ধ।', 'এই Site আগেই বন্ধ।'),
  reason('site_expected_version_required', 'Reload the list and try again.', 'তালিকা আবার লোড করে চেষ্টা করুন।', 'List Reload করে আবার চেষ্টা করুন।'),
  reason('site_version_conflict', 'Someone changed this site just now. Reload and try again.', 'এইমাত্র কেউ শাখাটি বদলেছে। আবার লোড করে চেষ্টা করুন।', 'এইমাত্র কেউ Site বদলেছে। Reload করে আবার চেষ্টা করুন।'),
  reason('site_close_reason_required', 'Write why the site is closing.', 'শাখা কেন বন্ধ হচ্ছে লিখুন।', 'Site কেন বন্ধ হচ্ছে লিখুন।'),
  reason('site_reconciliation_required', 'Pick at least one record showing everything is settled.', 'সব মিটে গেছে এমন অন্তত একটি রেকর্ড বেছে নিন।', 'সব মিটে গেছে এমন অন্তত একটি Record বেছে নিন।'),
  reason('idempotency_key_used_outside_command_route', 'This request was already used by another screen. Start again.',
         'এই অনুরোধ আগেই অন্য জায়গা থেকে ব্যবহার হয়েছে। আবার শুরু করুন।', 'এই Request আগেই অন্য জায়গা থেকে Use হয়েছে। আবার শুরু করুন।'),
]

# ---- slice B02-F: members (on the staff screen) and reviewer roles
B02E_ROWS += [
  ('ws.screen.roles', L, [], {}, 'Reviewer roles', 'রিভিউয়ার রোল', 'Reviewer Roles'),
  ('ws.intro.roles', G, [], {},
   'Named reviewer roles of this workspace and who has them now. Give a role to a current member; take it back with a reason. You cannot give a role to yourself.',
   'এই ওয়ার্কস্পেসের রিভিউয়ার রোলগুলো আর এখন কার কাছে কোনটি আছে। এখনকার সদস্যকে রোল দিন; কারণ লিখে ফিরিয়ে নিন। নিজেকে রোল দেওয়া যায় না।',
   'এই Workspace-এর Reviewer Role আর এখন কার কাছে কোনটি আছে। এখনকার Member-কে Role দিন; কারণ লিখে ফিরিয়ে নিন। নিজেকে Role দেওয়া যায় না।'),
  ('ws.roleKeys', H, [], {}, 'Roles', 'রোল', 'Roles'),
  op('add_member', 'Add a member', 'সদস্য যোগ করুন', 'Member যোগ করুন'),
  op('register_role_key', 'Create a reviewer role', 'রিভিউয়ার রোল তৈরি করুন', 'Reviewer Role তৈরি করুন'),
  op('assign_role', 'Give this role', 'এই রোল দিন', 'এই Role দিন'),
  op('revoke_role', 'Take this role back', 'এই রোল ফিরিয়ে নিন', 'এই Role ফিরিয়ে নিন'),
  field('reviewer_role', 'Role name', 'রোলের নাম', 'Role-এর নাম'),
  hint('reviewer_role', 'Small letters and _, e.g. stock_checker.', 'ছোট হাতের ইংরেজি অক্ষর ও _, যেমন stock_checker।', 'ছোট হাতের অক্ষর ও _, যেমন stock_checker।'),
  field('role_kind', 'Kind of role', 'রোলের ধরন', 'Role-এর ধরন'),
  field('operation', 'Last change', 'শেষ পরিবর্তন', 'শেষ Change'),
  field('holds_role', 'Has it now', 'এখন আছে', 'এখন আছে'),
  field('role_key_id', 'Role', 'রোল', 'Role'),
  field('assignment_id', 'Role record', 'রোলের রেকর্ড', 'Role Record'),
  value('REVIEWER', 'Reviewer', 'রিভিউয়ার', 'Reviewer'),
  value('ASSIGN', 'Given', 'দেওয়া হয়েছে', 'দেওয়া হয়েছে'),
  value('REVOKE', 'Taken back', 'ফিরিয়ে নেওয়া হয়েছে', 'ফিরিয়ে নেওয়া হয়েছে'),
  reason('member_request_invalid', 'Give the person and, if any, a real end time.', 'ব্যক্তি আর (থাকলে) একটি সঠিক শেষ সময় দিন।', 'ব্যক্তি আর (থাকলে) একটি সঠিক শেষ সময় দিন।'),
  reason('membership_interval_invalid', 'The end time must be later than now.', 'শেষ সময় এখনকার পরে হতে হবে।', 'শেষ সময় এখনকার পরে হতে হবে।'),
  reason('principal_not_active', 'That person is not active, so they cannot be added.', 'ওই ব্যক্তি সক্রিয় নন, তাই যোগ করা যাবে না।', 'ওই ব্যক্তি Active নন, তাই যোগ করা যাবে না।'),
  reason('member_already_current', 'That person is already a member.', 'ওই ব্যক্তি আগেই সদস্য।', 'ওই ব্যক্তি আগেই Member।'),
  reason('role_key_request_invalid', 'Write the role name with letters, digits and - _ . : / only.', 'রোলের নাম শুধু অক্ষর, সংখ্যা আর - _ . : / দিয়ে লিখুন।', 'Role-এর নাম শুধু Letter, Digit আর - _ . : / দিয়ে লিখুন।'),
  reason('role_key_already_registered', 'A role with this name already exists.', 'এই নামের রোল আগেই আছে।', 'এই নামের Role আগেই আছে।'),
  reason('role_assignment_request_invalid', 'Some details are missing. Giving needs no reason; taking back needs one.', 'কিছু তথ্য বাকি। রোল দিতে কারণ লাগে না; ফিরিয়ে নিতে কারণ লাগে।', 'কিছু তথ্য বাকি। Role দিতে কারণ লাগে না; ফিরিয়ে নিতে কারণ লাগে।'),
  reason('role_assignment_version_conflict', 'This person has or had this role already. Use their row in the list (reload first).', 'এই ব্যক্তির কাছে রোলটি আছে বা ছিল। তালিকায় তাঁর সারি থেকে করুন (আগে আবার লোড করুন)।', 'এই ব্যক্তির কাছে Role আছে বা ছিল। List-এ তাঁর Row থেকে করুন (আগে Reload করুন)।'),
  reason('role_assignment_already_current', 'This person already has this role.', 'এই ব্যক্তির কাছে রোলটি আগেই আছে।', 'এই ব্যক্তির কাছে Role আগেই আছে।'),
  reason('role_assignment_interval_invalid', 'The end time must be later than now.', 'শেষ সময় এখনকার পরে হতে হবে।', 'শেষ সময় এখনকার পরে হতে হবে।'),
  reason('role_assignee_not_current_member', 'A role can be given only to a current member.', 'শুধু এখনকার সদস্যকে রোল দেওয়া যায়।', 'শুধু এখনকার Member-কে Role দেওয়া যায়।'),
  reason('role_assignment_not_assigned', 'This person does not have this role now.', 'এই ব্যক্তির কাছে এখন রোলটি নেই।', 'এই ব্যক্তির কাছে এখন Role নেই।'),
  reason('role_key_not_registered', 'There is no role with this name. Create it first.', 'এই নামের কোনো রোল নেই। আগে তৈরি করুন।', 'এই নামের কোনো Role নেই। আগে তৈরি করুন।'),
]

# ---- slice B02-G: devices (054 EnrollDevice / RevokeDevice, UI-11)
B02E_ROWS += [
  ('ws.screen.devices', L, [], {}, 'Devices', 'ডিভাইস', 'Devices'),
  ('ws.intro.devices', G, [], {},
   'The phones and tablets enrolled for this workspace. You can add only a device of your own. Ending a lost device needs a reason; its unsent work is kept for review, and nothing is wiped from the phone.',
   'এই ওয়ার্কস্পেসে যুক্ত করা ফোন আর ট্যাবলেট। শুধু নিজের ডিভাইস যোগ করা যায়। হারানো ডিভাইস বন্ধ করতে কারণ লাগে; তার না-পাঠানো কাজ রিভিউয়ের জন্য রাখা থাকে, আর ফোন থেকে কিছু মোছা হয় না।',
   'এই Workspace-এ যুক্ত করা Phone আর Tablet। শুধু নিজের Device যোগ করা যায়। হারানো Device বন্ধ করতে কারণ লাগে; তার না-পাঠানো কাজ Review-এর জন্য রাখা থাকে, আর Phone থেকে কিছু মোছা হয় না।'),
  ('ws.deviceSelf', H, [], {}, 'Add a device of your own', 'নিজের ডিভাইস যোগ করুন', 'নিজের Device যোগ করুন'),
  op('enroll_device', 'Add my device', 'আমার ডিভাইস যোগ করুন', 'আমার Device যোগ করুন'),
  op('revoke_device', 'End this device', 'এই ডিভাইস বন্ধ করুন', 'এই Device বন্ধ করুন'),
  field('device_key', 'Device name', 'ডিভাইসের নাম', 'Device-এর নাম'),
  hint('device_key', 'Letters, digits and - _ . : / only, e.g. shop-phone-1.', 'শুধু অক্ষর, সংখ্যা আর - _ . : /, যেমন shop-phone-1।', 'শুধু Letter, Digit আর - _ . : /, যেমন shop-phone-1।'),
  field('public_key_fingerprint', 'Device fingerprint', 'ডিভাইসের ফিঙ্গারপ্রিন্ট', 'Device Fingerprint'),
  hint('public_key_fingerprint', '64 small letters a-f and digits, shown by the device when it is set up. Never a password or private key.',
       'ডিভাইস সেটআপের সময় দেখানো ৬৪টি ছোট হাতের a-f অক্ষর ও সংখ্যা। কখনো পাসওয়ার্ড বা প্রাইভেট কি নয়।',
       'Device Setup-এর সময় দেখানো ৬৪টি ছোট হাতের a-f Letter ও Digit। কখনো Password বা Private Key নয়।'),
  field('own_device', 'Your own device', 'আপনার নিজের ডিভাইস', 'আপনার নিজের Device'),
  field('fingerprint_prefix', 'Fingerprint starts with', 'ফিঙ্গারপ্রিন্টের শুরু', 'Fingerprint-এর শুরু'),
  field('device_id', 'Device', 'ডিভাইস', 'Device'),
  field('replay_epoch', 'Sync round', 'সিঙ্ক রাউন্ড', 'Sync Round'),
  field('revision_seq', 'Change number', 'পরিবর্তনের নম্বর', 'Change নম্বর'),
  field('queue_disposition', 'Unsent work', 'না-পাঠানো কাজ', 'না-পাঠানো কাজ'),
  field('remote_wipe', 'Phone wipe', 'ফোন মোছা', 'Phone মোছা'),
  field('subject_ref', 'Device', 'ডিভাইস', 'Device'),
  field('evidence_ids', 'Records', 'রেকর্ড', 'Records'),
  field('effect_refs', 'Change records', 'পরিবর্তনের রেকর্ড', 'Change Records'),
  value('PRESERVED_FOR_REVIEW', 'Kept for review', 'রিভিউয়ের জন্য রাখা আছে', 'Review-এর জন্য রাখা আছে'),
  value('NOT_CLAIMED', 'Not done (nothing is wiped)', 'করা হয়নি (কিছু মোছা হয়নি)', 'করা হয়নি (কিছু মোছা হয়নি)'),
  reason('device_request_invalid', 'Give a device name, a 64-character fingerprint and an end time later than the start.',
         'ডিভাইসের নাম, ৬৪ অক্ষরের ফিঙ্গারপ্রিন্ট আর শুরুর পরের একটি শেষ সময় দিন।', 'Device-এর নাম, ৬৪ অক্ষরের Fingerprint আর শুরুর পরের একটি শেষ সময় দিন।'),
  reason('device_revocation_reason_required', 'Write why this device is being ended.', 'ডিভাইসটি কেন বন্ধ হচ্ছে লিখুন।', 'Device-টি কেন বন্ধ হচ্ছে লিখুন।'),
  reason('device_scope_not_tenant_root', 'Devices belong to the whole workspace, not to one part of it.', 'ডিভাইস পুরো ওয়ার্কস্পেসের, কোনো এক অংশের নয়।', 'Device পুরো Workspace-এর, কোনো এক অংশের নয়।'),
  reason('device_enrollment_principal_mismatch', 'You can add only a device of your own.', 'শুধু নিজের ডিভাইস যোগ করা যায়।', 'শুধু নিজের Device যোগ করা যায়।'),
  reason('device_key_already_enrolled', 'A device with this name is already added.', 'এই নামের ডিভাইস আগেই যোগ করা আছে।', 'এই নামের Device আগেই যোগ করা আছে।'),
  reason('device_fingerprint_already_enrolled', 'A device with this fingerprint is already added.', 'এই ফিঙ্গারপ্রিন্টের ডিভাইস আগেই যোগ করা আছে।', 'এই Fingerprint-এর Device আগেই যোগ করা আছে।'),
  reason('device_not_in_tenant', 'That device is not in this workspace.', 'ওই ডিভাইস এই ওয়ার্কস্পেসে নেই।', 'ওই Device এই Workspace-এ নেই।'),
  reason('device_already_revoked', 'This device is already ended.', 'এই ডিভাইস আগেই বন্ধ করা হয়েছে।', 'এই Device আগেই বন্ধ করা হয়েছে।'),
  reason('device_not_current', 'This device is not current here.', 'এই ডিভাইস এখানে এখন চালু নেই।', 'এই Device এখানে এখন চালু নেই।'),
  reason('device_replay_epoch_unknown', 'The device reports a sync round the server does not know.', 'ডিভাইসটি এমন সিঙ্ক রাউন্ড বলছে যা সার্ভার জানে না।', 'Device-টি এমন Sync Round বলছে যা Server জানে না।'),
  reason('enrolled_device_insert_invalid', 'The device record is not valid.', 'ডিভাইসের রেকর্ড সঠিক নয়।', 'Device-এর Record সঠিক নয়।'),
  reason('enrolled_device_transition_invalid', 'This change to the device is not allowed.', 'ডিভাইসে এই পরিবর্তন করা যায় না।', 'Device-এ এই Change করা যায় না।'),
  reason('device_revision_out_of_order', 'Device changes arrived out of order. Reload and try again.', 'ডিভাইসের পরিবর্তন ক্রম ছাড়া এসেছে। আবার লোড করে চেষ্টা করুন।', 'Device-এর Change ক্রম ছাড়া এসেছে। Reload করে আবার চেষ্টা করুন।'),
]
