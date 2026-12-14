"""M003 isolated contract checks. No artifact registration, grant or business write.

Only wire is client input. Frozen facts represent mandatory lookups by the
owner of each source. They are scenarios, never a substitute for native proof.
"""
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal, localcontext
from hashlib import sha256
import json
import re

PARTY = ("SUPPLIER_QUALIFICATION_DOCUMENT", "PARTY")  # proposed, not admitted
OFFER = ("SUPPLIER_QUOTE_DOCUMENT", "RFQ")
ORDER = "0.1-cp0024-r2-design-authorizepurchase"


@dataclass(frozen=True)
class Supplier:
    tenant: str
    entity: str
    scope: str
    supplier: str
    role: str
    role_start: datetime
    role_end: datetime
    rule: str
    actor: str
    issuer: str
    role_key: str
    role_version: int
    role_receipt: str


@dataclass(frozen=True)
class Document:
    tenant: str
    scope: str
    subject: str
    artifact: str
    issuer: str
    receipt: str
    origin: str
    version: int
    actual_at: datetime
    valid_to: datetime
    payload_hash: str
    content: bytes
    sha256: str
    pair: tuple
    verified: bool


@dataclass(frozen=True)
class Review:
    tenant: str
    scope: str
    decision: str
    reviewer: str
    action: str
    payload_hash: str
    valid_from: datetime
    valid_to: datetime
    current: bool
    used: bool
    amount: str | None = None
    currency: str | None = None
    evidence_pin: str | None = None
    source_pin: str | None = None


@dataclass(frozen=True)
class Qualification:
    tenant: str
    supplier: str
    scope: str
    rule: str
    valid_from: datetime
    valid_to: datetime
    state: str
    revision: int


@dataclass(frozen=True)
class RequestLine:
    id: str
    key: str
    item: str
    unit: str
    method: str
    remaining: Decimal


@dataclass(frozen=True)
class Request:
    tenant: str
    entity: str
    scope: str
    id: str
    currency: str
    needed_at: datetime
    lines: tuple[RequestLine, ...]


@dataclass(frozen=True)
class Invitation:
    id: str
    parent: Request
    supplier: str
    close_at: datetime
    caps: dict


@dataclass(frozen=True)
class Headroom:
    tenant: str
    entity: str
    request: str
    commitment: str
    currency: str
    remaining: Decimal
    valid_to: datetime
    used: bool


def digest(value):
    # Comparison fixture only. The native review digest is owned by 041/056.
    return sha256(json.dumps(value, sort_keys=True, separators=(",", ":"),
                             ensure_ascii=False, allow_nan=False).encode()).hexdigest()


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def fields(value, keys):
    require(type(value) is dict and value.keys() == set(keys.split()), "fields")


def ids(*values):
    for value in values:
        require(isinstance(value, str) and re.fullmatch(
            r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", value), "identity")


def instant(text):
    require(isinstance(text, str) and re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-5][0-9]:[0-5][0-9](?:\.[0-9]{1,6})?(?:Z|[+-][0-9]{2}:[0-5][0-9])",
        text), "finite offset timestamp")
    return datetime.fromisoformat(text)


def number(text, scale):
    require(isinstance(text, str) and len(text) <= (40 if scale == 12 else 36)
            and re.fullmatch(rf"(0|[1-9][0-9]*)(\.[0-9]{{1,{scale}}})?", text), "decimal")
    value = Decimal(text)
    require(0 < value < 10 ** (38-scale), "storage precision")
    return value


def total(prices):
    # 38 x 38 digits plus up to 1000 line extensions. No implicit Decimal rounding.
    with localcontext() as ctx:
        ctx.prec = 80
        amount = sum(number(q,12) * number(price,8) for q, price in prices.values())
        text = format(amount.normalize(), "f")
        require(re.fullmatch(r"[0-9]{1,18}(\.[0-9]{1,6})?", text), "approval precision")
        return text


def current(party, now):
    ids(party.tenant, party.entity, party.scope, party.supplier, party.actor, party.issuer, party.role)
    ids(party.role_receipt)
    require(party.role_key == "supplier" and type(party.role_version) is int
            and party.role_version > 0, "wrong party role")
    require(party.role_start <= now < party.role_end, "supplier role")
    require(party.actor != party.issuer, "issuer independence")


def evidence(doc, party, wire, pair, subject, now):
    require(isinstance(doc, Document) and doc.verified is True, "unverified evidence")
    ids(doc.issuer, doc.receipt, doc.origin, doc.artifact, doc.subject)
    require((doc.pair, doc.tenant, doc.scope, doc.subject, doc.issuer, doc.artifact)
            == (pair, party.tenant, party.scope, subject, party.issuer, wire["evidence_id"]), "provenance")
    require(type(doc.version) is int and doc.version > 0 and doc.actual_at <= now < doc.valid_to,
            "source revision")
    require(type(doc.content) is bytes and doc.content and sha256(doc.content).hexdigest() == doc.sha256
            and doc.payload_hash == digest(wire), "document or signed facts changed")


