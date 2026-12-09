const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/lib/image-url.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const loadedModule = { exports: {} };
vm.runInNewContext(compiled, {
  exports: loadedModule.exports,
  module: loadedModule,
  URL,
  require: (specifier) => {
    if (specifier === '@/config/env') {
      return { config: { api: { baseUrl: 'http://localhost:5000/api' } } };
    }
    throw new Error(`Unexpected dependency: ${specifier}`);
  },
});
const { getStagedImageAssetId, resolveImageUrl } = loadedModule.exports;
const imageId = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const imagePath = `/api/uploads/images/${imageId}`;

test('uploaded image URLs use the frontend same-origin rewrite', () => {
  assert.equal(resolveImageUrl(imagePath), imagePath);
  assert.equal(resolveImageUrl(`http://localhost:5000${imagePath}`), imagePath);
  assert.equal(resolveImageUrl('https://example.com/image.jpg'), 'https://example.com/image.jpg');
});

test('only unassociated uploaded images are immediately deletable', () => {
  assert.equal(getStagedImageAssetId(imagePath, []), imageId);
  assert.equal(getStagedImageAssetId(imagePath, [imagePath]), null);
  assert.equal(getStagedImageAssetId('https://example.com/image.jpg', []), null);
});
