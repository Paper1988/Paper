# Paper Music playback recovery

## Defaults

Paper keeps the latest active or paused playback per guild in memory. With
`REDIS_URL` configured it also writes `paper:music:v1:<botId>:<guildId>` on
changes and every 15 seconds, with a 120-second TTL. The shared cache may
fall back to memory if Redis is unreachable. Memory does not survive a restart.

Snapshots contain channel and controller IDs, encoded tracks with requester IDs,
queue order, volume, loop, autoplay, pause state and position. They do not contain
Discord voice credentials. Restrict Redis access to trusted services.

## Recovery policy

- A 15-second NodeLink session window allows the same process to reconnect.
  Paper reads each player before replaying. A matching remote track wins.
  A missing player allows a guarded rebuild. Conflicts, unknown responses and
  session failures do not authorize replay. Live streams restart at the live edge.
- Cold recovery is opt-in. Set `MUSIC_RESTORE_ON_START=true` on Paper with
  `REDIS_URL` configured. Leave it unset to keep restarts silent. This assumes
  a single active Paper owner per guild. Do not enable it on overlapping replicas.
- Startup waits 17 seconds after node readiness. Only guilds with a human in
  the original voice channel, valid permissions and no intervening playback
  qualify. Recovery runs in groups of five. A stop or disconnect retires the
  snapshot. Graceful process shutdown flushes current playback for restart.
- The developer-only Discord `/debug` command shows process totals, 5xx and 504
  counts, average music request, node and queue time, and recovery counters.
  Event streams are excluded. Snapshot counts include memory-only checkpoints.

## Staging checks

Use a dedicated guild and a single Paper instance. Queue two tracks, pause the
first, then interrupt only the node connection for less than 15 seconds. Verify
the original player position and queue. Restart NodeLink to exercise the missing
player path. Enable cold recovery, restart Paper, and verify pause, queue and
controller reuse. Repeat after stopping and after leaving the voice channel,
checking that neither case rejoins. Check /debug after each transition.

The offline tests simulate 24 hours of checkpoint ticks and 500 scheduled
guilds. They do not measure live audio continuity, CPU usage or network latency.
