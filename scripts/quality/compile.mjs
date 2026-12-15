import { transformSync } from 'esbuild';
export function compile(text, file) {
  return transformSync(text, {
    sourcefile: file,
    loader: file.endsWith('x') ? 'tsx' : 'ts',
    target: 'es2022', format: 'esm', jsx: 'automatic',
  }).code;
}
