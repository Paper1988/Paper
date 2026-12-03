# Official Email Support — proposed requirements

Status: planning only. P0 = MVP, P1 = product completeness, P2 = later enhancements. No runtime implementation in this PR yet.

## Scope

Paper-owned support, privacy and security mailboxes; not guild-owned tickets. Preserve existing ImprovMX forwarding to Proton Mail. Evaluate Resend inbound via a separate forwarding destination and outbound API. Verify provider plan limits, routing, sender authentication and real delivery before implementation; no DNS changes in this PR.

## P0

- [ ] Verify inbound routing, outbound domain authentication (SPF/DKIM/DMARC), quotas and sender/reply-to configuration.
- [ ] Receive and validate signed webhook events; fetch message body safely; normalize sender, recipients, subject, text and headers.
- [ ] Persist official cases and messages, unique case IDs, categories (support/privacy/security), status and timestamps.
- [ ] Thread replies using Message-ID, In-Reply-To, References and validated case correlation; avoid cross-case disclosure.
- [ ] Send acknowledgement once per new case; provide manual reply workflow restricted to authorized Paper operators.
- [ ] Durable idempotency, retry/backoff, delivery failure tracking, loop prevention (auto-submitted, bounces, bulk mail), spam/rate limits.
- [ ] Secure secret configuration, access control, audit events, redacted logs, retention/deletion policy and safe rendering.
- [ ] Test duplicate events, spoofed events, threading, forwarding, failure recovery and end-to-end delivery.

## P1

- [ ] Official admin dashboard: inbox, filters/search, conversation view, reply, status, assignment, priority, internal notes.
- [ ] Attachment limits, malware/type checks, private storage and authorized downloads.
- [ ] Discord staff notifications with minimal sensitive data.
- [ ] Localized reply templates, privacy/security routing and restricted access, data export/deletion workflows.
- [ ] Delivery/bounce visibility and operational alerts.

## P2

- [ ] Response/resolution metrics, reminders, SLA targets, optional classification and feedback.

## Boundaries and acceptance

Official mail data must never be exposed to guild administrators. No automatic replies to automated messages or unverified webhook events. No production rollout until provider and end-to-end checks pass. Reuse existing TypeScript/Fastify/MongoDB conventions after inspecting code; shared abstractions with guild tickets are optional, not a dependency. Dashboard repository integration to be scoped separately if necessary. No production code, credentials, DNS or deployment changes in this planning commit.
