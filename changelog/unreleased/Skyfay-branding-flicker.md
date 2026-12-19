### 🐛 Bug Fixes

- **web**: A reload no longer shows the SkySend name, logo and green accent for a moment before the custom branding of an instance appears. The server writes the public config into the page, so the first render already uses the instance's title, logo, color and services.
- **server**: The favicon of a page is the `CUSTOM_LOGO` from the start, instead of the SkySend logo until the app has loaded.

### 🧪 Tests

- **infra**: An end-to-end test checks that the first render of an instance with custom branding shows its title, logo and color without waiting for the config.
