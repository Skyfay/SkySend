### 🎨 Improvements

- **server**: With `STORAGE_MAX_SIZE` set, a page load reuses the sum of the stored files for up to two seconds instead of reading the whole upload table again. The storage warning can show up to two seconds late, while every upload start still checks the exact space.
