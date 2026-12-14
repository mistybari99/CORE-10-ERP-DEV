"""Synthetic contract fixtures. No identity, evidence, review or business rows are created."""
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from hashlib import sha256
import unittest
from uuid import UUID

import purchase as p


def uid(i):
    return str(UUID(int=i))


NOW = datetime(2027, 1, 2, tzinfo=timezone.utc)
EXPIRES = NOW + timedelta(days=10)
T, ENTITY, SITE, S, ROLE, ISSUER, ACTOR, REVIEWER, ART, DEC, RFQ, REQ, RID, ITEM, UOM, METHOD = map(uid, range(1,17))
RULE = "synthetic-test-rule"
Q = dict(supplier_id=S, scope_id=SITE, qualification=RULE, valid_to=EXPIRES.isoformat(), evidence_id=ART)
LINE = dict(line_key="Q/1", qty="4", item_id=ITEM, uom_id=UOM, unit_price="12.50")
QUOTE = dict(rfq_id=RFQ, supplier_id=S, lines=[LINE], currency="BDT", valid_to=EXPIRES.isoformat(),
             delivery_at=(NOW+timedelta(days=5)).isoformat(), evidence_id=uid(32))
ORDER = dict(supplier_id=S, lines=[LINE | dict(acquisition_class="STOCK", acceptance_method_ref=METHOD)],
             currency="BDT", approved_limit="50")
CAP = dict(purchase_request_id=REQ, supplier_ids=[S], currency="BDT", review_id=uid(44),
           lines=[dict(request_line_id=RID, qty="4", unit_price_cap="13")],
           close_at=(NOW+timedelta(days=2)).isoformat())


