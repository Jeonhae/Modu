# Signing Keys

> **Modu signing is not configured.** Modu currently ships unsigned Windows builds:
> no Tauri updater key, Android keystore or release signing secrets are configured
> for this fork. The release workflow's `Validate Android signing secrets` step
> exits 1 without those secrets, and `publish-release` requires
> `build-android.result == 'success'`, so tag-triggered publishing is blocked until
> maintainers configure secrets or adjust the workflow. **Never read, display, copy,
> share or commit real key files or secrets** — including files under `~/.tauri/`,
> `.ssh/`, key stores, `keystore.properties` or environment variables. The paths and secret names below
> are documented guidance/examples only; do not read real key contents from this
> repository or automated tools.

This document describes how maintainers would generate and manage the two separate
signing keys used for Modu distribution: the **Tauri Updater key** (Ed25519, currently
unused because the updater was removed) and the **Android APK key** (JKS, not yet
configured).

---

## 1. Tauri Updater Signing Key (Ed25519, not currently used)

Modu has **no in-app updater**: `plugins.updater` was removed from
`src-tauri/tauri.conf.json`, `bundle.createUpdaterArtifacts` remains present but is
`false`, and `TAURI_SIGNING_PRIVATE_KEY` wiring, `.sig` signatures and `latest.json`
were removed from `.github/workflows/release.yml`. No updater key is generated or
stored in this repository.

If an updater is reintroduced in the future, its key would live at:

```bash
pnpm tauri signer generate -w ~/.tauri/modu.key
```

You will be prompted to enter a password (or leave empty for no password). This
command **requires a real TTY** — it won't work in non-interactive terminals (like
`opencode` or CI). Run it directly in your terminal.

A future setup would create/update:
- `~/.tauri/modu.key` — **private key** (never share, keep safe)
- The public key printed to stdout — copy it into `tauri.conf.json` only if the
  updater plugin and endpoint are explicitly added back.

### Store a future private key for CI

Add the private key as a **GitHub Actions secret** only when an updater is configured:

1. Go to GitHub repo → Settings → Secrets and variables → Actions → Secrets
2. Create `TAURI_SIGNING_PRIVATE_KEY` with the **content** of `~/.tauri/modu.key`
3. Create `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` with the password (if any)

The current release workflow passes neither secret to `tauri-action`. Do not add
them or create keys without maintainer approval.

### Back up the key

Store `~/.tauri/modu.key` in a secure location (password manager, encrypted USB,
etc.). **If you lose this key, existing users cannot receive future updates.** Never
copy the private key into an issue, chat, log or commit.

---

## 2. Android APK Signing Key (JKS, not configured)

Android requires all APKs to be signed with a keystore before installation or Play
Store upload. A JKS keystore is a file that contains cryptographic keys. It has two
layers of protection:

- **Keystore password** — unlocks the file itself
- **Key password** — unlocks the specific key inside (identified by alias)

They can be the same (press Enter when keytool asks for key password).

### Generate a new keystore

```bash
keytool -genkey -v \
  -keystore ~/modu-android.jks \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -alias modu-release-key
```

You will be prompted for (in order):

| # | Prompt | What to enter |
|---|--------|---------------|
| 1 | Enter keystore password | Choose one, e.g. `modu-sign` (example only) |
| 2 | Re-enter new password | Same again |
| 3 | What is your first and last name? | `Modu` |
| 4 | What is the name of your organizational unit? | (blank — press Enter) |
| 5 | What is the name of your organization? | `Modu` |
| 6 | What is the name of your City or Locality? | Your city |
| 7 | What is the name of your State or Province? | Your state |
| 8 | What is the two-letter country code? | e.g. `US`, `NP`, `IN` |
| 9 | Is CN=Modu... correct? | `yes` |
| 10 | Enter key password for \<modu-release-key\> | **Press Enter** to use same as keystore password |

Take note of these — you'll need them later. Do not commit them:

| Item | Example |
|------|---------|
| Keystore file | `~/modu-android.jks` |
| Alias | `modu-release-key` |
| Keystore password | `modu-sign` (example only) |
| Key password | `modu-sign` (same if you pressed Enter; example only) |

### Encode the keystore for GitHub

```bash
base64 -w0 ~/modu-android.jks
```

This prints a single long line of text. Copy it — this is the keystore FILE
encoded into a string that can be stored as a GitHub secret. Never paste it into
a file or chat.

### Store in GitHub repository secrets

Go to GitHub repo → Settings → Secrets and variables → Actions → Secrets.
There are 5 secrets needed if Android signing is configured. Here is what each
one is:

| Secret | What it is | Value to set |
|--------|------------|--------------|
| `ANDROID_KEY_BASE64` | The keystore **file** encoded as base64 | Paste the string from `base64 -w0 ~/modu-android.jks` |
| `ANDROID_KEYSTORE_BASE64` | **Same thing** — alternative name the CI checks as fallback | Paste the **same** base64 string |
| `ANDROID_KEYSTORE_PASSWORD` | The password that unlocks the **keystore file** | Your chosen keystore password |
| `ANDROID_KEY_ALIAS` | Which key **inside** the keystore to use | `modu-release-key` |
| `ANDROID_KEY_PASSWORD` | The password that unlocks that specific **key** | Your chosen key password |

> **Why two base64 secrets?** The CI checks `ANDROID_KEY_BASE64` first, then falls
> back to `ANDROID_KEYSTORE_BASE64` if the first is empty. Set both to the same
> value for compatibility. This is a legacy artifact.

> **Why two passwords?** `ANDROID_KEYSTORE_PASSWORD` unlocks the file.
> `ANDROID_KEY_PASSWORD` unlocks the key inside. If you pressed Enter at prompt
> 10, they are the same value. If `ANDROID_KEYSTORE_PASSWORD` is empty, CI falls
> back to `ANDROID_KEY_PASSWORD`.

### Securely back up the keystore

1. Copy `modu-android.jks` to a secure location (KeePass, encrypted USB, etc.)
2. Store the alias and both passwords alongside it
3. **Losing this keystore means you cannot update your app on users' devices who installed from GitHub releases.** Before uploading to Play Store for the first time, ensure you have at least two backups.

### Rotating keys

Since Modu is not yet on the Play Store and Android signing is not configured,
there is no user-base constraint on the signing key. If a future key is lost:

1. Generate a new keystore (see above)
2. Update the GitHub secrets with the new values
3. Users will need to uninstall the old app before installing the new one (different signature)

**After the first Play Store release**, key rotation is only possible through the
[Play Console's key upgrade process](https://support.google.com/googleplay/android-developer/answer/9842756).
Treat your upload keystore as irreplaceable from that point forward.



## 3. Consistency Between Local and CI Builds

Both keys should **never be committed to the repository**. Use GitHub Secrets for CI and
keep local copies secure. Do not read or print key contents while debugging.

For local release builds, set the environment variables before running `pnpm tauri build`:

```bash
# Updater signing (not used by Modu's current release workflow)
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/modu.key)"

# Android signing (handled via keystore.properties, not env vars; not configured yet)
# CI auto-creates src-tauri/gen/android/keystore.properties — for local,
# copy that file from CI output or create it manually:
#   storeFile=/path/to/modu-android.jks
#   keyAlias=modu-release-key
#   password=your-password
```

The current verified target is an unsigned local Windows build; no signing keys or
secrets are configured for Modu yet.
