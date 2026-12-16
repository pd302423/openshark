import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const root = new URL('../', import.meta.url);
const read = name => readFileSync(new URL(name, root), 'utf8');

test('the offline cache covers all imported browser modules and the shipped engine', () => {
  const { VERSION, APP, ENGINE } = runInNewContext(read('sw.js') + '\n;({VERSION, APP, ENGINE})',
    { self: { addEventListener() {} } });
  assert.equal(VERSION, 'openshark-' + JSON.parse(read('package.json')).version);
  const assets = new Set([...APP, ...ENGINE]);
  assert.ok(assets.has('js/book-data.js'));
  for (const path of assets) {
    assert.ok(existsSync(new URL(path, root)), path);
    if (!path.startsWith('js/')) continue;
    for (const [, name] of read(path).matchAll(/from ['"]\.\/([^'"]+\.js)['"]/g))
      assert.ok(assets.has('js/' + name), path + ' needs ' + name);
  }
});
