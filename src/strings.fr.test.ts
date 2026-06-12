import assert from 'node:assert/strict'
import { test } from 'node:test'
import { STR } from './strings.fr.js'

test('rallyCreated: WhatsApp bold markers hug the text (no "*Catan *")', () => {
  const local = STR.rallyCreated('ce soir à 20h00', null, false)
  assert.ok(local.includes('*Catan*'), `broken bold in: ${local.split('\n')[0]}`)
  assert.ok(!local.includes('*Catan *'), 'space inside the bold markers')
  const online = STR.rallyCreated('ce soir à 20h00', null, true)
  assert.ok(online.includes('*Catan en ligne*'))
})

test('help only advertises time inputs the parser accepts (always with an hour)', () => {
  const help = STR.help()
  // a bare day word with no hour would be rejected by the engine
  assert.ok(!/\(.*\bdemain\s*[,)]/.test(help), 'bare "demain" advertised in help')
  assert.ok(!/\blyoum\s*[,)]/.test(help), 'bare "lyoum" advertised in help')
  assert.ok(!/\bghodwa\s*[,)]/.test(help), 'bare "ghodwa" advertised in help')
})

test('rallyNudge without anyone left to tag has no orphaned dash', () => {
  const nudge = STR.rallyNudge('ce soir à 20h00', 2, [], '19h00')
  assert.ok(!nudge.includes(' — '), `orphaned dash in: ${nudge}`)
  assert.ok(nudge.includes('19h00'))
})
