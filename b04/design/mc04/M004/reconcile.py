"""M004 offline reconciliation of one approved PO line in its original unit.

Inputs are isolated test observations, never a public command, grant, evidence
issuer, receipt or posting. Only the stock-only C24 request is a wire object.
"""
from dataclasses import asdict, astuple, dataclass
from datetime import datetime
import hashlib
import json
import re
from threading import Lock
from uuid import UUID


class Refused(ValueError):
    """The observations do not support this reconciliation."""


def require(condition, reason):
    if not condition:
        raise Refused(reason)


def _uuid(value):
    try:
        require(isinstance(value, str) and str(UUID(value)) == value, "identifier")
    except (ValueError, AttributeError):
        raise Refused("identifier") from None


def _units(value, scale):
    # No floats, implicit exponent, context rounding, or PostgreSQL scale coercion.
    require(type(value) is str and len(value) <= 40 and
            re.fullmatch(r"(0|[1-9][0-9]*)(?:\.[0-9]+)?", value), "decimal")
    whole, _, fraction = value.partition(".")
    require(len(whole) <= 38 - scale and len(fraction) <= scale, "precision")
    return int(whole + fraction.ljust(scale, "0"))


def _text(units, scale=12):
    whole, remainder = divmod(units, 10**scale)
    return f"{whole}.{remainder:0{scale}d}".rstrip("0").rstrip(".")


def _qty(value):
    result = _units(value, 12)
    require(result > 0, "positive quantity required")
    return result


def _amount(quantity, price):
    amount, residual = divmod(quantity * price, 10**12)
    require(not residual and amount < 10**38, "unrepresentable value")
    return amount


@dataclass(frozen=True)
class Scope:
    tenant: str
    entity: str
    site: str
    location: str
    supplier: str
    po: str
    po_line: str
    item: str
    uom: str
    variant: str | None = None


@dataclass(frozen=True)
class Line:
    scope: Scope
    version: int
    ordered: str
    unit_price: str
    tracking: str
    currency: str
    tracking_version: str


@dataclass(frozen=True)
class Delivery:
    """Independent, resolved source facts. None of these attestations comes from the request."""
    scope: Scope
    version: int
    artifact: str
    occurrence: str
    docket_line: str
    measured: str
    actual_at: str
    lot: str
    inspected: bool
    expired: bool
    tracking_version: str
    quality_hold: bool
    recalled: bool
    condition: str
    serials: tuple[str, ...]
    verified: bool
    reviewed: bool
    title_confirmed: bool
    kind: str
    subject: str
    subject_id: str
    certified_unit_cost: str | None

    @property
    def eligible(self):
        return self.condition == "GOOD" and self.inspected and not self.quality_hold


@dataclass(frozen=True)
class Invoice:
    invoice_line: str
    billed: str
    unit_price: str
    delivery_key: str
    scope: Scope
    currency: str


@dataclass(frozen=True)
class Reverse:
    original: str


@dataclass(frozen=True)
class Totals:
    open_qty: str
    accepted: str
    quarantined: str
    matched: str
    disputed: str
    accepted_value: str | None
    matched_value: str


@dataclass(frozen=True)
class Observation:
    key: str
    fact: Delivery | Invoice | Reverse
    totals: Totals


def stock_request(fact):
    """Materialize the bounded stock-only comparison, never a mixed-order fallback."""
    line = dict(po_line_id=fact.scope.po_line, qty_received=fact.measured,
                uom_id=fact.scope.uom, location_id=fact.scope.location,
                condition=fact.condition, lot_code=fact.lot)
    if fact.serials:
        line["serial_codes"] = list(fact.serials)
    return dict(po_id=fact.scope.po, actual_at=fact.actual_at,
                receipt_lines=[line], evidence_ids=[fact.artifact])


def _validate(order, fact, request):
    require(fact.scope == order.scope and fact.subject_id == order.scope.po_line, "scope")
    require(type(fact.version) is int and fact.version == order.version, "stale source")
    for identifier in (fact.artifact, fact.occurrence, fact.docket_line):
        _uuid(identifier)
    require(fact.kind == "LOT_RECEIPT_DOCUMENT" and fact.subject == "APPROVED_PURCHASE_LINE",
            "wrong initial evidence")
    require(fact.verified is True and fact.reviewed is True and fact.title_confirmed is True,
            "unqualified evidence")
    require(fact.tracking_version == order.tracking_version, "tracking policy")
    require(type(fact.inspected) is bool and type(fact.quality_hold) is bool and
            fact.expired is False and fact.recalled is False, "unknown, recalled or expired")
    if fact.certified_unit_cost is not None:
        _units(fact.certified_unit_cost, 8)
    require(type(fact.lot) is str and re.fullmatch(r"[A-Za-z0-9_.:/-]{1,160}", fact.lot), "lot")
    require(fact.condition in ("GOOD", "DAMAGED"), "condition")
    require(isinstance(fact.actual_at, str) and re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?Z",
        fact.actual_at), "actual_at")
    try:
        datetime.fromisoformat(fact.actual_at)
    except ValueError:
        raise Refused("actual_at") from None
    qty = _qty(fact.measured)
    require(type(fact.serials) is tuple, "serials")
    if order.tracking == "LOT_SERIAL":
        # Inputs must already be canonical serials. No silent trimming/case folding.
        require(0 < len(fact.serials) <= 1000 and qty == len(fact.serials) * 10**12 and
                all(type(s) is str and re.fullmatch(r"[A-Z0-9_.:/-]{1,160}", s)
                    for s in fact.serials) and len(set(fact.serials)) == len(fact.serials),
                "serial count or identity")
    else:
        require(not fact.serials, "unexpected serial")
    require(type(request) is dict and request == stock_request(fact), "wire/source mismatch")


