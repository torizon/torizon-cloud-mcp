// Downloads the published OpenAPI spec and vendors it as JSON, so the server
// needs neither a YAML parser nor the network to start.
import { writeFile } from 'node:fs/promises';
import { parse } from 'yaml';

const SPEC_URL = 'https://app.torizon.io/api/docs-2.0/torizon-2.0-openapi.yaml';
const OUT = new URL('../openapi/torizon-2.0.json', import.meta.url);

const res = await fetch(SPEC_URL);
if (!res.ok) throw new Error(`GET ${SPEC_URL}: HTTP ${res.status}`);
const spec = parse(await res.text());
if (!spec?.paths) throw new Error('The downloaded document is not an OpenAPI spec');
await writeFile(OUT, JSON.stringify(spec, null, 2) + '\n');
console.log(`Wrote ${Object.keys(spec.paths).length} paths. Now run "npm test" to find new or removed operations.`);
