import { describe, expect, test } from 'claude-code/testing'
import { codeOf, CORE_FILES, headerOf, importsOf, parsePin, pinText, planSync, reachedModules, READ_ENTRIES, READ_ENTRY, resolveImport, unreachedFiles, vendoredText } from '../scripts/vendor'

const LAST_TYPED_ENTRY = 'sessions/last-typed-format.ts'

const SHA = '0123456789abcdef0123456789abcdef01234567'

describe('vendor', () => {
  test('a copy is the header naming its teamrig path, then the module byte for byte', async () => {
    const source = "import { asString } from '../core/guards.ts';\nimport type { Task } from './fold.ts';\r\nexport const A = 1;\n"
    expect(vendoredText('register/model.ts', source)).toEqual({
      ok: true,
      text: "// Copied from teamrig's src/register/model.ts by scripts/sync-core.ts: change it there, then run the sync.\n" + source,
    })
    expect(headerOf('read/index.ts').startsWith("// Copied from teamrig's src/read/index.ts")).toBe(true)
  })

  test('finds imports, re-exports across lines, type-only and side-effect imports', async () => {
    const source = [
      "import { a } from './a.ts';",
      'import type { B } from "../b.ts";',
      'export {',
      '  c,',
      '  type D,',
      "} from './c.ts';",
      "export * from './e.ts';",
      "import './side.ts';",
      "// import { not } from './comment.ts' sits in a comment, so the line does not start with import",
    ].join('\n')
    expect(importsOf(source).sort()).toEqual(['../b.ts', './a.ts', './c.ts', './e.ts', './side.ts'])
  })

  test('resolves a relative import under src/, and nothing else', async () => {
    expect(resolveImport('read/index.ts', '../register/fold.ts')).toBe('register/fold.ts')
    expect(resolveImport('register/fold.ts', './model.ts')).toBe('register/model.ts')
    expect(resolveImport('register/fold.ts', './.././core/ids.ts')).toBe('core/ids.ts')
    expect(resolveImport('register/fold.ts', '../../outside.ts')).toBeNull()
    expect(resolveImport('register/fold.ts', 'node:fs')).toBeNull()
    expect(resolveImport('register/fold.ts', 'some-package')).toBeNull()
  })

  test('refuses a module that reaches past the copied set', async () => {
    expect(vendoredText('register/model.ts', "import { readFileSync } from 'node:fs';\n")).toEqual({
      ok: false,
      reason: "teamrig's src/register/model.ts imports node:fs, which hooks/core does not copy",
    })
    expect(vendoredText('register/model.ts', "import ts from 'typescript';\n").ok).toBe(false)
    expect(vendoredText('register/model.ts', "import type { EventLog } from './store.ts';\n").ok).toBe(false)
    expect(vendoredText('register/model.ts', "export { x } from '../../outside.ts';\n").ok).toBe(false)
    expect(vendoredText('register/model.ts', "import './store.ts';\n").ok).toBe(false)
    expect(vendoredText('register/model.ts', "const fs = await import('node:fs');\n")).toEqual({
      ok: false,
      reason: "teamrig's src/register/model.ts has a dynamic import, which hooks/core cannot check",
    })
    expect(vendoredText('register/model.ts', 'const fs = `${await import("node:fs")}`;\n').ok).toBe(false)
    expect(vendoredText('register/model.ts', 'const s = `a ${`b ${import("x")}`}`;\n').ok).toBe(false)
  })

  test('reads no dynamic import into comments or string text', async () => {
    const prose = [
      '// A team import (T5950) clears the card.',
      '/* the import (once) of a bundle */',
      "const a = 'an import (quoted)';",
      'const b = "import(x)";',
      'const c = `import (${1}) done`;',
      'const d = { e: `x` };',
      '',
    ].join('\n')
    expect(vendoredText('register/model.ts', prose)).toEqual({ ok: true, text: headerOf('register/model.ts') + prose })
  })

  test('code of a module blanks comments and literal text, keeping lines and template code', async () => {
    expect(codeOf("a // c\nb 'x' `t${y}u`")).toBe("a     \nb ' ' ` ${y} `")
    expect(codeOf("s = '\\'' + 1")).toBe("s = '  ' + 1")
    expect(codeOf('/* a\nb */c')).toBe('    \n    c')
  })

  test('names the read entry and every module once, each a path under src/', async () => {
    expect(CORE_FILES[0]).toBe(READ_ENTRY)
    expect(READ_ENTRIES).toEqual([READ_ENTRY, LAST_TYPED_ENTRY])
    expect(READ_ENTRIES.every(path => CORE_FILES.includes(path))).toBe(true)
    expect(new Set(CORE_FILES).size).toBe(CORE_FILES.length)
    expect(CORE_FILES.every(path => /^([a-z0-9-]+\/)+[a-z0-9-]+\.ts$/.test(path))).toBe(true)
  })

  test('names a listed module the read entry no longer reaches', async () => {
    const sources = new Map<string, string>(CORE_FILES.map(path => [path, '']))
    sources.set(READ_ENTRY, CORE_FILES.slice(1).map(path => `export * from '../${path}';`).join('\n'))
    expect(unreachedFiles(sources)).toEqual([])
    sources.set(READ_ENTRY, "export { a } from '../register/fold.ts';\n")
    sources.set('register/fold.ts', "import { b } from './model.ts';\nimport { c } from './fold.ts';\n")
    expect(unreachedFiles(sources)).toEqual(CORE_FILES.filter(path => ![READ_ENTRY, LAST_TYPED_ENTRY, 'register/fold.ts', 'register/model.ts'].includes(path)))
  })

  test('keeps a module only the last-typed entry reaches (T5126)', async () => {
    const sources = new Map<string, string>(CORE_FILES.map(path => [path, '']))
    sources.set(READ_ENTRY, "export { a } from '../register/fold.ts';\n")
    sources.set(LAST_TYPED_ENTRY, "import { parseObject } from '../core/jsonl.ts';\nimport { stringField } from '../core/guards.ts';\n")
    const unreached = unreachedFiles(sources)
    expect(unreached.includes('core/jsonl.ts')).toBe(false)
    expect(unreached.includes('core/guards.ts')).toBe(false)
    expect(unreached.includes(LAST_TYPED_ENTRY)).toBe(false)
    expect(unreached.includes('core/zone.ts')).toBe(true)
  })

  test('walks the read entry and what it reaches once each, a missing module as empty, never past src/', async () => {
    const sources = new Map([
      [READ_ENTRY, "export * from '../register/fold.ts';\nexport { gone } from '../register/gone.ts';\nimport 'node:fs';\n"],
      ['register/fold.ts', "import { a } from './model.ts';\nimport { b } from '../read/index.ts';\nimport { c } from '../../outside.ts';\n"],
      ['register/model.ts', 'export const A = 1;\n'],
      [LAST_TYPED_ENTRY, "import { A } from '../register/model.ts';\n"],
      ['config/types.ts', 'not reached'],
    ])
    const asked: string[] = []
    const reached = reachedModules(path => {
      asked.push(path)
      return sources.get(path)
    })
    expect([...reached].sort(([a], [b]) => a.localeCompare(b))).toEqual([
      [READ_ENTRY, sources.get(READ_ENTRY)],
      ['register/fold.ts', sources.get('register/fold.ts')],
      ['register/gone.ts', ''],
      ['register/model.ts', 'export const A = 1;\n'],
      [LAST_TYPED_ENTRY, sources.get(LAST_TYPED_ENTRY)],
    ])
    expect(asked.length).toBe(5)
  })

  test('a sync writes only the missing and changed copies, and names every file it does not write', async () => {
    const expected = new Map([
      ['read/index.ts', 'same'],
      ['register/fold.ts', 'new'],
      ['core/ids.ts', 'added'],
    ])
    const present = new Map([
      ['read/index.ts', 'same'],
      ['register/fold.ts', 'old'],
      ['model.ts', 'flat copy'],
      ['guards.ts', 'flat copy'],
    ])
    expect(planSync(expected, present)).toEqual({
      write: [
        ['register/fold.ts', 'new'],
        ['core/ids.ts', 'added'],
      ],
      strays: ['guards.ts', 'model.ts'],
    })
    expect(planSync(expected, expected)).toEqual({ write: [], strays: [] })
  })

  test('reads the pin as a full commit sha, and writes it back the same way', async () => {
    expect(parsePin(pinText({ commit: SHA }))).toEqual({ ok: true, pin: { commit: SHA } })
    expect(pinText({ commit: SHA })).toBe(`{\n  "commit": "${SHA}"\n}\n`)
    expect(parsePin('{torn')).toEqual({ ok: false, reason: 'the pin file is not JSON' })
    for (const text of ['{}', 'null', '"x"', '{"commit": "abc1234"}', `{"commit": "${SHA.toUpperCase()}"}`, '{"commit": 7}']) {
      expect(parsePin(text)).toEqual({ ok: false, reason: 'the pin file needs "commit": a full 40-digit teamrig commit sha' })
    }
  })
})
