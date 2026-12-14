"""R1-A detached contract oracle only."""
from decimal import Decimal, localcontext
import re


def require(ok, message):
    if not ok:
        raise ValueError(message)


def numeric(text, scale):
    limit = 36 if scale == 8 else 40
    require(isinstance(text, str) and len(text) <= limit and
            re.fullmatch(rf"(?:0|[1-9][0-9]*)(?:\.[0-9]{{1,{scale}}})?", text), "wire decimal")
    result = Decimal(text)
    require(result < 10 ** (38 - scale), "storage overflow")
    return result


def canonical(value):
    return format(value.normalize(), "f")


def uuid(value):
    require(isinstance(value, str) and re.fullmatch(
        r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", value), "uuid")


def evidence_ids(values):
    require(isinstance(values, list) and len(values) <= 1000, "evidence count")
    for value in values:
        uuid(value)
    require(len(values) == len(set(values)), "duplicate evidence")


CREATE_KEYS = {"entity_id", "period_id", "lines", "evidence_ids"}


def target(wire, context):
    """The second argument is the scenario's server projection, never client input."""
    require(isinstance(wire, dict) and wire.keys() == CREATE_KEYS, "create fields")
    uuid(wire["entity_id"])
    uuid(wire["period_id"])
    currency = context.get("currency")
    require(isinstance(currency, str) and re.fullmatch("[A-Z]{3}", currency), "entity currency")
    require((wire["entity_id"], wire["period_id"]) == (context["entity"], context["period"]), "period")
    evidence = wire["evidence_ids"]
    evidence_ids(evidence)
    require(set(evidence) == context["evidence"].keys(), "evidence")
    rows = wire["lines"]
    require(isinstance(rows, list) and 2 <= len(rows) <= 1000, "count")
    keys, normalized = set(), []
    with localcontext() as arithmetic:
        arithmetic.prec = 48  # 38 stored digits + at most three from summation
        debit = credit = Decimal(0)
        for ordinal, row in enumerate(rows, 1):
            require(isinstance(row, dict) and set(row) == {"line_key", "account_id", "debit_base", "credit_base",
                                 "transaction_amount", "currency", "fx_rate"}, "line fields")
            key, account = row["line_key"], row["account_id"]
            require(isinstance(key, str) and re.fullmatch(r"[A-Za-z0-9_.:/-]{1,160}", key)
                    and key not in keys, "key")
            keys.add(key)
            uuid(account)
            require(account in context["eligible"], "unproved account")
            d, c = (numeric(row[k], 8) for k in ("debit_base", "credit_base"))
            require((d > 0) != (c > 0), "one side")
            require(numeric(row["transaction_amount"], 12) == d + c and
                    row["currency"] == currency and numeric(row["fx_rate"], 12) == 1, "currency or FX")
            normalized.append(dict(ordinal=ordinal, line_key=key, account_id=account,
                                   account_version=context["eligible"][account],
                                   debit_base=canonical(d), credit_base=canonical(c),
                                   transaction_amount=canonical(d + c), currency=currency, fx_rate="1"))
            debit += d
            credit += c
        amount = canonical(debit)
        require(debit == credit > 0 and re.fullmatch(r"[0-9]{1,18}(?:\.[0-9]{1,6})?", amount),
                "imbalance or unrepresentable total")
        scope = {k: context[k] for k in ("tenant", "scope", "actor", "source", "revision", "entity",
                                         "period", "chart", "book", "policy", "settings", "assignment", "key")}
        return dict(scope, action="PostJournal", version="0.15-e14-design", route="MANUAL",
                    schema="M001-proposal-1", lines=normalized, amount=amount, currency=currency,
                    evidence=[dict(id=k, digest=context["evidence"][k]) for k in evidence])


def apply_target(wire, context, request_id, digest, approved):
    """Check the original C46 binding against a server-resolved immutable summary."""
    require(isinstance(wire, dict) and wire.keys() ==
            CREATE_KEYS | {"posting_basis_id", "posting_basis_digest"}, "apply fields")
    uuid(wire["posting_basis_id"])
    require(isinstance(digest, str) and re.fullmatch("[0-9a-f]{64}", digest)
            and wire["posting_basis_id"] == request_id and wire["posting_basis_digest"] == digest,
            "posting basis")
    projection = target({k: wire[k] for k in CREATE_KEYS}, context)
    require(projection == approved, "target drift")
    return projection


def approval(obj, review, digest, now):
    require(all(review[k] == obj[k] for k in ("tenant", "scope", "amount", "currency", "action", "policy"))
            and review["digest"] == digest and review["state"] == "APPROVED" and review["quorum"]
            and review["current"] and not review["used"] and now < review["expires"]
            and review["requested_by"] == obj["actor"]
            and review["reviewer"] and review["reviewer"] != obj["actor"]
            and Decimal(review["cap"]) >= Decimal(obj["amount"]), "approval")


def retry(old, new):
    if old == new:
        return "replay"
    require(new["key"] != old["key"] and old["source"] != new["source"], "origin conflict")
    return "distinct"


def inverse(original, wire, candidates, context):
    """Context is a fresh server projection for C47, distinct from the original receipt."""
    require(isinstance(wire, dict) and set(wire) == {"journal_id", "reason", "correction_period_id", "evidence_ids"}
            and isinstance(wire["reason"], str)
            and 1 <= len(wire["reason"]) <= 4000 and len(candidates) == 1, "ambiguous reversal")
    uuid(wire["journal_id"])
    uuid(wire["correction_period_id"])
    evidence_ids(wire["evidence_ids"])
    match, = candidates
    require(isinstance(match, dict), "missing independent reversal")
    uuid(match.get("request_id"))
    require(not any(original[k] for k in ("reversed", "dependent", "reversal"))
            and wire["journal_id"] == original["journal_id"] and match["open"]
            and match["schema"] == "M001-reverse-1" and match["branch"] == "ordinary"
            and match["request_id"] and match["request_id"] != original["request_id"]
            and all(match[k] == original[k] for k in ("receipt_id", "slot_id", "version", "lines"))
            and all(match[k] == v for k, v in wire.items()), "reversal")
    review = match.get("approval")
    require(isinstance(context, dict) and context.get("action") == "ReverseJournal"
            and isinstance(context.get("digest"), str) and re.fullmatch("[a-f0-9]{64}",context["digest"])
            and match.get("digest") == context["digest"] and isinstance(review, dict)
            and review.get("request_id") == match["request_id"], "independent reversal approval")
    approval(context, review, context["digest"], context["now"])
    return [row | {"credit_base": row["debit_base"], "debit_base": row["credit_base"]}
            for row in original["lines"]]
