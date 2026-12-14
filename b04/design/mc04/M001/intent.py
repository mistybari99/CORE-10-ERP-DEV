"""R1-A detached contract oracle only."""
from decimal import Decimal, localcontext
import re
from uuid import UUID


def require(ok, message):
    if not ok:
        raise ValueError(message)


def numeric(text, scale):
    limit = 36 if scale == 8 else 40
    require(isinstance(text, str) and len(text) <= limit and
            re.fullmatch(rf"[0-9]+(?:\.[0-9]{{1,{scale}}})?", text), "wire decimal")
    result = Decimal(text)
    require(result < 10 ** (38 - scale), "storage overflow")
    return result


def canonical(value):
    return format(value.normalize(), "f")


def target(wire, context):
    """The second argument is the scenario's server projection, never client input."""
    require(set(wire) == {"entity_id", "period_id", "lines", "evidence_ids"}, "create fields")
    require((wire["entity_id"], wire["period_id"]) == (context["entity"], context["period"]), "period")
    evidence = wire["evidence_ids"]
    require(isinstance(evidence, list) and len(evidence) == len(set(evidence))
            and set(evidence) == context["evidence"].keys(), "evidence")
    rows = wire["lines"]
    require(isinstance(rows, list) and 2 <= len(rows) <= 1000, "count")
    keys, normalized = set(), []
    with localcontext() as arithmetic:
        arithmetic.prec = 48  # 38 stored digits + at most three from summation
        debit = credit = Decimal(0)
        for ordinal, row in enumerate(rows, 1):
            require(set(row) == {"line_key", "account_id", "debit_base", "credit_base",
                                 "transaction_amount", "currency", "fx_rate"}, "line fields")
            key, account = row["line_key"], row["account_id"]
            require(isinstance(key, str) and 1 <= len(key) <= 160 and key not in keys, "key")
            keys.add(key)
            require(str(UUID(account)) == account and account in context["eligible"], "unproved account")
            d, c = (numeric(row[k], 8) for k in ("debit_base", "credit_base"))
            require((d > 0) != (c > 0), "one side")
            require(numeric(row["transaction_amount"], 12) == d + c and
                    row["currency"] == "XTS" and numeric(row["fx_rate"], 12) == 1, "currency or FX")
            normalized.append(dict(ordinal=ordinal, line_key=key, account_id=account,
                                   account_version=context["eligible"][account],
                                   debit_base=canonical(d), credit_base=canonical(c),
                                   transaction_amount=canonical(d + c), currency="XTS", fx_rate="1"))
            debit += d
            credit += c
        amount = canonical(debit)
        require(debit == credit > 0 and re.fullmatch(r"[0-9]{1,18}(?:\.[0-9]{1,6})?", amount),
                "imbalance or unrepresentable total")
        scope = {k: context[k] for k in ("tenant", "scope", "actor", "source", "revision", "entity",
                                         "period", "chart", "book", "policy", "settings", "assignment", "key")}
        return dict(scope, action="PostJournal", version="0.15-e14-design", route="MANUAL",
                    schema="M001-proposal-1", lines=normalized, amount=amount, currency="XTS",
                    evidence=[dict(id=k, digest=context["evidence"][k]) for k in evidence])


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


def inverse(original, wire, candidates):
    require(set(wire) == {"journal_id", "reason", "correction_period_id", "evidence_ids"}
            and 1 <= len(wire["reason"]) <= 4000 and len(candidates) == 1, "ambiguous reversal")
    match, = candidates
    require(not any(original[k] for k in ("reversed", "dependent", "reversal"))
            and wire["journal_id"] == original["journal_id"] and match["open"]
            and match["schema"] == "M001-reverse-1" and match["branch"] == "ordinary"
            and match["request_id"] and match["request_id"] != original["request_id"]
            and all(match[k] == original[k] for k in ("receipt_id", "slot_id", "version", "lines"))
            and all(match[k] == v for k, v in wire.items()), "reversal")
    return [row | {"credit_base": row["debit_base"], "debit_base": row["credit_base"]}
            for row in original["lines"]]
