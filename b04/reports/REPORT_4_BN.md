# B04 প্রি-বিল্ড — রিপোর্ট ৪ (নির্দেশ CR-OWNER-SYNTHETIC-COMPLETE-20261211-এর ফল)

আপনার ২০২৬-১২-১১ তারিখের নির্দেশ (একই নির্দেশ দুবার এসেছে; একটি নির্দেশ হিসেবেই ধরা হয়েছে) অনুযায়ী কাজ এই জায়গায় থেমেছে।
থামার কারণ: **বাকি প্রতিটি কমান্ড এমন কিছুর জন্য আটকে আছে যা আমি নিজে ঠিক করতে পারি না।** সেগুলো হলো MC04-এর রায়,
পরের প্যাকেজ, বা আসল (REAL) কিছু। MC04-এর চূড়ান্ত রায়
(`CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11`) প্রতিটি স্লাইস শেষে Drive-এ খোঁজা হয়েছে। শেষবার খোঁজার সময়ও
সেটি সেখানে ছিল না। তাই নিচে একটি একত্রিত MC04 প্রম্পট দেওয়া হলো।

## এক নজরে
- **ধাপ ১ (sync):** canonical-এর সর্বশেষ commit `565850d` (B03-এর 065/066 সহ), এক দিকে আনা হয়েছে। এটাই এখনো সর্বশেষ;
  আজ আবার মিলিয়ে দেখা হয়েছে। B04-এর মাইগ্রেশন নম্বর এখন 067–078 (সাময়িক; চূড়ান্ত নম্বর দেবেন Lead)। সব টেস্ট আবার চলেছে: PASS।
- **ধাপ ২ (writer):** S11-এ চারটি কমান্ডের আসল writer তৈরি হয়েছে। সব ডাটা নকল (synthetic):
  - PublishBudget (বাজেট প্রকাশ), PublishCreditPolicy (ক্রেডিট নীতি): commit `2cc0c91`;
  - ReserveHeadroom (বাজেট থেকে টাকা আলাদা করে রাখা), ReleaseCommitment (রাখা টাকা ছেড়ে দেওয়া): commit `5f747b1`।
  - প্রতিটিতে আগে টেস্ট লাল (ব্যর্থ), তারপর সবুজ। তারপর পুরো টেস্ট চালিয়ে PASS, তারপর push।
  - পরীক্ষিত বিষয়: অনুমোদন ছাড়া টাকা আলাদা করা যায় না; বাজেটের বেশি চাওয়া যায় না; একই অনুরোধ দুবার এলে একবারই কাজ হয়;
    দুজন একসাথে শেষ টাকা চাইলে একজনই পায়; মাঝপথে ভুল হলে কিছুই থাকে না।
- **S7 (কেনাকাটা):** বাকি তিনটি কমান্ড পরীক্ষা করা হয়েছে (RecordPurchaseRequest, PublishRFQ, AuthorizePurchase)। কোনো মান
  নিজে থেকে বানানো ছাড়া এগুলোর writer লেখা যায় না। তাই এখন প্রতিটিতে আসল বাধার নাম লেখা আছে (D-34)।
  শুধু বার্তা বদলেছে; টেবিল একই আছে। S7 টেস্ট সবুজ। পুরো টেস্ট: PASS (exit 0, ১৬ মিনিট ৫১ সেকেন্ড; B04-এর ১২টি আর B03-এর ১০টি স্যুটই পাস; `validate` True; FK মোট 0/1379)।
- **হাতে দেওয়ার প্যাচ:** প্রতিটি স্লাইসের শেয়ার্ড-ফাইল প্যাচ `b04/handoff/<slice>/`-এ আছে। শেয়ার্ড ফাইল সরাসরি commit করা হয়নি।
  S11-এর প্যাচে এবার B03-এর একটি টেস্টের প্যাচও আছে (`b03-s1-test.patch`)।
- কোনো PR, merge, CI, hosted কাজ, credential বা আসল ডাটা ব্যবহার হয়নি।

## ৭৯টি কমান্ডের অবস্থা
| অবস্থা | সংখ্যা | কী দরকার |
|---|---|---|
| তৈরি (synthetic writer) | 4 | — (S11) |
| পরের প্যাকেজের জন্য অপেক্ষা (B05/B06/B07) | 18 | সেই প্যাকেজ তৈরি হলে (Q-4)। রোডম্যাপের ক্রম; MC04-এর কিছু করার নেই |
| পোস্টিং পথ (জার্নাল, সময়কাল, খাতা) | 17 | MC04: প্রশ্ন ১ |
| প্রমাণ-নথি (evidence) তৈরিকারক C/299 | 11 | MC04: প্রশ্ন ২ |
| স্টক আসার পথ নেই | 9 | প্রশ্ন ২-এর পরে (মাল গ্রহণের প্রমাণ) |
| লট শাখা (C029) | 9 | MC04: প্রশ্ন ৩ |
| Master-এর held contract | 5 | MC04: প্রশ্ন ৪ |
| S7 Master-এর ফাঁক | 3 | MC04: প্রশ্ন ৫ |
| টেন্ডার মেলানো | 2 | পোস্টিং পথ খুললে (প্রশ্ন ১) |
| আসল প্রোভাইডার (REAL-ONLY R3/R4) | 1 | Operational Activation (RecordVerifiedCapture) |

