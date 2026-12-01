# Music subsystem v3 migration

## Goal

Move Paper's music subsystem behind a provider-neutral boundary before replacing
Moonlink.js with `lavalink-client`. The v3 release should preserve current user
workflows while making the Lavalink client an implementation detail.

## Why this is needed

The original implementation exposed Moonlink types and player objects across
commands, buttons, menus, event handlers, renderers, API routes, and controller
utilities. Player metadata was also stored in Moonlink's `player.data`. A direct
library swap would therefore touch many unrelated modules at once.

## Target architecture

```text
Commands / Buttons / Menus / API
              |
          MusicManager
              |
         MusicAdapter
              |
      LavalinkClientAdapter
              |
           NodeLink
```

Paper-owned models (`MusicTrack`, `MusicPlayerSnapshot`, and related types)
are the only music types allowed above the adapter boundary. Provider objects
must remain inside their adapter.

## Migration stages

1. **Foundation:** introduce normalized music models and the adapter contract.
   This stage must not change runtime behavior.
2. **Compatibility adapter:** implement the contract over the existing
   Moonlink manager. Move provider event translation and player metadata
   handling into that adapter.
3. **Paper facade:** add a MusicManager owned by PaperClient, then migrate
   commands, buttons, menus, renderer, controller, and API consumers incrementally.
4. **New provider:** implement the same contract with `lavalink-client`,
   configure its NodeLink integration, and validate feature parity.
5. **Cutover:** remove Moonlink dependencies and legacy event wiring after
   regression tests pass.

## Existing behavior to preserve

- Search and playlist results
- Queue insertion, shuffle, and display
- Play, pause, resume, stop, skip, previous, and seek
- Volume, track/queue repeat, and autoplay
- Progress updates and the Discord music control message
- Saved playlists and guild music settings
- Queue-end auto-leave and player cleanup
- Node connection, reconnect, and error reporting

## Current implementation status

- [x] Provider-neutral domain types and adapter contract
- [x] Initial Moonlink compatibility adapter
- [x] Route core node connect/disconnect/error events through the adapter
- [x] Move remaining Moonlink event consumers behind the adapter
- [x] Move controller message ID and player timers into Paper-owned MusicSessionManager
- [x] Add PaperClient-owned MusicManager facade
- [x] Route node lifecycle subscriptions and controller player lookup through MusicManager
- [x] Migrate the `/music play` command to MusicManager
- [x] Migrate controller, renderer, state and utility helpers to normalized types
- [x] Migrate remaining command and component consumers to MusicManager
- [x] Add the lavalink-client / NodeLink adapter
- [x] Retire the legacy Moonlink adapter and provider switch

## State ownership

PaperClient now owns a MusicSessionManager keyed by guild ID. It stores the
control-message ID, progress-update timer, and queue-end timeout independently
from Moonlink player data. Session timers are cleared when replaced, and the
session is removed when the player is destroyed or auto-leaves.

## Non-goals for the first stage

- No user-facing feature changes
- No NodeLink-only feature rollout (filters, lyrics, chapters, or extra sources)
- No dependency replacement until the compatibility layer and parity tests
  are ready

## Verification checklist

- [x] TypeScript build succeeds
- [x] Basic adapter and session regression tests pass
- [x] Offline playback controls, queue ordering, and guild isolation tests pass
- [x] Offline provider initialization, raw listener cleanup, reconnect events, and autoplay race tests pass
- [x] Offline Redis fallback, concurrent cache writes, and TTL tests pass
- [ ] Real Redis integration tests pass
- [ ] Full adapter contract and runtime tests pass
- [ ] Multi-guild playback and concurrent searches work
- [ ] Voice connection and reconnect behavior is verified
- [ ] Queue and loop behavior matches current production behavior
- [ ] Progress UI and message cleanup are verified
- [x] API and developer node diagnostics are migrated
- [x] No provider-specific runtime imports remain outside adapter implementations

## Provider cutover

The maintainer reported that playback and the listed playback controls appeared
to work in live testing on 2026-12-01. YouTube source resolution rejected some
requests independently of the adapter. This is a maintainer-reported smoke test,
not a comprehensive independently executed live integration suite.

Lavalink Client is now the only provider. Keep the existing NODELINK_HOST,
NODELINK_PORT and NODELINK_PASSWORD configuration. MUSIC_PROVIDER is no longer
used; rollback requires reverting the cutover commit rather than setting a flag.
The production deployment is unchanged until the release is deployed.

Offline regression tests use mocked player operations and do not establish a
Discord voice connection or NodeLink session. Redis fallback is process-local
and remains active until the cache is reset or the process restarts.

## Dashboard API integration (deferred)

- The maintainer-confirmed target for Dashboard API changes is
  `redesign/components-v2` (`origin/redesign/components-v2`).
- The API in `refactor/music-adapter-foundation` is incomplete and must not
  be treated as the authoritative Dashboard API or replace the target branch's
  existing routes wholesale.
- After music-provider validation, integrate the MusicManager changes into
  the target branch's existing API, preserving its complete route contracts
  and Dashboard functionality. Verify frontend/backend compatibility there.
- PR #9 is obsolete and is not an integration target. Do not modify main.

## Deprecated music bridge

All source imports of `src/Systems/Music.ts` have been migrated to the
concrete modules. The shared `deleteMessageAfter` helper now lives in
`src/libs/utils/messageUtils.ts`. The unused bridge has been removed after migration; consumers now import
the concrete modules directly.
