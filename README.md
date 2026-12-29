# BetterBudget Desktop

A native Windows desktop personal finance, retirement projection, net worth, and physical asset manager built with **Tauri v2** and **Rust**.

## Features

- **Exact Decimal Financial Engine (`rust_decimal`)**: Monthly & yearly cash flow, Traditional vs. Roth 401(k)/IRA tax treatment, IRS annual limit rollovers, IRA lump-sum ledgers, and compound retirement projections.
- **Net Worth & Asset Tracking**: Multi-account balance history, credit cards/lines, purchases, and hierarchical Physical Assets with explicit toggles for **Parts Lists**, **Base + Accessories**, **Serial #**, and **Trading Card Metadata** (plus Collectr/TCGplayer CSV import).
- **Photo Gallery & Local LAN Photo Drop**: Built-in `380px` cached thumbnail gallery with full-res lightbox and an on-demand local Wi-Fi **Photo Drop** QR receiver (strict extension + magic-byte image validation, 1-click attach to any Asset or Purchase).
- **Desktop Security**: Argon2id master password lock, persistent 7-day sessions, TOTP 2FA with QR setup, and Windows Credential Manager (DPAPI) secret storage.
- **Exports & Google Drive Sync**: Offline JSON, CSV, Excel (`.xlsx`), and Complete ZIP backup/restore, plus desktop OAuth2 loopback Google Drive sync.
- **In-App Updates**: Built-in GitHub Releases update checker and 1-click self-updater.

## Building from Source

Requires Rust (`cargo`) and Windows WebView2 (pre-installed on Windows 10/11). No Node.js required.

```powershell
cd src-tauri
cargo test
cargo build --release
```
