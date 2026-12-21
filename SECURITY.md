# Security policy

## Reporting a vulnerability

Please do not open a public issue for a suspected vulnerability. Use GitHub's private vulnerability reporting for this repository when available. Include reproduction steps with secrets and personal data removed.

## Scope

This tool runs locally and should not transmit prompts, outputs, documents, environment values, or other user data. Reports about accidental secret disclosure in output, unsafe parsing, or unexpected network behavior are especially welcome.

Snapshot files are trusted input, like code: a `regex` assertion runs the pattern its author wrote against candidate outputs, so review snapshots from untrusted sources before running them. Candidate outputs are treated as untrusted data and are never evaluated as code.
