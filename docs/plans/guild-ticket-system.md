# Guild Ticket System — proposed requirements

Status: planning only. P0 = MVP, P1 = product completeness, P2 = later enhancements. No runtime implementation in this PR yet.

## Scope
Multi-tenant Discord guild support tickets. Distinct from Paper's official email support. Use Components V2 where supported; align integration with the existing redesign/components-v2 work without modifying it in this PR.

## P0
- [ ] Guild configuration: enable/disable, support roles, target categories, naming, limits, logging channel, sensible defaults.
- [ ] Publish and maintain ticket panels with buttons/select menus and modal intake.
- [ ] Create private ticket channels with explicit permission overwrites, requester and configured staff access; verify bot permissions and failure handling.
- [ ] Store guild-scoped tickets and panel configuration; unique IDs, status, requester, channel and timestamps.
- [ ] Close, reopen and delete with authorization, confirmation for destructive actions and consistent lifecycle transitions.
- [ ] Enforce per-user/guild limits, cooldowns, concurrency-safe creation and idempotent interactions.
- [ ] Validate every interaction/API operation against guild and role permissions; prevent cross-guild access.
- [ ] Handle deleted channels/roles, missing permissions, partial failures and restarts; reconcile orphaned resources.
- [ ] Test permissions, duplicate creation, lifecycle, restart recovery and Discord limits.

## P1
- [ ] Claim/unclaim/transfer, add/remove participants, categories and priorities.
- [ ] Multiple panels, customizable forms and required fields, localized components and messages.
- [ ] HTML transcripts with escaped content, authorized delivery/access, retention limits and deletion policy; verify message-content availability and applicable Discord policy.
- [ ] Audit logs, staff notifications, configurable close reasons and transcript settings.
- [ ] Guild dashboard: panel editor with Components V2 preview, settings, role/category selectors, authorized ticket list and management.
- [ ] Accessible interfaces and actionable permission/configuration errors.

## P2
- [ ] Idle reminders and optional auto-close; configurable SLA targets.
- [ ] Staff and ticket metrics, satisfaction feedback, optional advanced routing.

## Boundaries and acceptance
Guild data must be isolated by guild ID and authorization, including transcripts and dashboard routes. Do not grant unnecessary permissions or expose private conversations publicly. Use existing TypeScript/discord.js/MongoDB/Fastify conventions after inspecting the code. Optional shared abstractions with official email support must not couple release schedules or security boundaries. Rebase/coordinate with Components V2 before implementation; no changes to active music or redesign branches. No runtime code or deployment changes in this planning commit.
