import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const source = readFileSync(new URL('../src/utils/farm-calculations.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
const module = { exports: {} }
new Function('module', 'exports', outputText)(module, module.exports)
const { landUpgradeRows, buildingUpgradeRows } = module.exports

test('land costs reject missing intermediate or target levels instead of underquoting', () => {
  const rows = [{ land_id: 1, level: 2 }, { land_id: 1, level: 4 }]
  assert.equal(landUpgradeRows(rows, 1, 1, 4), null)
  assert.equal(landUpgradeRows(rows, 1, 1, 3), null)
  assert.deepEqual(landUpgradeRows(rows, 1, 1, 2), [rows[0]])
  assert.equal(landUpgradeRows(rows, 1, 1.5, 2), null)
})

test('building totals follow next IDs across numbering changes, and reject broken chains', () => {
  const rows = [{ id: 1001, nextId: 9002, level: 1 }, { id: 9002, nextId: 9003, level: 2 }, { id: 9003, level: 3 }, { id: 1002, level: 2 }]
  assert.deepEqual(buildingUpgradeRows(rows, 1001, 3).map(row => row.id), [9002, 9003])
  assert.equal(buildingUpgradeRows(rows, 1001, 4), null)
  assert.equal(buildingUpgradeRows([{ id: 1, nextId: 1, level: 1 }], 1, 2), null)
})
