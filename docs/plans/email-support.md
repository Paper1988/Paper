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

## Automatic inbound worker

Set `EMAIL_WORKER_ENABLED=true` and configure `RESEND_RECEIVING_API_KEY` in
Paper's environment to enable automatic processing. It defaults to disabled.
Paper uses its existing MongoDB connection to the `Js` database, on a replica
set or sharded cluster. The receiving key is required. The webhook can still
enqueue events while automatic processing is disabled.

The worker begins on MongoDB readiness. It processes one event at a time and
waits five seconds after an idle or failed poll, or while MongoDB is disconnected.
It resumes when the connection recovers. Poll failures log a fixed warning and
do not block the Discord bot. Event outcomes and safe error codes remain in
`emailEvents`.

On shutdown, including `SIGINT` and `SIGTERM`, the worker cancels polling and
lets any current operation finish. Paper allows up to 25 seconds for signal
shutdown. If the process is terminated before completion, the next worker run
can recover the event after its lease expires.

## Manual inbound worker

Run the worker against a development MongoDB replica set with synthetic email
events. The command requires an explicit `DATABASE_URI`. When testing with the
Paper API, use the same development cluster and include `/Js` in the URI.
Paper opens `Js` explicitly at startup. The worker selects the database from
its URI, which defaults to `test` if the path is empty. Set the development
Resend receiving key in `.env.local` or the process environment.

```sh
DATABASE_URI='mongodb://127.0.0.1:27017/Js?replicaSet=rs0' \
pnpm email:worker 100
```

To check connectivity and MongoDB topology before processing events, add
`--check` in place of the batch size. This check skips indexes, queue processing,
and Resend, and uses the same explicit development `DATABASE_URI`.

To process one specific synthetic email, use its Email ID from Resend Receiving:

```sh
DATABASE_URI="$PAPER_DEV_MONGODB_URI" node --import tsx src/scripts/run-email-worker.ts --email-id '<Resend email ID>'
```

The runner only considers that event, including for expired-lease recovery. An
`idle` result means the selected event is absent or currently ineligible.
Batch mode continues to claim the oldest eligible events first.

The worker creates the existing schema indexes when needed and processes up to
100 events per invocation by default. It stops when no event is due. Run it
again after the retry time to process events it put back in the queue. Neither
manual nor automatic processing sends replies.

- Each claim increments the attempt count and sets a unique token with a
  60-second lease. A subsequent run can reclaim an expired lease. If the fifth
  lease expires, the event becomes `failed` with code `lease_expired`.
- Retryable failures wait 5, 10, 20, and 40 seconds. On the fifth attempt, or
  when the provider marks an error permanent, the event becomes `failed`.
- The message and conversation changes and the transition to `processed`
  commit together. The lease must still be current when the event is updated.
  A replay for an existing provider email in the same mailbox completes the
  event without adding a second message or marking the conversation unread.
- An email can join an existing conversation when Resend reports a DMARC pass
  and its `In-Reply-To`, or `References` when there is no usable direct-reply
  header, resolves to exactly one conversation for the validated mailbox and
  sender. Ambiguous references and mail with missing or non-passing DMARC
  results start a new conversation. Subjects are never used to match threads.
- The runner prints outcome counts. Review `emailEvents.status` and
  `lastErrorCode` for details, including exhausted leases recovered during a run.
  Console output excludes message contents, addresses, provider IDs and credentials.

### Verify against development MongoDB

These tests stub Resend calls and use a randomly named disposable database on
the specified development replica set. The test connection needs permission
to read and write data, create indexes, and drop the test collections. For
an Atlas development cluster, use its connection string in
`EMAIL_WORKER_TEST_MONGODB_URI`.

```sh
pnpm build
EMAIL_WORKER_TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' \
pnpm exec mocha dist/__test__/email-worker.integration.test.js
```

For a manual check with Resend, enqueue a synthetic message through the development
webhook, then run the worker command above against that same development database.
Verify that the corresponding `emailEvents` row is `processed`, one inbound
`emailMessages` row exists for the provider ID, and it links to an
`emailConversations` row in the same mailbox. Resend webhook redelivery and a
second worker run should preserve the message count.
