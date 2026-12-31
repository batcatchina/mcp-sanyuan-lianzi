"""ZLOP v0.1.0 reference simulator. No network, signatures, wallets or payment APIs."""
import copy
import hashlib
import json
import re
import sys

VERSION = "0.1.0"
MAX_INT = 2**53 - 1
FIELDS = {"version", "mode", "id", "order", "type", "actor", "at", "data"}
DATA_FIELDS = {
    "NEED": {"goal", "skill", "currency", "maxMinor", "deadline", "criteria"},
    "OFFER": {"amountMinor", "currency", "deliverable", "expires", "allocations"},
    "AUTHORIZE": {"offerHash"},
    "DELIVER": {"artifactHash", "evidence"},
    "ACCEPT": {"artifactHash", "evidence"},
    "SETTLE": {"amountMinor", "currency", "allocations", "receiptId"},
    "CANCEL": {"reason"},
    "REJECT": {"reason"},
}
ROLES = {"provider", "contributor", "match", "acceptance", "public-good"}


class ProtocolError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise ProtocolError(message)


def uint(value):
    return type(value) is int and 0 <= value <= MAX_INT


def nonempty(value):
    return isinstance(value, str) and bool(value.strip())


def digest(value):
    return isinstance(value, str) and re.fullmatch(r"sha256:[0-9a-f]{64}", value)


def currency(value):
    return isinstance(value, str) and re.fullmatch(r"[A-Z]{3}", value)


def identity(value):
    return isinstance(value, str) and 3 <= len(value) <= 512 and ":" in value


def canonical(value):
    """Restricted deterministic UTF-8 JSON; NOT a complete implementation of RFC 8785."""
    def validate(v):
        if v is None or type(v) is bool or uint(v):
            return
        if isinstance(v, str):
            try:
                v.encode("utf-8", errors="strict")
            except UnicodeError as exc:
                raise ProtocolError("invalid Unicode") from exc
            return
        if isinstance(v, list):
            for item in v:
                validate(item)
            return
        if isinstance(v, dict):
            for k, val in v.items():
                require(isinstance(k, str) and bool(re.fullmatch(r"[A-Za-z0-9_.-]+", k)),
                        "restricted ASCII keys only")
                validate(val)
            return
        raise ProtocolError("restricted nonnegative safe-integer JSON only")
    validate(value)
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def hash_json(value):
    return "sha256:" + hashlib.sha256(canonical(value)).hexdigest()


def validate_allocations(allocations, total, provider, buyer):
    require(isinstance(allocations, list) and allocations, "allocations required")
    recipients = set()
    amount = 0
    paid_provider = False
    for a in allocations:
        require(isinstance(a, dict) and set(a) == {"recipient", "role", "amountMinor", "evidence"},
                "bad allocation fields")
        who = a["recipient"]
        require(identity(who) and who != buyer and who not in recipients, "duplicate or self allocation")
        require(isinstance(a["role"], str) and a["role"] in ROLES and nonempty(a["evidence"]),
                "allocation role and evidence required")
        require(uint(a["amountMinor"]) and a["amountMinor"] > 0, "positive allocation required")
        require((who == provider) == (a["role"] == "provider"), "provider identity must match role")
        recipients.add(who)
        amount += a["amountMinor"]
        paid_provider |= who == provider
    require(paid_provider and amount == total, "allocations must include provider and equal quote")


def event(kind, number, actor, data, at=None, order="ord-demo"):
    return {"version": VERSION, "mode": "simulation", "id": "evt-%03d" % number,
            "order": order, "type": kind, "actor": actor, "at": number if at is None else at,
            "data": copy.deepcopy(data)}


