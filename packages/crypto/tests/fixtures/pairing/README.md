# Pairing test vectors

| File                                                   | Source                                                                                                                                                                             |
| :----------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cpace-x25519.json`                                    | `testvectors.json` of draft-irtf-cfrg-cpace at commit `8fb4056`, `G_25519` and `X25519_points`, with the results of the points that are not of low order from the pqpake reference |
| `ml-kem-1024.json`                                     | NIST ACVP-Server `975de31`, ML-KEM-1024, the first five keyGen, encapsulation and decapsulation cases                                                                              |
| `ml-bua-skem.json`, `oquake.json`, `cpace-oquake.json` | draft-vos-cfrg-pqpake-04, Appendix E, from `poc/vectors` of github.com/chris-wood/draft-pqpake at the tag `draft-vos-cfrg-pqpake-04`                                               |
| `pairing-v1.json`                                      | SkySend's own vector of suite `0x01`: a complete pairing with fixed randomness, with code, context, all messages, the label and the sealed link                                    |

`pairing-v1.json` is frozen from the first release on. Never regenerate or edit it. A change to the
protocol gets a new suite byte and a new file.

## Cross-check with the reference code

`crosscheck.py` recomputes `pairing-v1.json` with the Python reference of the draft (tag -04) and
checks every message, the transcript hash, tagB, the label and the sealed link. It needs the
`cryptography` package for AES-GCM.

```bash
curl -sSfL https://github.com/chris-wood/draft-pqpake/archive/refs/tags/draft-vos-cfrg-pqpake-04.tar.gz | tar xz -C /tmp
python3 -I packages/crypto/tests/fixtures/pairing/crosscheck.py \
  /tmp/draft-pqpake-draft-vos-cfrg-pqpake-04/poc packages/crypto/tests/fixtures/pairing/pairing-v1.json
```

Last run 2026-12-18: all seven checks pass, and the reference's own `check_vectors.py` passes
(ML-KEM 180, CPace 18, HKDF 2).
