# Environment Variables & Secret Management

## Overview

StorePilot uses a configuration file (`config.js`) to manage sensitive values like API keys and Firebase credentials. This file is **gitignored** and never committed to source control.

## Quick Start

```bash
# 1. Copy the template
cp config.example.js config.js

# 2. Open config.js and fill in your real values
# 3. The app works immediately — no build step required
```

## Files

| File | Committed? | Purpose |
|---|---|---|
| `config.example.js` | Yes | Template with placeholder values |
| `config.js` | **No** (gitignored) | Real API keys and configuration |
| `.env.example` | Yes | Template for server-side / CI variables |
| `.env` | **No** (gitignored) | Real environment variables |
| `.gitignore` | Yes | Protects secrets from being committed |

## How It Works

1. `config.js` defines a global `APP_CONFIG` object with all sensitive values
2. `firebaseConfig.js` reads from `APP_CONFIG.firebase` instead of hardcoding values
3. `config.js` is loaded via `<script>` tag before all other services
4. If `config.js` is missing, the app falls back to defaults (Firebase disabled)

## Why .env Files Must Never Be Committed

- API keys grant access to paid services (Firebase, OpenAI, Stripe)
- Leaked keys can be exploited by anyone with access to the repository
- GitHub scans for leaked secrets and may flag or revoke exposed keys
- `.gitignore` prevents accidental commits, but always verify before pushing

## Adding a New Service

1. Open `config.example.js`
2. Add a new section:

```javascript
// ── New Service (future) ────────────────────────────────
newService: {
  apiKey: '',
  secretKey: ''
}
```

3. Open `config.js`
4. Add the same section with real values
5. If the service is server-side only, also add to `.env.example`:

```
NEW_SERVICE_API_KEY=
NEW_SERVICE_SECRET_KEY=
```

## Protected Files

The following are all gitignored and will never be committed:

- `.env`, `.env.local`, `.env.*.local`
- `config.js`
- `node_modules/`
- OS and IDE files

## CI/CD Integration

For CI pipelines, set repository secrets in GitHub:

1. Go to **Settings → Secrets and variables → Actions**
2. Add each variable (e.g., `FIREBASE_API_KEY`)
3. Reference in workflows as `${{ secrets.FIREBASE_API_KEY }}`

The `.env.example` file documents which variables may be needed.
