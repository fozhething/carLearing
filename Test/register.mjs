// 测试加载钩子：
// 1. 把 'cc' 解析到 Test/mocks/cc.mjs（Node 环境下的 Cocos 运行时替身）
// 2. 无扩展名的相对导入自动补 .ts
// 3. .ts 用 typescript.transpileModule 转译（支持装饰器）
import { registerHooks } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import ts from 'typescript';

const here = path.dirname(fileURLToPath(import.meta.url));
const ccMockUrl = pathToFileURL(path.join(here, 'mocks', 'cc.mjs')).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cc') {
      return { url: ccMockUrl, shortCircuit: true, format: 'module' };
    }
    const isRelative = specifier.startsWith('./') || specifier.startsWith('../');
    if (isRelative && !path.extname(specifier) && context.parentURL) {
      const parentPath = fileURLToPath(context.parentURL);
      const candidate = path.resolve(path.dirname(parentPath), `${specifier}.ts`);
      if (existsSync(candidate)) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true, format: 'module' };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('file:') && url.endsWith('.ts')) {
      const src = readFileSync(fileURLToPath(url), 'utf8');
      const out = ts.transpileModule(src, {
        fileName: fileURLToPath(url),
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
          experimentalDecorators: true,
          useDefineForClassFields: false,
          sourceMap: false,
        },
      });
      return { format: 'module', source: out.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
