# Threat Model

This document describes the threat model for SkySend, outlining what it protects against and what is out of scope.

## Actors

### Uploader
The person who uploads a file and generates a share link.

### Recipient
The person who receives the share link and downloads the file.

### Server Operator
The person or organization running the SkySend instance.

### Network Attacker
An attacker who can observe or modify network traffic between client and server.

### Storage Attacker
An attacker who gains access to the server's filesystem or database.

## What SkySend Protects Against

### Compromised Server
**Threat**: The server operator or an attacker with server access reads uploaded files.

**Mitigation**: All files are encrypted client-side with AES-256-GCM before upload. The encryption key is never sent to the server - it exists only in the URL fragment. The server stores only ciphertext.

**Result**: Even with full database and filesystem access, an attacker cannot decrypt files without the share link. Changing the code the instance serves is a different attack, see [A Malicious Instance Serving Modified Code](#a-malicious-instance-serving-modified-code).

### Passive Network Observation
**Threat**: An attacker intercepts traffic between the client and server.

**Mitigation**: When using HTTPS (strongly recommended), all traffic is encrypted in transit. The URL fragment (`#secret`) is never included in HTTP requests, so it cannot be observed even in TLS termination logs.

**Result**: The encryption key is not visible to network observers.

### Recording Now, Decrypting Later
**Threat**: Someone keeps a copy of encrypted data today and decrypts it once a quantum computer breaks elliptic curves.

**Mitigation**: Files and notes use AES-256-GCM with keys from a 256-bit secret, without elliptic curves. An upload into a [file request](/user-guide/file-requests#encryption) has its key locked with ML-KEM-1024 and the elliptic curve P-384 together.

**Result**: Even someone who copied the server's data **and** knows the upload link of a request cannot read what was sent into it, as long as one of the two methods holds. A request from before this change uses the elliptic curve P-256 alone and does not have this protection, so create a new one where it matters. What a request asks for can be read by anyone with its upload link, now and later.

### Brute-Force Token Guessing
**Threat**: An attacker tries to guess auth tokens to download files.

**Mitigation**: Auth tokens are derived from 256-bit secrets via HMAC-SHA256. Token verification uses constant-time comparison to prevent timing attacks.

**Result**: Brute-forcing a 256-bit key space is computationally infeasible.

### Brute-Force Password Guessing
**Threat**: An attacker tries to brute-force the password on a password-protected upload.

**Mitigation**: Password-derived keys use Argon2id (64 MiB memory, GPU-resistant). The server releases the encrypted metadata of a password-protected upload only after a correct password, so someone with the link has nothing to test guesses against offline. Every guess has to pass the password check or the download, which share one lockout per IP and upload. Behind a reverse proxy, the client address comes from its headers only on a connection from `TRUSTED_PROXIES`, so a guesser who reaches the server port directly cannot pick a new address for every guess. New passwords need at least 8 characters.

**Result**: Online brute-force is impractical due to the lockout and rate limiting. Offline brute-force needs the link and the server's database together, and even then costs one Argon2id run per guess, which puts 8 random characters out of reach for years.

### Upload Abuse (Storage Exhaustion)
**Threat**: An attacker uploads large amounts of files or notes to fill the server's disk.

**Mitigation**: Quotas per sender for files and notes (`FILE_UPLOAD_QUOTA_BYTES`, `NOTE_UPLOAD_QUOTA_BYTES`, HMAC-hashed IPs with daily rotation), limits for everything stored (`STORAGE_MAX_SIZE` for files, `NOTE_STORAGE_MAX_SIZE` for notes), maximum file and note sizes, rate limiting, and automatic expiry/cleanup.

**Result**: Notes take at most 10 GB unless the operator changes that. Files are bounded only once the operator sets a limit, since both quotas and `STORAGE_MAX_SIZE` are off by default. A public instance should set all of them. A storage limit protects the disk, not the service: someone who fills it keeps others from sharing until space is freed, which the quotas make harder.

### IP Tracking via Quotas
**Threat**: The quota system could be used to track users by IP.

**Mitigation**: IPs are hashed with HMAC-SHA256 using a key that lives in memory only and rotates daily. When the key rotates or the server restarts, the entire quota store is cleared. No plaintext IPs are ever stored, and neither is the key, so the hashes in a copy of the database cannot be turned back into addresses.

**Result**: IP addresses cannot be recovered from quota records, and tracking across days is impossible.

## What SkySend Does NOT Protect Against

### Compromised Client
If the uploader's or recipient's device is compromised (malware, keylogger), the attacker can access plaintext files. SkySend cannot protect against endpoint compromise.

### A Malicious Instance Serving Modified Code
The web app, its scripts and its Service Worker come from the instance you open. An operator who changes that code, or anyone who takes over the server or its reverse proxy, can make the browser hand over what it decrypts: the key in a link, a password you type, the files and notes you open and an inbox you open. Shares and notes you do not open stay encrypted, with one exception: **My Links** keeps the link of every share, note and file request made in this browser, and modified code can read those links. Nothing is at risk while the instance serves the published code. Every end-to-end encrypted web app shares this limit, because a browser runs whatever code the site sends.

What to do about it:

- Use an instance whose operator you trust, or [run your own](/user-guide/self-hosting/docker). The official instances are operated by the SkySend project.
- The [CLI client](/user-guide/client-cli/) is shipped on its own and runs no code from the instance. It sends and receives files and notes, sends files into a [file request](/user-guide/file-requests) and opens its inbox. Only creating a request needs the web app.

### Share Link Interception
If the share link is sent over an insecure channel (e.g., unencrypted email, public chat) and intercepted, the attacker can download and decrypt the file. Users should share links through secure channels.

### Link Rewriting by Mail Security Gateways

Choosing the transport is the sender's decision, and SkySend cannot influence it. A link posted publicly or sent through a channel that reads along is outside the product's control.

The recipient's mail infrastructure is a different case, because the sender has no say in it. Microsoft Defender Safe Links, Proofpoint URL Defense, and Mimecast rewrite links after the message has left the sender. Two outcomes are possible:

- **The fragment is percent-encoded** (`#` becomes `%23`). The key then arrives as part of the request path, so the server, the reverse proxy, and any CDN see it in the request line. SkySend repairs the link in the browser and truncates its own request log at the resource ID, but the exposure itself cannot be undone, and logs in front of the application are the operator's responsibility.
- **The fragment is dropped**. The key never reaches the browser and the link cannot be recovered at all.

Either way, the gateway operator holds the full original URL, since the link was in the message body when it passed through their systems.

#### What the instance operator can do with it

Decrypting an upload takes three separate pieces, and a rewritten link puts all of them in reach of whoever runs the instance:

| Piece | Where it lives |
| :--- | :--- |
| The secret from the URL fragment | The reverse proxy or CDN access log |
| The HKDF salt | The database |
| The ciphertext | The blob storage |

**Without a password, that is enough.** An operator who holds the access log plus backups of the database and the blob storage can decrypt the upload, including after the sender deleted it. Deleting removes the live copy, it does not reach into a backup.

**With a password, it is not enough.** The URL fragment carries only the raw secret. The keys that actually decrypt anything are derived from that secret combined with an Argon2id hash of the password, and the password never leaves the browser, so the server stores neither it nor a hash of it. The same operator would have to brute force the password offline at 64 MiB of memory and three iterations per guess, which is why new passwords need at least 8 characters. A short password from before that rule falls far faster.

#### What to do

**After the fact**, a new link is not a remedy, because the exposed secret stays exposed. Ask the sender to delete the upload, which removes the ciphertext that secret unlocks. On an instance without backups that closes the case, and a one-time download link that was already used is gone anyway. Against an operator who keeps backups, deletion only narrows the window.

**Before the fact**, add a password and send it through a separate channel. That is the only measure which survives the exposure completely, because it keeps one required piece off the server entirely.

### Malicious File Content
SkySend does not inspect or scan file contents. It encrypts and stores whatever the user uploads. SkySend is not responsible for malicious file content.

### Unknown Senders in a File Request
Anyone with the upload link of a [file request](/user-guide/file-requests) can upload into it, and nothing identifies them. The inbox marks every upload as unverified and cleans file names before showing them, but it cannot tell a wanted file from an unwanted one. Equally, a sender cannot verify who wrote the title of a request, which is why the upload page marks it as not checked. An instance operator who also knows the upload link can replace the title, what the request asks for and the note template with their own, and the next sender sees those. That does not let them read what is sent, and the inbox no longer opens then. Hand out upload links only to the people you ask, and open only what you expected.

### Metadata Leakage (File Size)
The server knows the encrypted file size, which reveals the approximate original file size. This is inherent to any file transfer system. File names and types are encrypted, and their metadata is padded to whole kilobytes, so its length does not reveal how long a file name is. Notes are padded the same way, so a note's size does not reveal how long a password in it is.

### Server Availability
SkySend does not provide redundancy or high availability. If the server goes down, files are unavailable until it recovers.

### Links Kept in This Browser
**My Links** works without an account because the browser keeps the full links in its own storage (IndexedDB): the key of every share and note, the inbox key of every file request without a password, and the file names and request titles in plain text. Anyone who can read the browser profile, or who uses the same browser profile after you, can open and delete them. Signing out of an instance with login does not remove them. Use a private window for shares you do not want to keep, or remove an entry from **My Links**. A link with a password is kept only in its protected form, so it opens nothing without the password.

### Long-Term Secret Storage
Share links contain the encryption key. If a share link is stored long-term (e.g., in chat logs, bookmark managers, browser history), anyone who later accesses it can download the file (until it expires).

## Recommendations

1. **Always use HTTPS** - Deploy behind a reverse proxy with TLS to protect traffic in transit
2. **Share links securely** - Use end-to-end encrypted messaging to share links
3. **Set short expiry times** - Files should expire as soon as they are no longer needed
4. **Use low download limits** - Set the download limit to the number of intended recipients
5. **Use password protection** - For sensitive files, add a password and share it through a separate channel, which also covers links rewritten by a mail security gateway
6. **Keep SkySend updated** - Apply updates promptly for security fixes
