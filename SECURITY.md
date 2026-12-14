# Security policy

## Reporting a vulnerability

Please report security issues privately. On GitHub, use **Security → Report a vulnerability** if available. If it is unavailable, ask a maintainer for a private contact channel without sharing exploit details. Do not post secrets, raw captures or personal data in a public issue.

Include the affected version or commit, operating system, Node version, transport, expected behavior, observed behavior and a minimal reproduction using synthetic data. The local demo in `examples/` is a good starting point. The default branch is the current maintenance target.

## Operating Lens

- Run Lens as a regular user on a trusted machine. Other processes on that machine can reach loopback services. Keep Lens behind the local loopback boundary and avoid port forwarding.
- Treat server responses, descriptions and tool annotations as untrusted input. Review arguments and targets before approving a call. Only start trusted executables via stdio.
- Local captures, conversations and imported sessions can contain credentials or business data. SQLite history is not encrypted by Lens. Keychain storage for saved credentials does not protect raw payloads.
- For temporary testing use `npm start -- --ephemeral`. Files you export and data sent to remote providers are outside that temporary store.
- Inspect exported files and screenshots before sharing. Automated masking cannot recognize every secret. If a credential is disclosed, revoke or rotate it at the provider.
