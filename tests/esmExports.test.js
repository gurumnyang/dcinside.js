const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { parse } = require('cjs-module-lexer');

test('공개 함수는 모두 ESM에서 이름으로 가져올 수 있다', () => {
  // Node가 import { ... }에 쓰는 것과 같은 분석기로 빌드 결과를 확인한다.
  const root = path.join(__dirname, '..');
  const { config } = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile);
  const { options } = ts.convertCompilerOptionsFromJson(config.compilerOptions, root);
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(root, 'index.ts'), 'utf8'), { compilerOptions: options });

  const publicNames = Object.keys(require('../index')).filter(name => name !== 'raw');
  expect(publicNames).toContain('delay');
  expect(parse(outputText).exports).toEqual(expect.arrayContaining(publicNames));
});
