import assert from 'node:assert/strict';
import packageJson from '../package.json' with { type: 'json' };
import metadata from '../version.json' with { type: 'json' };
const { version } = packageJson;

assert.match(version, /^\d+\.\d+\.\d+$/, 'Expected a stable release version');
assert.equal(metadata.version, version, 'version.json must match package.json');
if (process.env.GITHUB_REF_TYPE === 'tag') {
    assert.equal(process.env.GITHUB_REF_NAME, `kei-v${version}`, 'Release tag must match package.json');
}
console.log(`Release version verified: kei-v${version}`);
