// Every site's offline cases: see tools/lib/cases.mjs for what a case holds.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { runCases } from '../tools/lib/cases.mjs'
import { loadSites } from '../tools/lib/sites.mjs'

// `SITE=zhihu npm test` for one.
for (const site of loadSites().filter(({ id }) => !process.env.SITE || id === process.env.SITE)) {
  describe(site.id, async () => {
    for (const { name, clip, actual, wanted, unlisted, unused } of await runCases(site)) {
      it(name, () => {
        assert.equal(clip?.error, undefined)
        assert.deepEqual(unlisted, [], 'it asked for links case.json does not list')
        assert.deepEqual(unused, [], 'case.json lists links it never asked for')
        assert.equal(clip?.extractor, site.id)
        assert.equal(actual, wanted)
      })
    }
  })
}
