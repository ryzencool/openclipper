// What the library expects of the web view it runs in, for tests of its parts.
import { DOMParser, emptyPage } from '../tools/lib/dom.mjs'

for (const [name, value] of Object.entries({ ...emptyPage(), DOMParser })) if (!(name in globalThis)) globalThis[name] = value
