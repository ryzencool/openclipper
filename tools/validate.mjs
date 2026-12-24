// npm run validate
// Checks every site folder's declaration and files.
import { checkSite, siteIds } from './lib/sites.mjs'

let bad = 0
for (const id of siteIds()) {
  for (const problem of checkSite(id).problems) {
    bad++
    console.error(`sites/${id}: ${problem}`)
  }
}
console.log(bad ? `${bad} problems` : `${siteIds().length} sites, no problems`)
process.exitCode = bad ? 1 : 0
