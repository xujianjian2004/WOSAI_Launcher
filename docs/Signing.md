# Launcher self-update signing (Ed25519)

The launcher verifies its own updates. A release carries a small signed manifest —
`update-manifest.json` (the authoritative asset list: name / sha256 / size, bound to
a tag) and `update-manifest.json.sig` (a detached Ed25519 signature over the
manifest bytes). The trust anchor is the pair of public keys embedded in
`electron/update-signature.cjs`; a mirror or a network path can no longer fabricate
an update, because it cannot produce a signature that verifies.

## Current status: WIRED, NOT ENFORCED

`ENFORCE_UPDATE_SIGNATURE = false`. The whole chain is implemented and unit-tested,
but the embedded keys are a **TEST keypair** and enforcement is off:

- A release that ships a valid signed manifest gets verified and used.
- A release with no manifest, or a manifest that fails verification, falls back to
  the existing hardened path (GitHub host allowlist + sha256). Updates keep working.

Flip it to `true` only after the production keys below are provisioned.

## Where the keys live

- **Public keys (verifier):** `electron/update-signature.cjs` → `UPDATE_PUBLIC_KEYS`
  (base64 SPKI DER, primary + backup). This file ships in the app.
- **Private key (signer):** OUTSIDE the repository. Default location:
  `%LOCALAPPDATA%\wosai-launcher\signing\update-signing-<primary|backup>.key`
  (the test pair is under `…\signing\test\`). Overrides:
    - `WOSAI_SIGNING_KEY` — absolute path to a specific PKCS#8 PEM
    - `WOSAI_SIGNING_KEY_DIR` — base directory
    - `WOSAI_SIGNING_SET=test` — use the `test\` subdir
      `scripts/publish-release.cjs` refuses any key that resolves to a path inside the
      repo, and never commits the private key (`*.key` / `*.pem` are gitignored, and
      `scripts/security-audit.cjs` blocks them from ever entering history).

## How publishing works

`npm run release:publish` builds the manifest and signs it automatically when a
matching private key is configured; it also self-checks that the signing key's
public half is one of the embedded `UPDATE_PUBLIC_KEYS`, and refuses to publish if
not. With no key configured (current state) it logs `[publish] 本次发布未签名` and
publishes unsigned. The manifest + signature are added to `SHA256SUMS`, uploaded,
and remote-verified like every other asset.

## Switching from TEST keys to production (do this in order)

1. Generate a production keypair (into the repo-outside signing dir):
    ```
    node scripts/update-signing.cjs gen primary
    node scripts/update-signing.cjs gen backup
    ```
    Each prints `public_b64=…` — copy both into `UPDATE_PUBLIC_KEYS` in
    `electron/update-signature.cjs` (replacing the two TEST entries).
2. **Back up both private keys offline and encrypted** (password manager / hardware
   token / printed-hex-on-paper in a safe). Two copies, two locations. A lost private
   key with an enforced client means you can never push another update; a leaked
   private key is a supply-chain compromise you cannot revoke.
3. Set `ENFORCE_UPDATE_SIGNATURE = true`, run the full test suite and a real build.
4. Publish normally. From this release on every release must be signed — enforcing
   is a one-way door for clients that already run the enforcing build.

## Rotation / recovery

- If a key is compromised, replace its entry in `UPDATE_PUBLIC_KEYS` and publish a
  new build; clients on the old key stop updating (they must be re-installed with a
  new binary). Keeping a primary + backup slot lets a planned rotation go through
  without a manual reinstall window.
- Verification failing is a HARD STOP with no user-facing bypass by design — any
  "ignore signature" escape hatch is the exact prompt an attacker would rely on.
  A genuine failure resolves via direct download from the release page, not by
  turning verification off.

## What enforcement does NOT cover

- A compromised signing key (see backup discipline above).
- Roll-forward to an older legitimately-signed release is blocked by the tag/replay
  binding (`assertManifestFresh`), but availability of the update still depends on
  a reachable GitHub host or configured mirror.
