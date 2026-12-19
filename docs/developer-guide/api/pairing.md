# Device Pairing API

The relay behind [device pairing](/user-guide/device-pairing). Two devices exchange the messages of a password-authenticated key exchange through it, then the sealed share link. The server checks the order, the role and the exact length of every message and never learns the secret digits of the code or the link.

All routes are `POST` with a JSON body (`Content-Type: application/json`, at most 4 KB) and a fixed path, so neither the channel number nor a token ever appears in a request log. With `PAIRING_ENABLED=false` every route answers `404`, and `/api/config` reports `pairEnabled: false`.

Binary fields are canonical base64url without padding, of the exact length the protocol uses. Channels live in memory only.

## Roles and Tokens

The sending device is the **host** (A), the receiving device the **guest** (B). `POST /api/pair` gives the host a `hostToken`, `POST /api/pair/join` gives the guest a `guestToken`. Both go in the `X-Pair-Token` header of `/msg` and `/wait`. A missing or wrong token answers `403`.

## Flow

```
A: POST /api/pair             -> channel, hostToken        A shows the code
B: POST /api/pair/peek        -> suite, sid, origin, busy  B checks suite and origin
B: POST /api/pair/join        (msg1)                      -> guestToken
A: POST /api/pair/wait        -> msg1
A: POST /api/pair/msg  msg2
B: POST /api/pair/wait        -> msg2
B: POST /api/pair/msg  msg3
A: POST /api/pair/wait        -> msg3                      A checks the code, asks its user
A: POST /api/pair/msg  sealed                              or reject, or fail with a new sid
B: POST /api/pair/wait        -> sealed
```

## POST /api/pair

Opens a channel. Body: `{ "suite": 1, "sid": "<16 bytes>", "origin": "https://send.example.com" }`. `origin` is the origin the sending device uses, which the receiving device compares with its own. `channelDigits` is `PAIRING_CHANNEL_DIGITS`, the length of the channel in the code, which `/api/config` reports as `pairChannelDigits` for the receiving device.

| Status | Body |
| --- | --- |
| `200` | `{ "channel": 7, "hostToken": "...", "expiresAt": 1765000000000, "channelDigits": 3 }` |
| `409` | `suite_mismatch`, a client of another release |
| `429` | `rate_limited`, with `Retry-After` |
| `503` | `full`, too many open channels on the instance, with `Retry-After` |

## POST /api/pair/peek

Body: `{ "channel": 7 }`. Answers `{ "suite", "sid", "origin", "busy" }` without changing the channel, or `404 code_invalid`. `busy` is true while another device is connecting.

## POST /api/pair/join

Body: `{ "channel", "sid", "suite", "origin", "msg1": "<34 bytes>" }`. The `sid` has to be the current one, so a join after the host showed a new code fails with `409 stale`. Answers `{ "guestToken" }`, or `404 code_invalid`, `409 busy`, `409 origin_mismatch`, `409 suite_mismatch`, `429 rate_limited`.

## POST /api/pair/msg

Body: `{ "channel", "type", "data"?, "attempt"? }`, with the token header.

| `type` | Sent by | `data` | Answer |
| --- | --- | --- | --- |
| `msg2` | host | 1694 bytes, and the `attempt` of the msg1 it answers | `204` |
| `msg3` | guest | 1662 bytes | `204` |
| `sealed` | host | 1052 bytes, the link | `204`, the channel is done. The same `sealed` again answers `204` too, also up to 150 seconds after the guest picked the link up, since only the answer to the first may have been lost. The sender tries again after a network error, a `429` or a `5xx` for up to 2 minutes |
| `reject` | host | | `204`, the channel closes |
| `fail` | host | the new `sid`, 16 bytes | `{ "failures", "maxFailures", "closed", "expiresAt" }` |
| `rotate` | host | the new `sid`, 16 bytes | `{ "expiresAt" }`, a new code while nobody connects |
| `drop` | host | the `attempt` of the msg1 | `204`, msg1 was no valid share: the guest gets `failed`, its join counts as a failed one, the code and the failure count stay |
| `cancel` | host | | `204`, the channel closes |

A message in the wrong state answers `409 wrong_state`, and so does a `msg2` or `drop` whose `attempt` is not the one of the current join. A host page that was frozen past the deadline may answer a msg1 late, after a new guest joined, and that answer must never reach the new guest. The host takes the `409` as the reset it is and keeps its code. The cancel is sent with `keepalive`, so it also goes out while a page unloads.

## POST /api/pair/wait

Body: `{ "channel" }`, with the token header. A long poll that answers with the next event for the caller, or `{ "type": "none" }` after 25 seconds.

| Event | For | Meaning |
| --- | --- | --- |
| `msg1`, `msg2`, `msg3`, `sealed` | the other side | The next message, in `data`. A `msg1` also carries `attempt`, which counts the joins of the channel |
| `reset` | both | The attempt ran out of time, the code stays. For the host a `msg1` still waiting is discarded with it, the guest may join again with the same code. A join the host dropped as no valid share ends with `failed` for the guest |
| `failed` | guest | The code was wrong |
| `rejected` | guest | The sender said no, or did not answer in time |
| `expired` | both | A deadline passed |
| `closed` | both | The channel is gone |

## Limits

| What | Limit |
| --- | --- |
| Code lifetime | 5 minutes, renewed with every new code |
| Answer to a join | 60 seconds for `msg2`, then 10 seconds for `msg3` |
| Confirmation | 2 minutes |
| Channel lifetime | 15 minutes |
| Failed attempts per channel | 10, then the channel closes |
| Per client address | 3 open channels, 10 new channels, 60 peeks and 20 joins per 10 minutes |
| Per network (IPv4 /24, IPv6 /48) | 30 numbers held (10 with two digit channels), open, draining or cooling down, and 60 new channels per 10 minutes |
| Per instance | Four in five of the numbers open at once: 799 of 1 to 999 with three digit channels (`PAIRING_CHANNEL_DIGITS`), 79 of 1 to 99 with two |
| Freed numbers | A closed channel stays readable for 30 seconds, a sealed link nobody picked up for 150 seconds. The number cools down for 2 minutes from the close. A channel whose guest picked up the link is gone at once and its number free 30 seconds later. For 150 seconds the guest's token still gets the same `sealed` from `/wait`, in case the answer that carried it never arrived, also when the number was picked up again in that time |
| Failed joins per address | 10 per hour block joins for 10 minutes |

Addresses are counted HMAC-hashed and only in memory, with `TRUST_PROXY` deciding whether a forwarded address counts.

The sending device does not rely on the server for the limits that bound guessing. It counts the wrong codes itself and ends after 10, and runs the code, confirmation and channel deadlines on its own clock, using the `expiresAt` of the server for nothing. A server that kept a channel open or a code valid longer would otherwise get more guesses. It checks those deadlines again before it answers a `msg1`, ignores a `msg3` that comes more than 30 seconds after its `msg2`, and cuts a long poll after 35 seconds, so a poll the server holds back cannot stretch them. The long polls of both devices survive network errors, a `429` and server errors and end only on `403` or `404`, the receiving device once its step has waited longer than the relay would. The receiving device accepts only a plain origin in the `peek` answer. Once the person confirmed, the sending device no longer rejects and its own deadlines no longer end the pairing: it sends the sealed link again after a network error, a `429` or a server error for up to 2 minutes, and only that outcome counts.
