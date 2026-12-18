"""Recomputes SkySend's pairing-v1.json with the Python reference of draft-vos-cfrg-pqpake-04."""
import hashlib, hmac, json, sys

POC, VECTOR = sys.argv[1], sys.argv[2]
sys.path.insert(0, POC)

from drbg import ReplayRNG  # noqa: E402
from params import cpaceoquake_params_default as params  # noqa: E402
from util import EncodePublicContext, lv_encode  # noqa: E402
from cpaceoquake import (  # noqa: E402
    cpaceoquake_init, cpaceoquake_respond, cpaceoquake_initiator_finish, cpaceoquake_responder_finish,
)
from cryptography.hazmat.primitives.ciphers.aead import AESGCM  # noqa: E402

v = json.load(open(VECTOR))
inp = v["inputs"]
rnd = {k: [int(x) if k == "kemeleon_m" else bytes.fromhex(x) for x in vals] for k, vals in v["randomness"].items()}
rng = ReplayRNG(rnd)

ctx = (lv_encode(b"skysend-pair-v1") + lv_encode(inp["origin"].encode()) +
       lv_encode(str(inp["channel"]).encode()) + lv_encode(bytes([1])))
public_context = EncodePublicContext(bytes.fromhex(inp["sid"]), b"receiver", b"sender") + ctx
PRS = inp["secret"].encode()

st_b, msg1 = cpaceoquake_init(params, PRS, public_context, b"", rng)
st_a, msg2 = cpaceoquake_respond(params, PRS, public_context, b"", msg1, rng)
key_b, msg3, th_b = cpaceoquake_initiator_finish(params, PRS, public_context, b"", st_b, msg2, rng)
key_a, th_a = cpaceoquake_responder_finish(params, st_a, msg3, rng)
rng.assert_consumed()
assert key_a == key_b and th_a == th_b

m = v["messages"]
checks = {
    "msg1": msg1.hex() == m["msg1"],
    "msg2": msg2.hex() == m["msg2"],
    "msg3 (PAKE part)": msg3.hex() == m["msg3"][: 2 * 1600],
    "th": th_a.hex() == v["outputs"]["th"],
}

def hkdf_expand(prk, info, n=32):
    return hmac.digest(prk, info + b"\x01", hashlib.sha256)[:n]

salt = hashlib.sha256(lv_encode(b"skysend-pair-v1") + lv_encode(th_a)).digest()
prk = hmac.digest(salt, key_a, hashlib.sha256)
k_confirm = hkdf_expand(prk, b"skysend-pair-v1 confirm")
k_label = hkdf_expand(prk, b"skysend-pair-v1 label")
k_seal = hkdf_expand(prk, b"skysend-pair-v1 seal")
tag = hmac.digest(k_confirm, lv_encode(b"receiver") + lv_encode(th_a), hashlib.sha256)
tail = bytes.fromhex(m["msg3"])[1600:]
checks["tagB"] = tail[:32] == tag
label = tail[32:]
ids = AESGCM(k_label).decrypt(label[:12], label[12:], b"skysend-pair-v1 label")
checks["label = firefox on linux"] = ids == bytes([1, 3])
sealed = bytes.fromhex(m["sealed"])
padded = AESGCM(k_seal).decrypt(sealed[:12], sealed[12:], b"skysend-pair-v1 link")
n = int.from_bytes(padded[:2], "big")
checks["sealed link"] = padded[2:2 + n].decode() == inp["url"] and padded[2 + n:] == bytes(1024 - 2 - n)

for name, ok in checks.items():
    print(("ok  " if ok else "FAIL"), name)
sys.exit(0 if all(checks.values()) else 1)
