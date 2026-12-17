### 🎨 Improvements

- **infra**: Abuse reports from skysend.app now go out through Cloudflare Email Sending from mail.skysend.app with a DKIM signature, so they no longer land in spam. The operator's reply goes straight to the reporter when an address was given.

### 🔒 Security

- **infra**: The report Worker only accepts the seven report reasons the website offers, so the comment is the one free text a caller can put into an operator's inbox.
