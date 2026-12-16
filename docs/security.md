# Security and responsible disclosure

ChainSentinel is a defensive monitoring and disclosure-management project.

## Safe operating rules

- Do not exploit vulnerabilities on public contracts or attempt to access funds.
- Do not submit transactions intended to trigger or prove an exploit on a live network.
- Keep analysis isolated and resource-limited.
- Treat unverified source as unavailable evidence, not proof of safety.
- Validate project ownership and contact channels before disclosure.
- Keep outbound notification disabled until an operator explicitly enables it.
- Require human approval for disclosure content and recipient selection.
- Record scan provenance, reviewer decisions, and notification attempts.

## Intended disclosure workflow

Finding detected → evidence checked → duplicate check → severity/confidence reviewed → project contact verified → disclosure draft approved → notification sent → case tracked.

No automatic vulnerability email or Telegram message is implemented in this milestone.

## Current API exposure

The API currently has no authentication or authorization layer. Keep it on a trusted development network or behind an access-controlled reverse proxy. Do not expose the scan submission endpoint directly to the public internet. Source-bundle size limits are not a substitute for request authentication, rate limiting, or abuse protection.