class Ledger:
    """In-memory reference state machine; callers are simulation fixtures, not authenticated parties."""
    def __init__(self, settlement_actor="urn:demo:settlement"):
        require(identity(settlement_actor), "invalid settlement actor")
        self.settlement_actor = settlement_actor
        self.orders = {}
        self.seen = {}
        self.receipts = set()
        self.events = []

    def apply(self, e):
        if not isinstance(e, dict) or set(e) != FIELDS:
            raise ProtocolError("invalid envelope")
        require(e["version"] == VERSION and e["mode"] == "simulation", "simulation only")
        require(nonempty(e["id"]) and nonempty(e["order"]) and identity(e["actor"]) and uint(e["at"]),
                "event identity and timestamp required")
        kind, buyer_order, actor, at, d = e["type"], e["order"], e["actor"], e["at"], e["data"]
        require(isinstance(kind, str) and kind in DATA_FIELDS and isinstance(d, dict)
                and set(d) == DATA_FIELDS[kind], "unexpected event or payload fields")
        fingerprint = hash_json(e)
        if e["id"] in self.seen:
            prior_hash, result = self.seen[e["id"]]
            require(fingerprint == prior_hash, "event id conflict")
            return copy.deepcopy(result)
        existing = self.orders.get(buyer_order)
        pending_receipt = None
        if kind == "NEED":
            require(existing is None, "order already exists")
            require(all(nonempty(d[k]) for k in ("goal", "skill", "criteria"))
                    and currency(d["currency"]) and uint(d["maxMinor"])
                    and uint(d["deadline"]) and at < d["deadline"], "invalid need")
            require(actor != self.settlement_actor, "settlement actor cannot be buyer")
            s = {"status": "needed", "buyer": actor, "need": copy.deepcopy(d), "lastAt": at}
        else:
            require(existing is not None, "need required first")
            s = copy.deepcopy(existing)
            require(s["lastAt"] <= at <= s["need"]["deadline"], "event expired or time reversed")
            buyer, status = s["buyer"], s["status"]
            if kind == "OFFER":
                require(status == "needed" and actor != buyer and actor != self.settlement_actor,
                        "only a distinct provider may offer")
                require(currency(d["currency"]) and d["currency"] == s["need"]["currency"]
                        and uint(d["amountMinor"]) and 0 < d["amountMinor"] <= s["need"]["maxMinor"]
                        and nonempty(d["deliverable"]) and uint(d["expires"])
                        and at < d["expires"] <= s["need"]["deadline"], "invalid or over-budget quote")
                validate_allocations(d["allocations"], d["amountMinor"], actor, buyer)
                require(all(a["recipient"] != self.settlement_actor for a in d["allocations"]),
                        "settlement actor cannot receive a share")
                s.update(status="offered", provider=actor, offer=copy.deepcopy(d), offerHash=fingerprint)
            elif kind == "AUTHORIZE":
                require(status == "offered" and actor == buyer and at <= s["offer"]["expires"]
                        and d["offerHash"] == s["offerHash"], "authorization, quote hash or expiry mismatch")
                s["status"] = "authorized"
            elif kind == "DELIVER":
                require(status == "authorized" and actor == s["provider"]
                        and digest(d["artifactHash"]) and nonempty(d["evidence"]),
                        "delivery requires authorized provider and evidence")
                s.update(status="delivered", artifactHash=d["artifactHash"])
            elif kind == "ACCEPT":
                require(status == "delivered" and actor == buyer and actor != s["provider"]
                        and d["artifactHash"] == s["artifactHash"] and nonempty(d["evidence"]),
                        "independent buyer acceptance and exact artifact required")
                s["status"] = "accepted"
            elif kind == "SETTLE":
                require(status == "accepted" and actor == self.settlement_actor, "trusted simulated settlement required")
                quote = s["offer"]
                require(uint(d["amountMinor"]) and d["amountMinor"] == quote["amountMinor"]
                        and d["currency"] == quote["currency"] and d["allocations"] == quote["allocations"],
                        "settlement differs from authorized quote")
                require(nonempty(d["receiptId"]) and d["receiptId"] not in self.receipts, "duplicate receipt")
                pending_receipt = d["receiptId"]
                s.update(status="settled_simulated", receiptId=pending_receipt,
                         settledAmountMinor=d["amountMinor"])
            elif kind == "CANCEL":
                require(status in {"needed", "offered"} and actor == buyer and nonempty(d["reason"]),
                        "cancel only before authorization by buyer")
                s["status"] = "cancelled"
            elif kind == "REJECT":
                require(status == "delivered" and actor == buyer and nonempty(d["reason"]),
                        "buyer can dispute a delivery")
                s["status"] = "disputed"
            s["lastAt"] = at
        # Commit only after all checks; there is no I/O or real payment.
        self.orders[buyer_order] = s
        if pending_receipt is not None:
            self.receipts.add(pending_receipt)
        result = {"order": buyer_order, "status": s["status"], "eventHash": fingerprint,
                  "mode": "simulation"}
        self.seen[e["id"]] = (fingerprint, copy.deepcopy(result))
        self.events.append(copy.deepcopy(e))
        return result


def discover(need, cards):
    """Exact advertised skill match; no inference of trust, quality or payment authorization."""
    require(nonempty(need.get("skill")), "need skill required")
    return sorted({card["id"] for card in cards
                   if isinstance(card, dict) and card.get("version") == VERSION
                   and identity(card.get("id")) and isinstance(card.get("skills"), list)
                   and need["skill"] in card["skills"]})


def demo_events(order="ord-demo", receipt="sim-receipt-001", offset=0):
    buyer = "urn:demo:learner"
    provider = "urn:demo:academy"
    matcher = "urn:demo:matcher"
    need = {"goal": "学会用可复核证据判断 AI 建议", "skill": "teach.zhi",
            "currency": "CNY", "maxMinor": 19900, "deadline": 1000, "criteria": "给出教学材料和一道迁移自测题"}
    allocations = [{"recipient": provider, "role": "provider", "amountMinor": 18900, "evidence": "示例教学交付"},
                   {"recipient": matcher, "role": "match", "amountMinor": 1000, "evidence": "示例独立需求匹配"}]
    offer = {"amountMinor": 19900, "currency": "CNY", "deliverable": "教学材料+迁移自测",
             "expires": 200, "allocations": allocations}
    def ev(t, n, who, data):
        return event(t, offset+n, who, data, at=n*10, order=order)
    first = ev("NEED", 1, buyer, need)
    second = ev("OFFER", 2, provider, offer)
    art = "sha256:" + hashlib.sha256(b"synthetic lesson artifact").hexdigest()
    return [first, second, ev("AUTHORIZE",3,buyer,{"offerHash":hash_json(second)}),
            ev("DELIVER",4,provider,{"artifactHash":art,"evidence":"synthetic delivery"}),
            ev("ACCEPT",5,buyer,{"artifactHash":art,"evidence":"synthetic acceptance"}),
            ev("SETTLE",6,"urn:demo:settlement",{"currency":"CNY","amountMinor":19900,
                                                "allocations":allocations,"receiptId":receipt})]


def main():
    if len(sys.argv) != 2 or sys.argv[1] != "demo":
        raise SystemExit("Usage: python3 protocol.py demo")
    ledger = Ledger()
    for e in demo_events():
        print(json.dumps(ledger.apply(e), ensure_ascii=False))
    print("SIMULATION ONLY: no money transferred, no real sale recorded.")


if __name__ == "__main__":
    main()
