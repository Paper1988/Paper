import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const voice = createRequire(require.resolve('@discordjs/voice'))
const { OpusEncoder } = voice('@discordjs/opus')
const encoder = new OpusEncoder(48000, 2)
const frame = Buffer.alloc(960 * 2 * 2)
assert.equal(encoder.decode(encoder.encode(frame)).length, frame.length)
console.log('Opus round trip OK')
