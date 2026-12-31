import copy
import unittest
from protocol import Ledger, ProtocolError, canonical, demo_events, discover, hash_json


class TestProtocol(unittest.TestCase):
    def setUp(self):
        self.es = demo_events()
        self.l = Ledger()

    def prefix(self, n):
        for e in self.es[:n]:
            self.l.apply(e)

    def reject(self, e):
        before = (copy.deepcopy(self.l.orders), copy.deepcopy(self.l.seen), set(self.l.receipts))
        with self.assertRaises(ProtocolError):
            self.l.apply(e)
        self.assertEqual(before, (self.l.orders, self.l.seen, self.l.receipts))

    def test_happy_path(self):
        self.prefix(6)
        self.assertEqual(self.l.orders["ord-demo"]["status"], "settled_simulated")
        self.assertEqual(len(self.l.events), 6)

    def test_replay_idempotent(self):
        self.prefix(6)
        self.assertEqual(self.l.apply(self.es[5])["status"], "settled_simulated")
        self.assertEqual(len(self.l.events), 6)

    def test_id_conflict(self):
        self.prefix(1)
        e = copy.deepcopy(self.es[0]); e["data"]["goal"] = "changed"
        self.reject(e)

    def test_live_refused(self):
        e = copy.deepcopy(self.es[0]); e["mode"] = "live"
        self.reject(e)

    def test_change_quote(self):
        self.prefix(2)
        e = copy.deepcopy(self.es[2]); e["data"]["offerHash"] = "sha256:"+"0"*64
        self.reject(e)

    def test_over_budget(self):
        self.prefix(1)
        e = copy.deepcopy(self.es[1]); e["data"]["amountMinor"] = 20000
        self.reject(e)

    def test_currency_switch(self):
        self.prefix(1)
        e = copy.deepcopy(self.es[1]); e["data"]["currency"] = "USD"
        self.reject(e)

    def test_invalid_splits(self):
        self.prefix(1)
        e = copy.deepcopy(self.es[1]); e["data"]["allocations"][1]["amountMinor"] = 1001
        self.reject(e)

    def test_self_dealing(self):
        self.prefix(1)
        e = copy.deepcopy(self.es[1]); e["actor"] = self.es[0]["actor"]
        self.reject(e)

    def test_wrong_authorizer(self):
        self.prefix(2)
        e = copy.deepcopy(self.es[2]); e["actor"] = self.es[1]["actor"]
        self.reject(e)

    def test_expired_offer(self):
        self.prefix(2)
        e = copy.deepcopy(self.es[2]); e["at"] = 201
        self.reject(e)

    def test_wrong_provider(self):
        self.prefix(3)
        e = copy.deepcopy(self.es[3]); e["actor"] = "urn:demo:other"
        self.reject(e)

    def test_out_of_order(self):
        self.prefix(2)
        self.reject(self.es[3])

    def test_self_acceptance(self):
        self.prefix(4)
        e = copy.deepcopy(self.es[4]); e["actor"] = self.es[1]["actor"]
        self.reject(e)

    def test_wrong_artifact(self):
        self.prefix(4)
        e = copy.deepcopy(self.es[4]); e["data"]["artifactHash"] = "sha256:"+"f"*64
        self.reject(e)

    def test_payment_before_acceptance(self):
        self.prefix(4)
        self.reject(self.es[5])

    def test_wrong_settlement_actor(self):
        self.prefix(5)
        e = copy.deepcopy(self.es[5]); e["actor"] = self.es[1]["actor"]
        self.reject(e)

    def test_payment_change(self):
        self.prefix(5)
        e = copy.deepcopy(self.es[5]); e["data"]["allocations"][1]["amountMinor"] = 999
        self.reject(e)

    def test_receipt_reuse_other_order(self):
        self.prefix(6)
        es2 = demo_events(order="ord-other", offset=20)
        for e in es2[:-1]:
            self.l.apply(e)
        self.reject(es2[-1])

    def test_double_payment_other_event_id(self):
        self.prefix(6)
        e = copy.deepcopy(self.es[5]); e["id"] = "new"; e["data"]["receiptId"] = "another"
        self.reject(e)

    def test_cancellation(self):
        self.prefix(2)
        e = copy.deepcopy(self.es[2]); e["type"] = "CANCEL"; e["data"] = {"reason":"changed mind"}
        self.l.apply(e)
        later = copy.deepcopy(self.es[2]); later["id"] = "new-auth"
        self.reject(later)

    def test_dispute_no_settlement(self):
        self.prefix(4)
        e = copy.deepcopy(self.es[4]); e["type"] = "REJECT"; e["data"] = {"reason":"criteria not met"}
        self.l.apply(e)
        self.reject(self.es[5])

    def test_canonical_order(self):
        self.assertEqual(hash_json({"z":1,"a":"智"}), hash_json({"a":"智","z":1}))
        for bad in (1.2, -1, 2**53, {"智":1}, "\ud800"):
            with self.assertRaises(ProtocolError):
                canonical(bad)

    def test_discovery(self):
        cards = [{"version":"0.1.0","id":"urn:demo:academy","skills":["teach.zhi"]},
                 {"version":"0.1.0","id":"urn:demo:robot","skills":["robot.demo"]}]
        self.assertEqual(discover(self.es[0]["data"], cards), ["urn:demo:academy"])


if __name__ == "__main__":
    unittest.main()
