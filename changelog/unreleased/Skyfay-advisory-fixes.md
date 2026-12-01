### 🔒 Security

- **server**: The WebSocket upload refuses an empty frame and a frame under 64 KiB that does not end the upload, since a stream of empty frames grew the heap past every memory limit and crashed the server without any login. Thanks @simonerni ([GHSA-vhxm-g864-hhqr](https://github.com/Skyfay/SkySend/security/advisories/GHSA-vhxm-g864-hhqr))
- **server**: Shares and notes store only SHA-256 hashes of their access tokens like file requests do, and the first start replaces the tokens of existing rows. A copy of the database could download, burn and delete every live share and note before. Thanks @simonerni ([GHSA-mw3x-r52w-m8fm](https://github.com/Skyfay/SkySend/security/advisories/GHSA-mw3x-r52w-m8fm))
- **server**: The database, its log, the blobs and their directories are readable by the server's user only, and existing directories get the stricter mode on start. Thanks @simonerni ([GHSA-mw3x-r52w-m8fm](https://github.com/Skyfay/SkySend/security/advisories/GHSA-mw3x-r52w-m8fm))
- **docker**: The entrypoint sets `umask 077`, so nothing the server creates on a bind mount is readable by other accounts of the host. Thanks @simonerni ([GHSA-mw3x-r52w-m8fm](https://github.com/Skyfay/SkySend/security/advisories/GHSA-mw3x-r52w-m8fm))

### 📝 Documentation

- **docs**: The backup guide takes the database with `sqlite3 .backup` under `umask 077` instead of a plain copy of the running files, and no longer claims hashed tokens for releases that stored them as they were. Thanks @simonerni ([GHSA-mw3x-r52w-m8fm](https://github.com/Skyfay/SkySend/security/advisories/GHSA-mw3x-r52w-m8fm))
