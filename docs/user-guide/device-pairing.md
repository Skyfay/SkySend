# Device Pairing

Device pairing moves a share link from one device to another by a short code, like `007-8173-5091`, instead of a chat or an email. The sending device shows the code, the receiving device types it in, and the sender confirms before anything is sent. The link travels end-to-end encrypted, the server only relays it.

Pairing hands over file and note links of the same instance. It does not move files between devices directly, and it does not link devices permanently: every code is good for one link.

## Send a Link

In the browser, **Send to another device** appears next to a link that was just shared and in the menu of a share in **My Links**. It shows the code with a countdown of five minutes.

On the command line, or in the TUI under the link of a share:

```bash
skysend pair https://send.example.com/file/<id>#<key>
```

The code stays valid while nobody uses it. **New code** replaces it at any time.

## Receive a Link

On the other device, open **Receive** on the same instance (`https://send.example.com/pair`) and type the code. Dashes and spaces are optional. On the command line:

```bash
skysend receive 007-8173-5091 --server https://send.example.com
```

The TUI takes a code in the link field of its Receive tab.

The receiving device shows the link once it arrives and never opens it on its own, since opening a note uses up one of its views.

## Confirming on the Sending Device

When the right code was typed, the sending device asks whether this device may have the link and names what it claims to be, like "Firefox on Android" or "the SkySend CLI on Linux". The claim comes from the other device and is not proof, so only confirm a pairing you started yourself or with someone you trust. Without an answer within two minutes, or by the end of the 15 minutes a pairing may run, the request is rejected. Once you confirm, the screen shows that the link is being sent, which can take a moment on a slow network, and the link can no longer be taken back.

A code someone else saw over your shoulder or heard on the phone is the one case the cryptography cannot tell apart, which is what this question is for.

## Wrong Codes and Typos

- A code is a channel number, seven secret digits and a check digit, 11 digits in all unless the operator changed the length of the channel. Every code of an instance has the same length. The field sets the hyphens by itself, and a code with a digit missing or one too many is refused before anything is sent.
- The last digit is a check digit. A typo of one digit, or two digits swapped, is caught on the receiving device before anything is sent, and costs no attempt.
- A wrong code that passes the check counts as a failed attempt. The sending device then shows a new code, so every attempt meets a fresh one, and the old code stops working.
- After 10 failed attempts the pairing closes.

## What Goes Along and What Does Not

- **The password of a share is not sent.** Whoever receives a link to a share with a password needs the password too. Tell it separately.
- **The link is the whole share.** Like anyone who holds the link, the receiving device can also delete the share early, since the owner token comes from the link.
- **The server never sees the code's secret digits or the link.** It sees the channel number, which is the first group of the code, and messages it cannot read.
- The exchange uses CPaceOQUAKE, a password-authenticated key exchange with X25519 and ML-KEM-1024. Recording the traffic today does not reveal the link to a quantum computer later.

## Both Devices on the Same Address

Both devices have to use the same address of the instance. A browser on `https://send.example.com` and one on `http://192.168.1.10:3000` cannot pair, and the receiving device names the address the sender uses.

## For Operators

Pairing is on by default and needs no setup. `PAIRING_ENABLED=false` turns it off, which hides the buttons and the Receive link. `PAIRING_CHANNEL_DIGITS` sets the length of the channel at the start of a code, 3 unless set, which allows about 800 pairings at once. 2 makes codes one digit shorter and allows about 80. See the [environment variables](/user-guide/configuration/environment-variables).

The relay keeps channels in memory only, nothing goes into the database. It limits what one address can do: 3 open codes, 10 new codes, 60 lookups and 20 connection attempts per 10 minutes, and 10 failed attempts within an hour block new attempts for 10 minutes. One network (IPv4 /24, IPv6 /48) holds at most 30 channel numbers, 10 with two digit channels, and opens at most 60 new ones per 10 minutes. The instance keeps 799 channels open at once with three digits, 79 with two. Behind a reverse proxy, set `TRUST_PROXY` so these limits count real client addresses.

::: warning Known limit
Someone with addresses in many networks can still hold every channel of an instance, about 27 networks with three digit channels and 8 with two. Nobody can pair while that lasts. No link and no code is exposed, and every other part of SkySend keeps working. An instance under such an attack sets `PAIRING_CHANNEL_DIGITS=4`, which needs over 260 networks, or turns pairing off for a while with `PAIRING_ENABLED=false`.
:::

The relay endpoints are described in the [Device Pairing API](/developer-guide/api/pairing).