def document_pin(doc):
    """Separate server-side review link. Keep /35's five intent fields unchanged."""
    return digest([doc.tenant, doc.scope, doc.pair, doc.subject, doc.artifact, doc.issuer,
                   doc.receipt, doc.origin, doc.version, doc.actual_at.isoformat(),
                   doc.valid_to.isoformat(), doc.sha256, doc.payload_hash])


def independent(review, party, action, payload, now, amount=None, currency=None):
    require(isinstance(review, Review), "missing review")
    ids(review.decision, review.reviewer)
    require((review.tenant, review.scope, review.action) == (party.tenant, party.scope, action)
            and review.reviewer not in (party.actor, party.issuer) and review.current is True
            and review.used is False and review.valid_from <= now < review.valid_to, "independent review")
    require(review.payload_hash == digest(payload)
            and (review.amount, review.currency) == (amount, currency), "approval basis")


def decisions(party, facts, now):
    require(isinstance(facts, (list, tuple)) and all(isinstance(q, Qualification) for q in facts),
            "qualification history unavailable")
    return [q for q in facts if (q.tenant,q.scope,q.supplier,q.rule) ==
            (party.tenant,party.scope,party.supplier,party.rule) and q.valid_from <= now]


def role_pin(party):
    return digest([party.tenant, party.supplier, party.scope, party.role, party.role_key,
                   party.role_version, party.role_receipt, party.role_start.isoformat(),
                   party.role_end.isoformat()])


def qualify(wire, party, document, review, now, history):
    fields(wire, "supplier_id scope_id qualification valid_to evidence_id review_id")
    current(party, now)
    require(isinstance(wire["qualification"], str)
            and re.fullmatch(r"[A-Za-z0-9_.:/-]{1,160}", wire["qualification"])
            and (wire["supplier_id"], wire["scope_id"], wire["qualification"])
            == (party.supplier, party.scope, party.rule), "qualification scope")
    intent = {k:v for k,v in wire.items() if k != "review_id"}
    evidence(document, party, intent, PARTY, party.supplier, now)
    # Initial qualification only. Supersession and lifting restrictions need
    # their own approved transition, never an additional concurrent decision.
    require(not any(now < q.valid_to for q in decisions(party, history, now)), "existing qualification")
    require(now < instant(wire["valid_to"]) <= min(document.valid_to,party.role_end), "expiry")
    independent(review, party, "ApproveSupplierQualification", intent, now)
    require(review.evidence_pin == document_pin(document), "qualification evidence changed")
    require(review.source_pin == role_pin(party), "supplier role changed")
    require(review.decision == wire["review_id"], "wrong decision")
    return intent


def eligible(party, facts, now):
    current(party, now)
    history = decisions(party, facts, now)
    matches = [q for q in history if now < q.valid_to]
    require(not any(q.state == "RESTRICTED" for q in matches), "restriction")
    require(len(matches) == 1 and matches[0].state == "ACTIVE" and matches[0].revision > 0,
            "no unambiguous current qualification")
    # Expiry of a newer decision does not reinstate a superseded grant.
    require(all(q is matches[0] or q.revision < matches[0].revision for q in history),
            "superseded qualification")


def request_pin(parent):
    # Available quantity is checked live, separately from immutable lineage.
    return digest([parent.tenant, parent.entity, parent.scope, parent.id, parent.currency,
                   parent.needed_at.isoformat(),
                   [(x.id, x.key, x.item, x.unit, x.method) for x in parent.lines]])


def invitation_pin(invite):
    return digest([request_pin(invite.parent), invite.id, invite.supplier,
                   invite.close_at.isoformat(), sorted(invite.caps.items())])


def source(parent, party, currency, now):
    require(isinstance(parent, Request) and (parent.tenant,parent.entity,parent.scope,parent.currency)
            == (party.tenant,party.entity,party.scope,currency) and parent.needed_at > now
            and isinstance(currency, str) and re.fullmatch("[A-Z]{3}", currency), "request scope")
    ids(parent.id)
    require(len({x.key for x in parent.lines}) == len({x.id for x in parent.lines}) == len(parent.lines),
            "ambiguous source lines")
    for x in parent.lines:
        ids(x.id, x.item, x.unit, x.method)


def rfq(wire, parent, party, facts, review, now):
    """D35-5 subset with one qualified invitee. No RFQ is persisted."""
    fields(wire, "purchase_request_id supplier_ids lines close_at currency review_id")
    source(parent, party, wire["currency"], now)
    eligible(party, facts, now)
    require(wire["purchase_request_id"] == parent.id and wire["supplier_ids"] == [party.supplier]
            and now < instant(wire["close_at"]) <= parent.needed_at, "RFQ")
    require(isinstance(wire["lines"],list) and 1 <= len(wire["lines"]) <= 1000, "RFQ lines")
    requests = {x.id:x for x in parent.lines}
    caps = {}
    for line in wire["lines"]:
        fields(line, "request_line_id qty unit_price_cap")
        rid = line["request_line_id"]
        ids(rid)
        require(rid in requests and rid not in caps and number(line["qty"],12) <= requests[rid].remaining,
                "RFQ quantity")
        number(line["unit_price_cap"],6)
        caps[rid] = (line["qty"], line["unit_price_cap"])
    independent(review, party, "PublishRFQ", {k:v for k,v in wire.items() if k != "review_id"},
                now, total(caps), parent.currency)
    require(review.decision == wire["review_id"] and review.source_pin == request_pin(parent),
            "RFQ decision")
    return caps


