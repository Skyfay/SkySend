### ✨ Features

- **server**: Device pairing relays a share link from one device to another by a short code, turned off with `PAIRING_ENABLED=false`. `PAIRING_CHANNEL_DIGITS` sets how many digits the channel at the start of a code has, 3 unless set. ([#132](https://github.com/Skyfay/SkySend/issues/132))
- **web**: Send to another device shows a code for a file or note link, and the new Receive page takes it on the other device after the sender confirms. ([#132](https://github.com/Skyfay/SkySend/issues/132))
- **client**: `skysend pair` sends a link by a code and `skysend receive` takes one, both also in the TUI. ([#132](https://github.com/Skyfay/SkySend/issues/132))
- **crypto**: The pairing code is checked with CPaceOQUAKE, a password exchange with X25519 and ML-KEM-1024, so the link stays safe from a quantum computer too. ([#132](https://github.com/Skyfay/SkySend/issues/132))

### 📝 Documentation

- **docs**: New page on device pairing, with its commands in the CLI reference and its relay in the API reference.

### 🧪 Tests

- **infra**: End-to-end tests pair two browsers and the CLI with a browser, including wrong codes, a refusal and a frozen tab.
