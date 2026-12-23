## Simnosoft POS Plus v0.1.2

### What's New
- **Offline License Activation**: Added Ed25519 offline license-key verification bound to the machine ID (`machine-uid`), with expiry checks and clock-rollback protection.
- **Feature & Expiry Enforcement**: Enforces licensed features in both Rust commands and UI; expired licenses block new bills and edits while keeping data viewing, PDF invoice export, and database backups available.
- **Activation & License UI**: Added activation screen with Machine ID copy button and license status display in Settings.
