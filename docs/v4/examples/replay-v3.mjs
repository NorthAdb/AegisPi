// Historical observation only. Run from the repository root on v3@ac333f0.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createWikiStore } from '../../../src/capabilities/cognitive/wiki-store.ts'
import { startFakeModelServer } from '../../../tests/fakes/client.ts'
import { rmDirWithRetry } from '../../../tests/support/cli-helpers.ts'
import { eventually, router, startCognitiveFixture, triage, worker } from '../../../tests/fakes/cognitive-fixture.ts'

const temp = realpathSync(tmpdir())
const root = realpathSync(mkdtempSync(path.join(temp, 'aegis-v4-example-')))
if (path.dirname(root) !== temp || !path.basename(root).startsWith('aegis-v4-example-')) throw Error('Unexpected temp path')
const emit = row => console.log(JSON.stringify(row))
const owner = { principalId: 'owner', scopeId: 'scope:default', vaultBinding: 'example' }

function searchExample() {
  const folder = path.join(root, 'search')
  const topics = path.join(folder, 'wiki/topics')
  mkdirSync(topics, { recursive: true })
  const pages = {
    Chinese: '# 资料\n微信 检索 交接 复核 冲突 误报 CI PR Go',
    English: '# 英文速读技巧\nSkim the headings first.',
    Long: '# 长文\n' + '甲'.repeat(1300) + ' quartzmiddle ' + '乙'.repeat(3000) + ' quartztail'
  }
  for (const [name, text] of Object.entries(pages)) writeFileSync(path.join(topics, name + '.md'), text)
  const db = new DatabaseSync(':memory:')
  try {
    db.exec("CREATE VIRTUAL TABLE wiki_pages_fts USING fts5(principal_id UNINDEXED,scope_id UNINDEXED,vault_binding UNINDEXED,rel_path UNINDEXED,title,summary,tokenize='trigram')")
    // Only exercise retrieval with synthetic pages. This bypasses disclosure checks.
    const wiki = createWikiStore({ db, owner, root: folder, guard() {}, mayDisclose: () => true })
    const query = verdict => '微信 检索 ' + JSON.stringify({ verdict, readMinutes: 2, densityScore: 2, originalityScore: 2, takeaways: ['微信 检索'] })
    for (const q of ['微信 检索 CI Go', query('skim'), query('worth_reading'), 'quartzmiddle', 'quartztail']) {
      const hits = wiki.retrieveRelatedWikiPages(q).map(h => ({ page: h.path, excerptHasMiddle: h.excerpt.includes('quartzmiddle') }))
      emit({ q, hits })
    }
    db.exec("CREATE VIRTUAL TABLE words USING fts5(body, tokenize='unicode61')")
    for (const text of ['微信检索与CI流程', '微信 检索 CI 流程', '用Go开发', 'Go / Google', 'Google', '22.23.5', '22 / 23 / 5']) {
      db.prepare('INSERT INTO words VALUES (?)').run(text)
    }
    for (const token of ['微信', 'CI', 'Go', '22.23.5']) {
      emit({ token, unicode61: db.prepare('SELECT body FROM words WHERE words MATCH ? ORDER BY rowid').all('"' + token + '"').map(r => r.body) })
    }
  } finally { db.close() }
}

async function proposalExample(relation) {
  const folder = path.join(root, relation)
  const vault = path.join(folder, 'Vault')
  const target = 'wiki/topics/Quartz.md'
  const old = '# Quartz\nQuartz 1.0 only. OLD_ONLY. Supports Linux.\n'
  mkdirSync(path.join(vault, 'wiki/topics'), { recursive: true })
  writeFileSync(path.join(vault, target), old)
  const fake = await startFakeModelServer(path.join(folder, 'fake'))
  let host
  try {
    host = await startCognitiveFixture(path.join(folder, 'data'), vault, fake.baseUrl)
    const answer = (modelId, v) => ({ modelId, kind: 'text', text: JSON.stringify(v) })
    const quote = 'Supports Linux.'
    const text = 'Quartz 2.0 statement. ' + quote + ' RAW_ONLY. ' + '例'.repeat(2900) + ' TAIL_ONLY.'
    await fake.queue({ watchMarkers: ['OLD_ONLY', 'RAW_ONLY', 'TAIL_ONLY', 'source.md', quote], scripts: [
      answer(router, triage()),
      answer(router, { connections: [{ path: target, relation, evidence: quote }] }),
      answer(worker, { content: '# Quartz\nQuartz 2.0 only supports Windows.\n', summary: 'Windows only.' })
    ] })
    const id = (await host.json('/cognitive/capture-batch', { text })).items[0].id
    const item = await eventually(async () => {
      const i = (await host.json('/cognitive/items/' + id)).item
      return ['READY', 'FAILED'].includes(i.status) && i
    })
    const { proposals } = await host.json('/wiki/proposals')
    emit({ relation, status: item.status, error: item.errorCode, connections: item.connections,
      markers: (await fake.stats()).records.map(r => r.markerHits),
      proposals: proposals.map(p => ({ status: p.status, diff: p.diff })),
      oldUnchanged: readFileSync(path.join(vault, target), 'utf8') === old })
  } finally {
    try { await host?.close() } finally { await fake.stop() }
  }
}

try {
  emit({ node: process.version, sqlite: process.versions.sqlite, platform: process.platform })
  searchExample()
  for (const relation of ['contradicts', 'supports']) await proposalExample(relation)
} finally {
  if (realpathSync(root) !== root || path.dirname(root) !== temp) throw Error('Temp path changed')
  await rmDirWithRetry(root)
}
