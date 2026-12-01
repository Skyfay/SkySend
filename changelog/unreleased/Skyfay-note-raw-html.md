### ✨ Features

- **web**: Markdown blocks in notes render the HTML that GitHub allows, like `<details>`, `<kbd>` or `<br>`, and filter out everything else such as scripts, styles, forms, iframes and event handlers. ([#119](https://github.com/Skyfay/SkySend/issues/119))

### 📝 Documentation

- **docs**: The first steps guide lists which HTML a Markdown block renders and what it removes. ([#119](https://github.com/Skyfay/SkySend/issues/119))

### 🧪 Tests

- **web**: The crafted note tests send HTML attacks through a Markdown block, including SVG event handlers, `javascript:` links, forms, iframes, inline styles and mutation XSS, and check that GitHub's allowed HTML still renders.
