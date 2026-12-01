### 📝 Documentation

- **docs**: The environment variable reference now says that `FILE_MAX_SIZE` limits a whole upload, so several files sent at once count together.

### 🧪 Tests

- **infra**: An end-to-end test runs a server with a small `STORAGE_MAX_SIZE` and checks the notice that storage is low and the translated refusal on the upload page and the request upload page.
