# Security

## Reporting a vulnerability

Please [report suspected vulnerabilities privately through GitHub Security Advisories](https://github.com/cmerkle/Brewlab/security/advisories/new)
instead of opening a public issue. Include the affected version, the conditions needed to reproduce
the issue, and steps to reproduce it. Please don't include real credentials, API tokens, private
backups, or other people's data in a report.

Use the latest released version and review the release notes when updating. Unreleased development
branches may change without notice.

## Deployment and sign-in

**Sign-in is off by default.** While it is off, anyone who can reach Brewlab can read and change
all of its data. Enable sign-in under **More → Settings → Household** if more than one person can
reach the instance. Each signed-in person has an account; household admins control sharing and
household-wide settings.

Even with sign-in enabled, Brewlab is intended for a private network or VPN, not direct public
internet exposure. If you use a public hostname, use HTTPS and require additional authentication
at your reverse proxy. Never forward Brewlab's port directly on your router. Configure
`TRUST_PROXY_HOPS` correctly for your proxy so secure cookies and sign-in limits work as intended.
See the [README](README.md) for deployment guidance.

OIDC and LDAP are optional. Automatic account linking trusts the provider's usernames and, for
OIDC, verified email claims; disable automatic matching if that trust is not appropriate. Use a
trusted TLS connection to your provider. LDAP's self-signed certificate and unencrypted-bind
options weaken transport security and should only be used when their risks are understood. See
the [household guide](docs/HOUSEHOLD.md) for configuration and recovery.

Disabling a sign-in method prevents new sign-ins through it, but does not revoke existing browser
sessions or API tokens. If someone loses access to the household or directory, also sign out their
devices and revoke their API tokens as appropriate. API tokens act with their owner's permissions;
keep them private and choose an expiry that fits their use.

## Data, credentials and backups

- AI, SMTP and directory credentials entered in the app are kept in `/data/secrets.json` with
  owner-only permissions and are not returned by the API or included in database backups and
  JSON exports. Environment variables can also provide credentials.
- Database snapshots and exports contain household data and should be protected. Database
  snapshots also contain authentication-related records. Uploaded photos and `secrets.json` are
  separate from database snapshots, so back them up separately if needed.
- The link importer rejects private, loopback and link-local destinations, including on redirects,
  and checks DNS addresses at connection time to reduce DNS-rebinding risk.

See [Data and backups](README.md#data-and-backups) for backup and restore instructions.
