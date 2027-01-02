# File Requests

A file request reverses the usual direction: a requester publishes a link, senders upload files or a note into it, and only the requester can decrypt what arrives. The building blocks are the ones a normal upload uses, plus one public-key step, so the sender needs nothing the requester has to keep secret.

The code is in `packages/crypto/src/request.ts`, on top of `hpke.ts`. Two suites exist, see [Suites](#suites). Every new request uses the hybrid one, and links of the P-256 suite keep working.

## Overview

```
Requester (browser)
  inboxSecret, linkSecret   32 random bytes each
  seed                      32 random bytes, the private key, sealed into the vault
  publicKey                 1665 B from the seed, stored on the server encrypted for the link
  keyHash                   SHA-256("skysend-request-key-v2" || 0x02 || publicKey)

Upload link   /request/<id>#base64url(0x02 || keyHash 32 B || linkSecret 32 B)
Inbox link    /inbox/<id>#base64url(0x01 || inboxSecret 32 B [|| passwordSalt 16 B])

Sender (browser)
  publicKey                 decrypted with the link, then checked against keyHash
  fileSecret, salt          fresh per upload, as for a normal upload
  file, metadata            encrypted with the keys from fileSecret, as for a normal upload
  wrap                      HPKE seal of fileSecret to the public key
```

The server stores the vault, three derived tokens, the encrypted brief, the encrypted public key and, for each upload, the ciphertext, the encrypted metadata and the wrap. It never learns either secret or the public key, unless a link reaches it, see [What the Server Can Still Do](#what-the-server-can-still-do).

## Suites

The first byte of the upload link and of the vault names the suite.

| | `0x01`, P-256 | `0x02`, hybrid |
| --- | --- | --- |
| KEM | DHKEM(P-256, HKDF-SHA256), `0x0010` | MLKEM1024-P384, `0x0051` |
| KDF | HKDF-SHA256, `0x0001` | HKDF-SHA384, `0x0002` |
| AEAD | AES-256-GCM, `0x0002` | AES-256-GCM, `0x0002` |
| Public key | 65 B, in the upload link | 1665 B, on the server, encrypted |
| Upload link carries | The public key and `linkSecret` | `keyHash` and `linkSecret` |
| Upload link fragment | 131 characters | 87 characters |
| Vault | 146 B | 113 B |
| Used for | Requests from before the hybrid | Every new request |

The hybrid joins ML-KEM-1024 with ECDH on P-384. A recorded upload stays secret as long as one of the two holds, so a quantum computer that breaks elliptic curves later does not open what was sent today. It follows `draft-ietf-hpke-pq-05` and `draft-irtf-cfrg-concrete-hybrid-kems-04`. A change in a later draft would be a new suite byte, never a change of this one.

No Web Crypto has this KEM, so it is handed in as a function: `loadRequestKem` of `@skysend/transfer` loads `@noble/post-quantum`, pinned to an exact version. When it does not load, making or using a request fails. Nothing falls back to P-256.

A client meets three cases besides a link it opens:

- **A later suite**, `0x03` to `0x0f`: the link asks for a newer version of the client.
- **A retired suite**: a suite that is no longer in `READABLE_REQUEST_SUITES`, or one the server answers with `410`.
- **Anything else** is not a valid link.

### Retiring P-256

Making requests and opening them are two switches.

| Where | What | Effect |
| --- | --- | --- |
| `NEW_REQUEST_SUITE` in `request-suites.ts` | The suite of new requests | The only place that decides it |
| `READABLE_REQUEST_SUITES` in `request-suites.ts` | The suites a client opens | Without P-256 a client opens no such link or inbox |
| [`FILE_REQUEST_P256`](/user-guide/configuration/environment-variables#file-requests) | What one instance takes | `accept`, `existing` or `off` |

With `accept`, the server still stores a new P-256 request, for a page that was loaded before an update and has not been reloaded.

## Keys From the Links

Both secrets are 32 uniform random bytes, so their keys come from HKDF-SHA256 without a salt. Each link is complete on its own, and no endpoint has to answer before its token is checked.

| Purpose | Input | HKDF info |
| --- | --- | --- |
| Vault key (AES-256-GCM) | `inboxSecret` | `skysend-inbox-key` |
| Inbox auth token (32 B) | `inboxSecret` | `skysend-inbox-auth` |
| Inbox owner token (32 B) | `inboxSecret` | `skysend-inbox-owner-token` |
| Upload token (32 B) | `linkSecret` | `skysend-request-upload-token` followed by `keyHash` |
| Brief key (AES-256-GCM) | `linkSecret` | `skysend-request-brief` followed by `keyHash` |
| Seal key for the public key (AES-256-GCM) | `linkSecret` | `skysend-request-public-key` followed by `keyHash` |

In the P-256 suite the public key itself stands in place of `keyHash`, and there is no seal key.

The keys from `linkSecret` take the hash as well, so an upload link rewritten with another key is refused by the server. The info strings differ from those of [normal uploads](/developer-guide/crypto/key-derivation), so a token of a request never matches a token of a file.

## The Public Key

A public key of 1665 bytes is too long for a link, so the server stores it, encrypted:

```
sealedKey = AES-256-GCM(sealKey, nonce 12 B, aad "skysend-request-key-v2", publicKey)   1681 B
```

`openRecipient` is the only function that hands out the key a sender wraps to. It decrypts the key and compares its whole hash with the one in the link, so a server that swaps, changes or drops the key leaves a request that shows as broken and takes nothing. The encryption alone would not do that, since everyone with the upload link knows the seal key. It is there so the server does not learn the public key, see [below](#why-the-public-key-stays-out-of-the-server).

## The Vault

```
aad   = "skysend-inbox-privkey-v1" || SHA-256(briefNonce || briefCiphertext)
vault = AES-256-GCM(vaultKey, nonce 12 B, aad, plaintext)

plaintext, hybrid   0x02 || keyHash 32 B || linkSecret 32 B || seed 32 B
plaintext, P-256    0x01 || publicKey 65 B || linkSecret 32 B || privateScalar 32 B
```

Every request has a brief, so the AAD always binds one. Before hashing, the reader checks that the nonce is 12 bytes and the ciphertext has a padded length, so the same bytes cannot be split another way. A server that swaps, changes or drops the brief therefore opens no vault, and the inbox shows an error instead of a brief the requester never wrote.

Its length is fixed by the suite, 113 or 146 bytes. Opening it with the inbox link gives back the private key and everything the upload link holds, so the inbox can show the upload link again. A hybrid vault whose seed does not belong to its `keyHash` is refused. The private key of the P-256 suite is the one key in the package that is generated extractable, because its scalar has to go into the vault once. After that it is imported for `deriveBits` only.

## The Wrap

A sender seals the file secret with HPKE, RFC 9180, base mode, single shot, with the algorithms of the [suite](#suites):

```
info = "skysend-request-v2" || requestId (16 bytes of the UUID), "skysend-request-v1" for P-256
aad  = uploadId (16 bytes of the UUID)
wrap = { enc: 1665 B, ciphertext: 48 B }, enc of 65 B for P-256
```

The info and the aad bind a wrap to one request and one upload, so a server cannot move a wrap to another request or another upload. The P-256 KEM binds the ephemeral key and the recipient key into the shared secret, which stops a negated ephemeral point from opening the same wrap. The hybrid KEM does the same for its elliptic curve half.

Each suite is checked against the test vectors of its specification, and a frozen fixture for each holds the exact bytes of the formats above. The one of P-256 goes down to a complete note sent into a request.

## The Brief

What the requester asks for travels in the brief:

```
plaintext = UTF-8 JSON {"v":1,"title":string|null,"asks":["files"|"note",...],"template":object|null}
            padded with spaces to a multiple of 1024 bytes, at most 8192 bytes
brief     = AES-256-GCM(briefKey, nonce 12 B, aad "skysend-request-brief-v1", plaintext)
```

| Field | Meaning |
| --- | --- |
| `title` | Free text from the requester, at most 256 bytes |
| `asks` | What senders may send: files, a note, or both |
| `template` | Only with a note: the fields a sender fills in, a note document without values from [the note format](/developer-guide/crypto/note-format#templates) |

It comes from the link, so only someone with the upload link or the inbox can read it. The padding hides how long the title is, and whether a small template is part of it. Senders see the title and the template marked as written by the requester and not checked.

- **Mandatory.** A sender whose brief does not open sees a broken request, never a quiet request for files. Without that rule a server could drop the brief of a request that asks for a note.
- **Later versions.** `v` only goes up for a change a reader of version 1 has to refuse. A field or an ask added later is left out by an older reader, as long as one ask it knows is left.
- **Who can write one.** Anyone with the upload link derives the brief key. The vault protects the brief toward the requester, while a sender trusts it only as far as the people who hold the upload link.

## Notes in a Request

A note a sender sends is an upload like a file, with the same transports, slot, wrap and download count:

```
blob     = ECE(fileKey, note document padded with spaces to a multiple of 1024 bytes)
metadata = AES-256-GCM(metaKey, {"type":"note","size":<padded bytes>})
```

When a request asks for both, a sender sends files and a note as two uploads of one submission. Each one's metadata carries the same `submission`, 32 random hex characters, so the inbox lists them together. Every other upload into a request carries a random one of its own, so the length of its metadata does not tell a note sent alone from a note sent with files.

The files reserve both slots of the submission at init, with `X-Reserve-Next: 1` or `reserveNext` in the WebSocket init frame. Their finalize answers with a `hold`, a random token for the second slot, which the server keeps in memory for 30 minutes. The note brings it back in `X-Slot-Hold` or `hold`, so it finds its slot even when other senders filled the request meanwhile. A note that does not finish gives the slot back to its hold with the time it had left, and a hold nobody takes gives it back to the request. A restart of the server drops every hold, like every running upload, and the note then needs a free slot. The hold tells the server which two uploads form one submission, which the order and timing of the two uploads would tell it as well. It learns nothing about what they hold.

`decryptRequestMetadata` reads it, `decryptMetadata` refuses it, so a crafted normal upload never sends a download page down the path of a note. Before the inbox fetches a note, it checks that the size is padded, that the stored bytes are exactly the encrypted size, and that it is no larger than `NOTE_MAX_SIZE` plus one block. The server learns that an upload is a note from its short metadata and its padded size, never what it holds.

## Password

With a password the inbox link carries the secret after [password protection](/developer-guide/crypto/password-protection), the same Argon2id and XOR scheme a file uses, plus the 16-byte password salt. A wrong password yields wrong tokens, which the server answers like a wrong link, and the lockout counts it. The password needs at least 8 characters.

The fragment stores no Argon2id parameters, so `applyInboxPassword` always uses `INBOX_PASSWORD_ARGON2`: 64 MiB, 3 iterations, parallelism 1, frozen apart from the parameters of a file password. Other parameters need a new version byte of the inbox fragment. The frozen fixture holds an inbox link protected with the real Argon2id.

## Templates

A request template is kept in the browser that made it, in IndexedDB, and never reaches the server. It holds the asks, the note template, and optionally the title and the limits. Its note template goes through `parseTemplate` from `@skysend/note-format` on every read, from the store, a file or a link alike, so a template can never carry a value or an unclean label. A template whose brief would not fit a request is refused.

An export is JSON, `{ "kind": "skysend-request-templates", "v": 1, "templates": [...] }`, at most 512 KiB and 200 templates, sealed or not, and the export refuses to make a larger one. A link carries it base64url-encoded in the fragment of `/templates#...`, which the page takes out of the address bar at once and hands to the import in memory, never through the history. With a password the export becomes `{ "kind", "v", "sealed": { salt, nonce, ciphertext } }`: `sealWithPassword` in `@skysend/crypto` derives an AES-256-GCM key with Argon2id from the password and a random 16-byte salt, with `PASSWORD_BOX_ARGON2`, frozen parameters that match an upload password, and encrypts under a random 12-byte nonce with the AAD `skysend-request-templates-v1`. A wrong password and a changed box both fail the GCM tag and read the same. The password needs at least 8 characters, and the web app keeps a sealed and a plain export of v3.0 as a frozen fixture.

## Why the Public Key Stays Out of the Server

- A server that handed out the public key could swap in its own and read every upload.
- A server that knew it could put uploads of its own into the inbox, because base-mode HPKE does not authenticate senders.

So the public key of the P-256 suite only travels in the fragment of the upload link and inside the vault. The one of the hybrid suite lies on the server, but encrypted for the people with the link, and they check it against the hash in the link.

## What the Server Can Still Do

- **Withhold uploads.** It can drop an upload, or list fewer than arrived. No client can tell.
- **Pick the upload ID.** The sender wraps to the ID the server returns, after checking it is a UUID. The binding stops the server from moving a finished wrap, not from refusing to store one.
- **Read a rewritten link.** A mail gateway that turns `#` into `%23` sends the fragment to the server as part of the path. For an inbox link, that is the key to the vault. For an upload link, it leads to the public key, so the server could then put uploads of its own into the inbox. See the [threat model](/user-guide/security/threat-model).
- **Change the brief, with the upload link.** The brief key comes from the upload link, in both suites. A server that knows the link can encrypt another title, other asks and another note template, and the next sender sees those. It still reads no upload, and the inbox no longer opens, since the vault is bound to the brief it was made with.
- **Read a reported link.** An abuse report for a request carries its upload link, so whoever receives the report learns the public key and could put uploads into the inbox as well. Reports never take an inbox link.

## Versions

The upload fragment and the vault start with the suite byte, and the inbox fragment with a version byte, which is `0x01` for both suites. A later suite can be added next to these two without breaking existing links.

A client from before the hybrid does not know its suite byte. The CLI up to 3.8.0 calls a new upload link incomplete and gets an answer of the server for a new inbox link that asks for an update. `skysend update` solves both.