def prices(lines, invite, classified=False):
    require(isinstance(lines,list) and 1 <= len(lines) <= 1000, "lines")
    by_key = {x.key:x for x in invite.parent.lines}
    result = {}
    for line in lines:
        fields(line, "line_key qty item_id uom_id unit_price" +
               (" acquisition_class acceptance_method_ref" if classified else ""))
        key = line["line_key"]
        require(isinstance(key,str) and re.fullmatch("[A-Za-z0-9_.:/-]{1,160}",key)
                and key in by_key, "source key")
        ref = by_key[key]
        require(ref.id in invite.caps and ref.id not in result
                and (line["item_id"],line["uom_id"]) == (ref.item,ref.unit), "line reference")
        if classified:
            require(line["acquisition_class"] == "STOCK" and line["acceptance_method_ref"] == ref.method,
                    "classified line method")
        qty, price = line["qty"], line["unit_price"]
        qmax, pmax = invite.caps[ref.id]
        require(number(qty,12) <= min(ref.remaining,number(qmax,12))
                and number(price,8) <= number(pmax,6), "cap")
        result[ref.id] = (qty,price)
    return result


@dataclass(frozen=True)
class Offer:
    rfq: str
    request: str
    entity: str
    tenant: str
    scope: str
    currency: str
    supplier: str
    source: str
    expires: datetime
    lines: tuple
    invitation: str
    document: str
    decision: str
    delivery: datetime


def purchase_pin(offer, commitment):
    # Keep the selected wire unchanged. The approver must see which approved
    # quote and commitment back that exact amount, even for identical prices.
    return digest([ORDER, offer.invitation, offer.source, offer.document, offer.decision,
                   offer.expires.isoformat(), offer.delivery.isoformat(), offer.lines, commitment])


def quote(wire, invite, party, facts, document, review, now):
    fields(wire, "rfq_id supplier_id lines currency valid_to delivery_at evidence_id")
    require(isinstance(invite, Invitation), "no published RFQ")
    source(invite.parent,party,wire["currency"],now)
    eligible(party,facts,now)
    require(invite.id == wire["rfq_id"] and party.supplier == invite.supplier == wire["supplier_id"]
            and now < invite.close_at <= invite.parent.needed_at, "not invited or closed")
    evidence(document,party,wire,OFFER,invite.id,now)
    expires = instant(wire["valid_to"])
    delivery = instant(wire["delivery_at"])
    require(now < expires <= document.valid_to and now < delivery <= invite.parent.needed_at,
            "offer time")
    original = prices(wire["lines"],invite)
    independent(review,party,"RecordSupplierQuote",wire,now,total(original),wire["currency"])
    require(review.evidence_pin == document_pin(document) and review.source_pin == invitation_pin(invite),
            "quote evidence or invitation changed")
    return Offer(invite.id, invite.parent.id, party.entity, party.tenant, party.scope, wire["currency"],
                 party.supplier, document.origin, expires, tuple(sorted(original.items())),
                 review.source_pin, review.evidence_pin, review.decision, delivery)


def purchase(wire, version, invite, party, facts, offer, review, budget, now):
    """Selected C23 stock projection, no order, reservation or consumption."""
    require(version == ORDER and isinstance(invite, Invitation), "unresolved classified route")
    fields(wire, "supplier_id lines currency approved_limit")
    parent = invite.parent
    source(parent,party,wire["currency"],now)
    eligible(party,facts,now)
    require(isinstance(offer,Offer) and offer.rfq == invite.id and now < offer.expires
            and offer.invitation == invitation_pin(invite) and now < offer.delivery <= parent.needed_at
            and (offer.request,offer.entity,offer.tenant,offer.scope,offer.currency) ==
            (parent.id,parent.entity,parent.tenant,parent.scope,parent.currency)
            and wire["supplier_id"] == invite.supplier == offer.supplier == party.supplier, "offer")
    items = prices(wire["lines"],invite,classified=True)
    amount = total(items)
    require(tuple(sorted(items.items())) == offer.lines and wire["approved_limit"] == amount, "changed offer")
    independent(review,party,"AuthorizePurchase",wire,now,amount,parent.currency)
    require(isinstance(budget,Headroom) and budget.used is False and now < budget.valid_to
            and (budget.tenant,budget.entity,budget.request,budget.currency)
            == (party.tenant,party.entity,parent.id,parent.currency)
            and budget.remaining >= Decimal(amount), "unqualified commitment")
    ids(budget.commitment)
    require(review.source_pin == purchase_pin(offer, budget.commitment), "purchase source changed")
    return parent.id, budget.commitment, amount
