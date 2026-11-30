#!/usr/bin/env node
// Check that every name a Markdown code block imports from 'acme-love' (or a
// subpath) is exported by the package. Run by `npm run links:check`.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
/** export subpath → source entry, e.g. 'acme-love/directory' → src/directory.ts */
const entries = Object.fromEntries(
  Object.entries(pkg.exports)
    .filter(([, v]) => typeof v === 'object')
    .map(([sub, v]) => [
      `${pkg.name}${sub.slice(1)}`,
      v.import.replace('./dist/', 'src/').replace(/\.js$/, '.ts'),
    ]),
);

const program = ts.createProgram(Object.values(entries), {
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
});
const checker = program.getTypeChecker();
const exported = Object.fromEntries(
  Object.entries(entries).map(([spec, file]) => {
    const symbol = checker.getSymbolAtLocation(program.getSourceFile(file));
    return [spec, new Set(checker.getExportsOfModule(symbol).map((s) => s.name))];
  }),
);

const files = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', '*.md'],
  { encoding: 'utf8' },
)
  .split('\n')
  // Migration guides show removed imports on purpose; issue templates are placeholders.
  .filter((f) => f && f !== 'CHANGELOG.md' && !/^(\.github\/|docs\/MIGRATION-)/.test(f));

const IMPORT = /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"](acme-love(?:\/[\w-]+)?)['"]/g;
const problems = [];
for (const file of files) {
  const md = readFileSync(file, 'utf8');
  for (const [, block] of md.matchAll(/^\s*```[\w-]*\n([\s\S]*?)^\s*```/gm)) {
    for (const [, names, spec] of block.matchAll(IMPORT)) {
      if (!exported[spec]) {
        problems.push(`${file}: '${spec}' is not an export of the package`);
        continue;
      }
      for (const raw of names.split(',')) {
        const name = raw
          .trim()
          .replace(/^type\s+/, '')
          .split(/\s+as\s+/)[0];
        if (name && !exported[spec].has(name)) problems.push(`${file}: ${name} from '${spec}'`);
      }
    }
  }
}

if (problems.length > 0) {
  console.error(`Imports in docs that the package does not export:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`Doc imports OK in ${files.length} Markdown files.`);