class Reconciliation:
    """Serialized in-memory comparison. Each observation and its result are immutable."""
    def __init__(self, line):
        for identifier in astuple(line.scope)[:-1]:
            _uuid(identifier)
        require(line.scope.variant is None, "variant C032 held")
        _uuid(line.tracking_version)
        require(type(line.version) is int and line.version >= 0, "version")
        require(line.tracking in ("LOT", "LOT_SERIAL"), "unsupported tracking")
        require(type(line.currency) is str and re.fullmatch("[A-Z]{3}", line.currency), "currency")
        self._line = line
        self._ordered = _qty(line.ordered)
        self._price = _units(line.unit_price, 8)
        self._lock = Lock()
        self._events = {}

    def history(self):
        with self._lock:
            return tuple(self._events.values())

    def current(self):
        with self._lock:
            return self._totals()

    def fingerprint(self):
        # Keep this separately when exporting a history. This checks fidelity, not authority.
        data = [asdict(self._line), [asdict(event) for event in self.history()]]
        return hashlib.sha256(json.dumps(data, sort_keys=True, separators=(",", ":")).encode()).hexdigest()

    @classmethod
    def restore(cls, line, history, fingerprint):
        book = cls(line)
        for event in history:
            fact = event.fact
            wire = stock_request(fact) if isinstance(fact, Delivery) else None
            require(event.key not in book._events and book.observe(event.key, fact, wire) == event.totals,
                    "history mismatch")
        require(book.fingerprint() == fingerprint, "history fingerprint")
        return book

    def observe(self, key, fact, request=None):
        with self._lock:
            require(type(key) is str and re.fullmatch(r"[A-Za-z0-9_.:/-]{1,160}", key), "key")
            if type(fact) is Delivery:
                _validate(self._line, fact, request)
            else:
                require(request is None, "unexpected request")
                if type(fact) is Invoice:
                    _uuid(fact.invoice_line)
                    require(fact.scope == self._line.scope and fact.currency == self._line.currency,
                            "invoice scope or currency")
                    require(type(fact.delivery_key) is str, "delivery key")
                    _qty(fact.billed)
                    require(_units(fact.unit_price, 8) == self._price, "price variance")
                else:
                    require(type(fact) is Reverse and type(fact.original) is str, "original")
            prior = self._events.get(key)
            if prior:
                require(prior.fact == fact, "conflicting replay")
                return prior.totals
            # Check the entire proposed history before publishing a result. No partial mutation.
            result = self._totals((key, fact))
            self._events[key] = Observation(key, fact, result)
            return result

    def _totals(self, proposed=None):
        events = {k: event.fact for k, event in self._events.items()}
        if proposed:
            events[proposed[0]] = proposed[1]
        deliveries, invoices, seen, serials = {}, {}, set(), set()
        allocated = {}
        for key, fact in events.items():
            if isinstance(fact, Delivery):
                identities = {("artifact", fact.artifact), ("occurrence", fact.occurrence),
                              ("docket", fact.docket_line)}
                require(not identities & seen, "duplicate delivery")
                seen.update(identities)
                require(not serials.intersection(fact.serials), "duplicate serial")
                serials.update(fact.serials)
                deliveries[key] = fact
                allocated[key] = 0
            elif isinstance(fact, Invoice):
                identity = ("invoice", fact.invoice_line)
                require(identity not in seen, "duplicate invoice")
                target = fact.delivery_key
                require(target in deliveries, "no original delivery")
                received = deliveries[target]
                available = _qty(received.measured) - allocated[target] if received.eligible else 0
                matched = min(_qty(fact.billed), available)
                _amount(matched, self._price)
                allocated[target] += matched
                seen.add(identity)
                invoices[key] = (fact, matched)
            elif fact.original in invoices:
                original, amount = invoices.pop(fact.original)
                allocated[original.delivery_key] -= amount
            else:
                require(fact.original in deliveries, "missing or reversed original")
                require(all(i.delivery_key != fact.original for i, _ in invoices.values()), "allocated delivery")
                del deliveries[fact.original]
        accepted = held = 0
        value = 0
        certified = True
        for delivery in deliveries.values():
            if delivery.eligible:
                qty = _qty(delivery.measured)
                accepted += qty
                if delivery.certified_unit_cost is None:
                    certified = False
                else:
                    value += _amount(qty, _units(delivery.certified_unit_cost, 8))
                    require(value < 10**38, "unrepresentable value")
            else:
                held += _qty(delivery.measured)
        remaining = self._ordered - accepted - held
        require(remaining >= 0, "overdelivery")
        billed = sum(_qty(i.billed) for i, _ in invoices.values())
        require(billed < 10**38, "quantity overflow")
        matched = sum(amount for _, amount in invoices.values())
        return Totals(_text(remaining), _text(accepted), _text(held), _text(matched),
                      _text(billed - matched), _text(value, 8) if certified else None,
                      _text(_amount(matched, self._price), 8))
