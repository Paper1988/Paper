# Official Email Support

Status: implementation in progress. P0 = MVP, P1 = product completeness, P2 = later enhancements.

## Scope

A lightweight official email inbox for Paper operators, independent of the Discord Guild Ticket System (PR #12). No shared schemas, services, permission model, lifecycle or release dependency. Preserve ImprovMX forwarding to Proton Mail and Resend inbound/outbound. Do not expose official mail to guild administrators.

## P0

- [x] Verify basic inbound forwarding and outbound delivery (user-confirmed).
- [x] Implement signed webhook connectivity probe and verify real events locally (user-confirmed).
- [x] Implement EmailService for inbound retrieval and outbound sending; build and mock tests passed (user-confirmed).
- [ ] Verify live receiving API response with a synthetic email using the redacted diagnostic script.
- [ ] Confirm SPF/DKIM/DMARC and provider quotas before production.
- [x] Design EmailConversation, EmailMessage and EmailEvent schemas from actual API response.
- [x] Persist inbound events durably with unique indexes, retries and recovery; replace process-local deduplication.
- [x] Persist email messages and conversation grouping based on Message-ID, In-Reply-To, References and validated participants; avoid cross-conversation disclosure.
- [ ] Simple inbox processing status, not ticket lifecycle or assignment.
- [ ] Send acknowledgement with stable idempotency key, loop prevention and spam controls; no replies to automated messages.
- [ ] Secure configuration, redacted logs, access control, retention and deletion policy.
- [ ] End-to-end testing, duplicate events, spoofed events, threading and failure recovery.

## P1

- [ ] Official operator dashboard API and inbox UI: search, filters, conversation view, manual reply and processing status.
- [ ] Safe HTML rendering; attachment limits, private storage, authorized access and malware checks.
- [ ] Optional localized reply templates, minimal-data notifications and privacy/security mailbox routing.
- [ ] Delivery/bounce visibility and operational alerts.

## P2

- [ ] Basic mail volume and response metrics, optional categorization and reminders.

## Live verification

Use an ID from a synthetic test message in Resend Receiving. With the receiving key in the process environment, `.env.local` (preferred), or `.env` (fallback), run:

```sh
pnpm email:check <email-id>
```

The probe only reads email and prints structural metadata, never message content, addresses, header values or credentials. Confirm actual response structure before finalizing schemas. No database writes or outgoing messages.

## Boundaries

No Guild Ticket System functionality in this PR. No production rollout until provider verification, durable ingestion, authorization and end-to-end tests pass. Keep existing DNS and deployment settings unchanged during development.

## Manual inbound worker

The worker is deliberately not started by the bot or API server. It may be run only
against a development MongoDB replica set (MongoDB transactions are required):

```sh
DATABASE_URI='mongodb://127.0.0.1:27017/paper?replicaSet=rs0' \
RESEND_RECEIVING_API_KEY='...' \
pnpm email:worker 100
```

It atomically claims either a due `pending` event or an expired `processing` lease,
using a unique lease token. A failed attempt waits 5, 10, 20, then 40 seconds; the
fifth failed attempt becomes `failed`. Completion of the conversation, message and
event is one MongoDB transaction. The runner prints only outcome counts, never mail
content, headers, addresses, provider identifiers, or credentials.

Threading is intentionally conservative: a mail can join a conversation only through
an explicit `In-Reply-To` or `References` identifier whose existing conversation has
the same validated mailbox and sender. Subject matching is never used. There is no
automatic reply, polling loop, or automatic bot startup in this phase.