class Purchase(unittest.TestCase):
    def setUp(self):
        self.party = p.Supplier(T, ENTITY, SITE, S, ROLE, NOW, EXPIRES, RULE, ACTOR, ISSUER,
                                "supplier", 1, uid(94))
        self.review = p.Review(T, SITE, DEC, REVIEWER, "ApproveSupplierQualification",
                               p.digest(Q), NOW, EXPIRES, True, False)
        self.document = p.Document(T, SITE, S, ART, ISSUER, uid(17), uid(18), 1, NOW,
                                   EXPIRES, p.digest(Q), b"qualification fixture",
                                   sha256(b"qualification fixture").hexdigest(), p.PARTY, True)
        self.parent = p.Request(T, ENTITY, SITE, REQ, "BDT", EXPIRES,
                                (p.RequestLine(RID, "Q/1", ITEM, UOM, METHOD, Decimal(4)),))
        self.invite = p.Invitation(RFQ, self.parent, S, NOW+timedelta(days=2), {RID: ("4","13")})
        self.offer = replace(self.document, artifact=uid(32), subject=RFQ, pair=p.OFFER,
                             payload_hash=p.digest(QUOTE), content=b"quote fixture",
                             sha256=sha256(b"quote fixture").hexdigest())
        self.review = replace(self.review, evidence_pin=p.document_pin(self.document),
                              source_pin=p.role_pin(self.party))
        self.money = replace(self.review, action="RecordSupplierQuote", payload_hash=p.digest(QUOTE),
                             source_pin=p.invitation_pin(self.invite),
                             amount="50", currency="BDT", evidence_pin=p.document_pin(self.offer))
        self.valid = p.Qualification(T, S, SITE, RULE, NOW, EXPIRES, "ACTIVE", 1)

    def qualify(self, **change):
        args = dict(party=self.party, document=self.document, review=self.review,
                    wire=Q | {"review_id": DEC}, now=NOW, history=[])
        return p.qualify(**(args | change))

    def test_exact_35(self):
        self.assertEqual(self.qualify(), Q)
        for change in ({"wire": Q}, {"wire": Q | {"review_id": DEC, "state": "ACTIVE"}},
                       {"wire": Q | {"review_id": uid(22)}}, {"now": EXPIRES},
                       {"party": replace(self.party, role_end=NOW)},
                       {"party": replace(self.party, supplier=uid(21))},
                       {"party": replace(self.party, scope=uid(99))}):
            with self.subTest(keys=list(change)), self.assertRaises(ValueError):
                self.qualify(**change)

    def test_independent_review(self):
        for change in (dict(reviewer=ACTOR), dict(reviewer=ISSUER), dict(action="PublishRFQ"),
                       dict(payload_hash=p.digest(Q | {"review_id": DEC})), dict(valid_to=NOW),
                       dict(current=False), dict(used=True), dict(tenant=uid(55)), dict(amount="1")):
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.qualify(review=replace(self.review, **change))

    def test_role_and_review_provenance(self):
        for change in [dict(role_key="customer"), dict(role_version=0), dict(role_version=True),
                       dict(role=uid(92)), dict(role_version=2), dict(role_receipt=uid(93))]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.qualify(party=replace(self.party, **change))
        for change in [dict(source_pin=None), dict(source_pin="f"*64)]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.qualify(review=replace(self.review, **change))

    def test_issuer_and_provenance(self):
        for change in (dict(version=0),dict(issuer=uid(50)),dict(artifact=uid(52)),dict(subject=RFQ),
                       dict(actual_at=EXPIRES),dict(scope=uid(25)),dict(receipt=None),dict(verified=False),
                       dict(pair=p.OFFER),dict(content=b"edited"),dict(payload_hash="a"*64),dict(valid_to=NOW)):
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.qualify(document=replace(self.document, **change))

    def test_current_restriction_wins(self):
        restricted = replace(self.valid, state="RESTRICTED", revision=2)
        for facts in ([],[restricted,self.valid],[self.valid,restricted],[self.valid,self.valid],
                      [self.valid,replace(restricted,valid_to=NOW+timedelta(days=1))],
                      [replace(self.valid,valid_to=NOW)], [replace(self.valid,rule="other")]):
            with self.assertRaises(ValueError):
                p.eligible(self.party,facts,NOW+timedelta(days=2))

    def test_qualification_cannot_override_live_decision(self):
        restricted = replace(self.valid,state="RESTRICTED",revision=2)
        for existing in ([restricted], [self.valid], [self.valid,restricted], None):
            with self.subTest(existing=existing), self.assertRaises(ValueError):
                self.qualify(history=existing)
        self.assertEqual(self.qualify(history=[replace(restricted,scope=uid(99))]),Q)
        self.assertEqual(self.qualify(history=[replace(restricted,valid_from=NOW-timedelta(days=1),
                                                     valid_to=NOW)]),Q)

    def test_equal_cost_substitution(self):
        basis = replace(self.money, action="AuthorizePurchase", payload_hash=p.digest(ORDER))
        budget = p.Headroom(T,ENTITY,REQ,uid(72),"BDT",Decimal(50),EXPIRES,False)
        offer = self.quote()
        basis = replace(basis,source_pin=p.purchase_pin(offer,budget.commitment))
        self.assertEqual(p.purchase(ORDER,p.ORDER,self.invite,self.party,[self.valid],
                                    offer,basis,budget,NOW), (REQ,uid(72),"50"))
        for change in (dict(budget=replace(budget,commitment=uid(78))),
                       dict(offer=replace(offer,source=uid(79))),
                       dict(offer=replace(offer,document="f"*64)),
                       dict(offer=replace(offer,decision=uid(80))),
                       dict(offer=replace(offer,delivery=NOW+timedelta(days=4))),
                       dict(invite=replace(self.invite,caps={RID: ("4","14")}))):
            args = dict(offer=offer,invite=self.invite,budget=budget)
            with self.subTest(keys=list(change)), self.assertRaises(ValueError):
                p.purchase(ORDER,p.ORDER,party=self.party,facts=[self.valid],
                           review=basis,now=NOW,**(args | change))

    def test_invitation_changed_after_quote_review(self):
        for invite in (replace(self.invite, parent=replace(self.parent,id=uid(85))),
                       replace(self.invite, caps={RID: ("4","15")}),
                       replace(self.invite, parent=replace(self.parent,lines=(
                           replace(self.parent.lines[0],method=uid(88)),)))):
            with self.subTest(invite=invite.id), self.assertRaises(ValueError):
                self.quote(invite=invite)

    def test_drift_between_review_and_use(self):
        for change in (dict(version=2), dict(receipt=uid(91)), dict(origin=uid(92)),
                       dict(content=b"other",sha256=sha256(b"other").hexdigest())):
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.qualify(document=replace(self.document, **change))
            with self.subTest(offer=change), self.assertRaises(ValueError):
                self.quote(document=replace(self.offer, **change))

    def test_offer_cannot_move_to_another_request(self):
        approved = replace(self.money, action="AuthorizePurchase", payload_hash=p.digest(ORDER),
                           source_pin=p.purchase_pin(self.quote(),uid(72)))
        different = replace(self.invite, parent=replace(self.parent, id=uid(69)))
        budget = p.Headroom(T, ENTITY, uid(69), uid(72), "BDT", Decimal(50), EXPIRES, False)
        with self.assertRaises(ValueError):
            p.purchase(ORDER,p.ORDER,different,self.party,[self.valid],self.quote(),approved,budget,NOW)

    def test_reviewed_rfq(self):
        review = replace(self.money, action="PublishRFQ", decision=CAP["review_id"], amount="52",
                         source_pin=p.request_pin(self.parent),
                         payload_hash=p.digest({k:v for k,v in CAP.items() if k!="review_id"}))
        self.assertEqual(p.rfq(CAP,self.parent,self.party,[self.valid],review,NOW), {RID: ("4","13")})
        with self.assertRaises(ValueError):
            other = replace(self.parent,lines=(replace(self.parent.lines[0],item=uid(90)),))
            p.rfq(CAP,other,self.party,[self.valid],review,NOW)
        for change in (dict(supplier_ids=[S,S]),dict(supplier_ids=[]),dict(currency="USD"),
                       dict(close_at=NOW.isoformat()),dict(lines=CAP["lines"]*2),
                       dict(lines=[CAP["lines"][0] | {"qty":"5"}])):
            with self.assertRaises(ValueError):
                p.rfq(CAP | change,self.parent,self.party,[self.valid],review,NOW)

    def quote(self, **change):
        args = dict(wire=QUOTE, invite=self.invite, party=self.party, facts=[self.valid],
                    document=self.offer, review=self.money, now=NOW)
        return p.quote(**(args | change))

    def test_offer(self):
        self.assertEqual(dict(self.quote().lines), {RID: ("4","12.50")})
        for change in (dict(invite=replace(self.invite, supplier=uid(50))),dict(facts=[]),
                       dict(now=self.invite.close_at),dict(wire=QUOTE | {"currency":"USD"}),
                       dict(wire=QUOTE | {"review_id":DEC}),dict(review=replace(self.money,amount="50.0")),
                       dict(review=replace(self.money,currency="USD")),dict(review=None)):
            with self.subTest(keys=list(change)), self.assertRaises(ValueError):
                self.quote(**change)
        for edit in (dict(uom_id=uid(50)),dict(item_id=uid(51)),dict(line_key="other"),dict(unit_price="14"),
                     dict(qty="5"),dict(qty="04"),dict(service_ref=ITEM),dict(unit_price="1.0000001")):
            wire = QUOTE | {"lines":[LINE | edit]}
            document = replace(self.offer,payload_hash=p.digest(wire))
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                self.quote(wire=wire,document=document,review=replace(self.money,
                           payload_hash=p.digest(wire),evidence_pin=p.document_pin(document)))

    def test_selected_purchase(self):
        basis = replace(self.money, action="AuthorizePurchase", payload_hash=p.digest(ORDER),
                        source_pin=p.purchase_pin(self.quote(),uid(72)))
        commitment = p.Headroom(T,ENTITY,REQ,uid(72),"BDT",Decimal(50),EXPIRES,False)
        def check(wire=ORDER, budget=commitment, version=p.ORDER, **kw):
            return p.purchase(wire,version,self.invite,self.party,[self.valid],self.quote(),
                              basis,budget,NOW,**kw)
        self.assertEqual(check(), (REQ,uid(72),"50"))
        for change in (dict(request=uid(57)),dict(remaining=Decimal("49.99")),dict(valid_to=NOW),
                       dict(entity=uid(21)),dict(currency="USD"),dict(used=True)):
            with self.assertRaises(ValueError):
                check(budget=replace(commitment,**change))
        with self.assertRaises(ValueError):
            check(version="0.20r-project-spend-design-candidate")
        for edit in (dict(acquisition_class="SERVICE"),dict(acceptance_method_ref=uid(59)),
                     dict(unit_price="12.51"),dict(qty="3"),dict(item_id=uid(60))):
            with self.assertRaises(ValueError):
                check(wire=ORDER | {"lines":[ORDER["lines"][0] | edit]})


if __name__ == "__main__":
    unittest.main(verbosity=2)
