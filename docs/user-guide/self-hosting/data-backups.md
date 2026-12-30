# Data & Backups

SkySend stores persistent data in two separate locations. Both need to be backed up.

## Data Directory

The database lives in `./data` (configurable via `DATA_DIR`):

```
data/
  db/
    skysend.db          # SQLite database (upload metadata)
    skysend.db-wal      # Write-ahead log (temporary)
    skysend.db-shm      # Shared memory file (temporary)
  branding/
    logo.svg            # Your own branding assets (optional)
  tmp/
    chunks/             # Chunks of HTTP uploads in progress, emptied on start
    s3-parts/           # With S3 storage, parts still filling up once their memory is used up, emptied on start
```

`tmp/` only holds uploads that are still in progress and needs no backup.

Encrypted upload files are stored separately in `./uploads` by default (configurable via `UPLOADS_DIR`). In the Docker image, this defaults to `/uploads` as a dedicated volume:

```
uploads/
  <uuid>.bin            # One encrypted file per upload
```

## What Is Stored

| File | Contents |
| --- | --- |
| `skysend.db` | Upload metadata: IDs, tokens, salt, encrypted metadata, expiry times, download counts |
| `uploads/*.bin` | Encrypted file payloads (AES-256-GCM ciphertext). Only present when using filesystem storage. |
| `branding/*` | Branding assets you placed there yourself, for example the logo referenced by `CUSTOM_LOGO`. |

::: tip S3 Storage
When using `STORAGE_BACKEND=s3`, encrypted files are stored in your S3 bucket instead of the local `uploads/` directory. You only need to back up the `data/` directory (SQLite database). The S3 bucket should be backed up separately using your provider's tools.
:::

::: info Zero Knowledge
The database contains only encrypted metadata and SHA-256 hashes of the access tokens. No plaintext file content or file names are stored on the server. Even with full access to the data directory, an attacker cannot read the uploaded files without the share link, and cannot download, burn or delete a share or note either. Releases up to 3.3 stored the tokens of shares and notes themselves, and the first start of 3.4 replaces them with their hashes.

SkySend creates the database and the blobs readable by its own user only. Keep backups the same way, since a backup holds the same ciphertext.
:::

## Backup Strategy

### Simple Copy

Take the database with SQLite's own backup command, which gives a consistent copy while SkySend is running, and copy the uploads directory. `umask 077` keeps the copies readable by you only:

```bash
umask 077
mkdir -p ./backup-$(date +%Y%m%d)
sqlite3 ./data/db/skysend.db ".backup ./backup-$(date +%Y%m%d)/skysend.db"
cp -rp ./uploads ./backup-$(date +%Y%m%d)/uploads
```

A plain `cp -r ./data` of a running instance can catch the database and its `-wal` log at different moments. Stop SkySend first if you copy the files.

### Docker Volume

In Docker both volumes are mounted from the host:

```yaml
volumes:
  - ./data:/data
  - ./uploads:/uploads
```

Back up both host-side directories.

## Restore

To restore from a backup:

1. Stop SkySend
2. Replace the data directory with the backup
3. Start SkySend

```bash
docker compose down
rm -rf ./data ./uploads
mkdir -p ./data/db
cp -p ./backup-20250101/skysend.db ./data/db/skysend.db
cp -rp ./backup-20250101/uploads ./uploads
docker compose up -d
```

## Automatic Cleanup

SkySend automatically cleans up expired uploads. The cleanup job runs at the interval specified by `CLEANUP_INTERVAL` (default: 60 seconds).

Uploads are deleted when:
- The expiry time has passed (`expiresAt <= now`)
- The download limit has been reached (`downloadCount >= maxDownloads`)

Both the database record and the file on disk or in the bucket are removed.

The link stops working at once, also when the storage cannot delete the file at that moment. The same holds when someone deletes an upload or a file request. SkySend then keeps only the ID and the size of the file, and every cleanup run tries again for 30 days. After that it gives up and logs a warning with the name of the file, so you can delete it by hand.

Deleted records are also moved out of the SQLite log right away, so a backup taken later does not hold a burned note or a deleted share in old log pages.

On start and then once an hour, SkySend also removes the files that no record names and that nobody wrote to for over an hour, for example what an upload left that a restart or a crash cut off. With S3 storage it aborts such multipart uploads instead. The uploads directory and the bucket therefore belong to one SkySend instance.

You can also trigger cleanup manually via the [Admin CLI](/user-guide/admin-cli/commands):

```bash
skysend-cli cleanup
```