মোট ৭৯। আসল সময়সূচি (R6) লাগে এমন অংশও HELD আছে: যেমন বাজেট-কমিটমেন্ট নিজে থেকে মেয়াদ শেষ হওয়া।

## আপনার কাছ থেকে কিছু লাগবে না
সব প্রশ্ন MC04-এর জন্য। নিচের প্রম্পটটি MC04-কে দিলেই হবে।

## একত্রিত MC04 প্রম্পট (কপি করে দিন)

```
MC04: B04 pre-build (b04/workspace @ HEAD) under CR-OWNER-SYNTHETIC-COMPLETE-20261211. 4 of 79 B04 commands have synthetic writers
(S11). Every other command is HELD with an exact reason. Please rule in CORE10_MC04_FINAL_VERIFICATION_B03EXIT_B04_2026-12-11:

1. Posting route (17 commands: PostJournal, ReverseJournal, PublishChartOfAccounts, ClosePeriod, ReopenPeriod, RecognizeReceivable,
   AllocateOpenItem, ReverseTenderAllocation and the 9 POSTING_NOT_ADMITTED commands). Is it BUILD-NOW on synthetic data? If yes, give:
   (a) DefineFiscalPeriod: its final identifier, and its storage for revision, effective_from and review (fin.fiscal_period has none of
       them), and whether native rows drop the synthetic_marker_id binding of Q-1(a);
   (b) CHART_OF_ACCOUNTS: the K-3 to extend pol.valid_definition_family (B03 065), and the C/299 RULE_DEFINITION pair route (ruling §5.3);
   (c) the private api._post_native_journal contract, and the FIN_JOURNAL effect kind K-3 on 058;
   (d) the independent accountant review (C025, C045) is R1: confirm SYNTHETIC_ACCEPTANCE with a synthetic reviewer.
2. C/299 RegisterEvidenceArtifact is HELD in 058 (D-14). 11 commands depend on it directly (7 EVIDENCE_PRODUCER_HELD, PublishFXRate,
   3 cash custody), and the 9 STOCK commands through RecordReceiptEvidence. Which evidence kinds may be registered with synthetic
   evidence (R5 stays REAL-ONLY for real documents)? Which FX source counts as synthetic for PublishFXRate (R7)?
3. Lot branch C029: TR-01..TR-08 status. Can the 9 LOT_BRANCH_HELD commands be built now?
4. Held contracts with no route (A5): CloseRecall, ExtendRecallScope, RecordRecallDisposition, RecognizeSupplierCreditNote, and
   DefineConsolidationPerimeter (WF-GROUP / DEF-B02-01). Admit, or keep them held?
5. S7 Master gaps (D-34): (a) RecordPurchaseRequest has no storage for its lines, needed_at or reason, and every demand_ref kind
   belongs to B05/B06/B07; (b) AuthorizePurchase must write purchase_order.entity_id and purchase_line.description (both NOT NULL),
   and its request has neither. Give a Master correction, or keep them HELD.
6. Confirm D-33: (a) the typed native-effect receipt branch CR-B04-NATIVE-EFFECT/v1 in b01_receipt_evidence, with exact
   effect_refs to the occurrence's slots; (b) the K-3 replacing ops.guard_b03_effect_insert for TRE_COMMITMENT only; (c) opening the
   effect_binding.commitment_event_id FK (C1).
7. Earlier open items: D-27 (forward edges beyond the 16, mapping to gate keys), D-29 (B07 forecast_version in schema sim vs the B02
   K-3 G-object rule).
REAL-ONLY that stay held until Operational Activation: RecordVerifiedCapture (R3/R4 provider); commitment EXPIRE schedule (R6).
```

## যাচাই (কোনটা প্রমাণিত, কোনটা নয়)
- প্রমাণিত (স্থানীয়, নকল ডাটা, নিক্ষেপযোগ্য PostgreSQL): উপরের সব PASS ফল। প্রমাণগুলো `b04/reports/STATUS.md` আর
  `b04/handoff/*/NOTES.md`-এ আছে।
- প্রমাণিত নয়: canonical-এ CI, hosted পরিবেশ। এগুলো Lead-এর কাজ, আর B04 admission-এর পরে।
