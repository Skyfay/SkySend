# Toast Notification System

SkySend uses [Sonner](https://sonner.emilkowal.ski/) for in-app toast notifications. The `apps/web/src/lib/toast.tsx` module wraps Sonner with two layers:

1. **`showToast()`** - general-purpose helper supporting optional Copy and Docs action buttons.
2. **`showKnownErrorToast()`** - error-specific helper that detects known error patterns and automatically enriches them with a docs link and copy button.

## showToast()

Use `showToast()` when a toast needs action buttons (Copy or Docs). For simple toasts without buttons, call Sonner directly (`toast.error()`, `toast.success()`, etc.) - the overhead is not worth it.

```ts
import { showToast } from "@/lib/toast";

// Simple error (no buttons - use Sonner directly instead):
toast.error(t("upload.failed"));

// Error with a docs link and copy button:
showToast(t("errors.insecureContext"), {
  type: "error",
  description: rawErrorMessage,
  copyText: rawErrorMessage,
  docsUrl: "https://docs.skysend.app/user-guide/troubleshooting#...",
});
```

### Options

| Option | Type | Description |
| --- | --- | --- |
| `type` | `"error" \| "warning" \| "info" \| "success" \| "default"` | Sets the icon and color. Defaults to `"default"`. |
| `description` | `string` | Secondary text shown below the title in smaller type. |
| `copyText` | `string` | If set, a Copy button is shown that copies this text to the clipboard. |
| `docsUrl` | `string` | If set, a Docs button is shown that opens this URL in a new tab. |
| `duration` | `number` | Override the auto-dismiss timeout in milliseconds. |
| `id` | `string` | Deduplication key - a second call with the same ID updates the existing toast instead of opening a new one. |

`showToast()` always goes through Sonner's own `toast.error()` (or the matching type variant). When action buttons are needed, it passes a `ToastActionButtons` component as the `description` node, so the toast keeps the same layout, close button and animations as every other one.

## showKnownErrorToast()

Use `showKnownErrorToast()` anywhere a raw error message from the crypto pipeline is shown as a toast. It checks the message against a list of known patterns and enriches matching errors with a docs link and copy button.

```ts
import { showKnownErrorToast } from "@/lib/toast";

useEffect(() => {
  if (hook.phase === "error" && hook.error) {
    showKnownErrorToast(hook.error);
  }
}, [hook.phase, hook.error]);
```

For unknown errors it falls back to `toast.error(message)`.

### Known error patterns

| Pattern | i18n title | Docs link |
| --- | --- | --- |
| `importKey` / `crypto.subtle` / `subtle is undefined` | `errors.insecureContext` | [Troubleshooting - HTTPS required](https://docs.skysend.app/user-guide/troubleshooting#crypto-subtle-is-undefined-cannot-read-properties-of-undefined-reading-importkey) |
| `Origin not allowed` | `errors.originNotAllowed` | [Troubleshooting - Origin not allowed](https://docs.skysend.app/user-guide/troubleshooting#upload-fails-with-origin-not-allowed) |
| `S3 CORS` / `S3 unreachable` | `errors.s3CorsError` | [Troubleshooting - S3 CORS](https://docs.skysend.app/user-guide/troubleshooting#s3-downloads-fail-with-cors-error) |
| `enough free storage for this note` | `errors.noteStorageFull` | None, only the operator can make room (`NOTE_STORAGE_MAX_SIZE`) |
| `not have enough free storage` | `errors.storageFull` | None, only the operator can make room (`STORAGE_MAX_SIZE`) |

### Adding a new known error

1. Add a detector in `isInsecureContextError()` or create a new `isXxxError()` function in `lib/toast.tsx`.
2. Add the corresponding i18n key to `en.json` and `de.json`, then to all other language files with AI-generated values (see [i18n rules](#i18n)).
3. Call `showToast()` with the `docsUrl` pointing to the relevant docs article.
4. Add a row to the table above.

## ToastActionButtons component

The action buttons (Copy, Docs) live in `apps/web/src/components/ui/custom-toast.tsx` as the exported `ToastActionButtons` component. It is only used indirectly through `showToast()` and is not meant to be rendered directly.

The buttons are small outline `Button`s. Copying goes through `copyText()` in `lib/clipboard.ts`, which falls back to `document.execCommand` in HTTP contexts where the Clipboard API is unavailable.

## Toaster

The `<Toaster />` component is rendered once in `App.tsx`, ahead of the router. It is configured in `apps/web/src/components/ui/sonner.tsx`:

- **Position**: `top-center`, 84px from the top (80px on a phone), so toasts sit below the sticky header instead of covering it
- **Width**: 380px, the full width minus 16px on each side on a phone
- **Look**: Sonner's own styling is switched off with `unstyled`, and the toasts get the app's classes: the popover surface, the border, 18px corners, the lift shadow and Geist
- **Icon tile**: the Lucide icon (`AlertCircle`, `AlertTriangle`, `CheckCircle2`, `Info`) sits in a tile tinted by the toast's type: destructive for errors, warning for warnings, success for success and the accent for info
- **Close button**: inside the toast at the top right, labelled with `common.close`
- **Theme**: follows the user's color scheme (dark, light or system) via `useColorScheme()`

Positioning, stacking, swiping and timing stay Sonner's own.

## i18n

Action button labels (`Copy`, `Copied!`, `Docs`) are looked up via `common.copy`, `common.copied`, and `common.docs` in the translation files, the close button label via `common.close`. Error titles use keys in the `errors.*` namespace.

When adding a new key, add it to `en.json` and `de.json` first - those two are the source of truth. Then add AI-translated values to the remaining language files. A file whose `__meta` block has `"aiGenerated": true` needs no further tracking, a file with `"aiGeneratedKeys"` needs the new key appended to that array.
