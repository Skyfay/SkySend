### 🔒 Security

- **server**: The WebSocket upload refuses an empty frame and a frame under 64 KiB that does not end the upload, since a stream of empty frames grew the heap past every memory limit and crashed the server without any login. Thanks @simonerni ([GHSA-vhxm-g864-hhqr](https://github.com/Skyfay/SkySend/security/advisories/GHSA-vhxm-g864-hhqr))
