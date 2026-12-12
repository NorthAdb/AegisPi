// Run from the AegisPi ac333f0 repository root with Node 22.23.5.
// No argument: reconstruct the stored conflict scores. Example claim: v2 topicFP 0
// A claim requires an explicit branch, unit and expected count. No inference from prose.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const {axisAFixtures: fixtures} = await import(pathToFileURL(resolve('evals/cognitive-bench/axis-a-fixtures.ts')).href)
const {pipeline, fork} = JSON.parse(readFileSync('docs/v3/eval-reports/axis-a-live.json', 'utf8'))
const known = new Set(fixtures.map(f => f.id))
assert.equal(known.size, fixtures.length)
const total = fixtures.length
const negatives = fixtures.filter(f => !f.conflicts.length).length
const scores = {}
for (const [arm, x] of Object.entries({pipeline, v1:fork.v1, v2:fork.v2})) {
  const rows = new Map(x.perSample.map(p => [p.id, p]))
  assert.deepEqual(new Set(rows.keys()), known)
  assert.equal(rows.size, x.perSample.length)
  const hit=[], extra=[], miss=[], negFP=[]
  for (const {id, conflicts:gold} of fixtures) {
    const actual=rows.get(id).conflicts
    assert.ok(!gold.includes('unrecognized'))
    for (const a of actual) (gold.includes(a)?hit:extra).push([id,a])
    for (const g of gold) if (!actual.includes(g)) miss.push([id,g])
    if (!gold.length && actual.length) negFP.push(id)
  }
  const [tp,fp,fn]=[hit.length,extra.length,miss.length]
  const ratio=(x,n)=>n ? x/n : null
  assert.deepEqual({tp,fp,fn,precision:ratio(tp,tp+fp),recall:ratio(tp,tp+fn)},x.conflicts)
  scores[arm]={topicFP:fp, negativeArticlesFlagged:negFP.length}
  console.log(JSON.stringify({arm,total,negatives,...x.conflicts,extra,miss,negFP}))
}
const args = process.argv.slice(2)
if (args.length) {
  const [arm, key, str]=args
  if (args.length!==3 || !Object.hasOwn(scores,arm) || !Object.hasOwn(scores[arm],key) || !/^\d+$/.test(str)) {
    console.error('Usage: node verify-axis-a.mjs [pipeline|v1|v2 topicFP|negativeArticlesFlagged COUNT]')
    process.exitCode=2
  } else {
    const n=scores[arm][key]
    const ok=n===Number(str)
    console.log([ok?'MATCH':'MISMATCH',arm,key,'claimed='+str,'measured='+n].join(' '))
    process.exitCode=ok?0:1
  }
}
