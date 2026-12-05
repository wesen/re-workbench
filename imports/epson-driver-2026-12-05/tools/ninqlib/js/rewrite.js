'use strict'
/* ninq: rewrite operators so that lambdas can use plain JavaScript.
 *
 * binq records a lambda by calling it on stand-in values, so `===`, `&&`, `!`
 * and `?:` can't be seen: `a.eq(1) && b.eq(2)` silently records only `b.eq(2)`,
 * and `if (value)` is always true. Before a script runs, ninq parses it with
 * acorn and turns those operators into calls:
 *
 *   a === b      → __op("===", a, b)
 *   a && b       → __logic("&&", a, () => (b))
 *   !a           → __not(a)
 *   t ? a : b    → __cond(t, () => (a), () => (b))
 *   if (x) …     → if (__test(x)) …
 *   `a${x}b`     → __tpl(["a","b"], [x])
 *
 * With plain values the helpers do exactly what JavaScript does. With a value
 * from a plan they record the operation instead, and __test refuses a value
 * that isn't known yet. Only text inside a line is inserted, so error
 * messages keep their line numbers.
 */
;(function (global) {
  const acorn = global.acorn
  delete global.acorn
  const BINARY = new Set(['===', '!==', '==', '!=', '<', '<=', '>', '>=', '+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>', '>>>'])
  const LOGICAL = new Set(['&&', '||', '??'])

  const OPTIONS = { ecmaVersion: 'latest', allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true, preserveParens: true }
  // Scripts may use import and export (a bench exports itself); they parse as modules then
  function parse(source) {
    try { return acorn.parse(source, { ...OPTIONS, sourceType: 'script' }) }
    catch (e) {
      if (!/\b(import|export)\b/.test(source)) throw e
      return acorn.parse(source, { ...OPTIONS, sourceType: 'module' })
    }
  }

  // import { a } from './lib.js' → const { a } = require('./lib.js'); 'ninq' and 'ninq/…' are already global
  function importText(node) {
    const from = node.source.value
    if (MODULES.includes(from)) {                // a module of named words: local names, not globals
      const parts = []
      const named = node.specifiers.filter(x => x.type === 'ImportSpecifier').map(x => x.imported.name === x.local.name ? x.local.name : `${x.imported.name}: ${x.local.name}`)
      for (const x of node.specifiers) if (x.type === 'ImportNamespaceSpecifier' || x.type === 'ImportDefaultSpecifier') parts.push(`const ${x.local.name} = __ninq_module(${JSON.stringify(from)});`)
      if (named.length) parts.push(`const { ${named.join(', ')} } = __ninq_module(${JSON.stringify(from)});`)
      return parts.join(' ')
    }
    if (from === 'ninq' || from.startsWith('ninq/')) return ''
    const req = `require(${JSON.stringify(from)})`
    const named = node.specifiers.filter(s => s.type === 'ImportSpecifier')
      .map(s => s.imported.name === s.local.name ? s.local.name : `${s.imported.name}: ${s.local.name}`)
    const out = []
    for (const s of node.specifiers) {
      if (s.type === 'ImportDefaultSpecifier') out.push(`const ${s.local.name} = __ninq_default(${req});`)
      if (s.type === 'ImportNamespaceSpecifier') out.push(`const ${s.local.name} = ${req};`)
    }
    if (named.length) out.push(`const { ${named.join(', ')} } = ${req};`)
    if (!node.specifiers.length) out.push(`${req};`)
    return out.join(' ')
  }

  function names(declaration) {
    if (!declaration) return []
    if (declaration.type === 'VariableDeclaration') return declaration.declarations.filter(d => d.id.type === 'Identifier').map(d => d.id.name)
    return declaration.id ? [declaration.id.name] : []
  }

  const MODULES = ['ninq/fmt', 'ninq/fmt/formats', 'ninq/fmt/net', 'ninq/fmt/tools']
  // The names a script took from those modules, and the variables made from them: calls on these are left as
  // written, so their lambdas run as plain JavaScript (while decoding), not as recorded plans
  function plainNames(ast) {
    const names = new Set()
    for (const n of ast.body) if (n.type === 'ImportDeclaration' && MODULES.includes(n.source.value)) for (const x of n.specifiers) names.add(x.local.name)
    if (!names.size) return names
    const rootOf = e => {
      while (e) {
        if (e.type === 'Identifier') return e.name
        if (e.type === 'CallExpression') e = e.callee
        else if (e.type === 'MemberExpression') e = e.object
        else if (e.type === 'ParenthesizedExpression') e = e.expression
        else if (e.type === 'AwaitExpression') e = e.argument
        else return null
      }
      return null
    }
    let grew = true
    while (grew) {
      grew = false
      const walk = n => {
        if (!n || typeof n.type !== 'string') return
        if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init && !names.has(n.id.name)) {
          const r = rootOf(n.init)
          if (r && names.has(r)) { names.add(n.id.name); grew = true }
        }
        for (const k in n) {
          const v = n[k]
          if (Array.isArray(v)) v.forEach(walk)
          else if (v && typeof v.type === 'string') walk(v)
        }
      }
      walk(ast)
    }
    names.rootOf = rootOf
    return names
  }

  const isUiCall = (n, name) => n && n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed &&
    n.callee.object.type === 'Identifier' && n.callee.object.name === 'ui' && n.callee.property.name === name

  // inModule: the text is a file loaded with require(), so exports go to module.exports
  function rewrite(source, inModule) {
    let ast
    try {
      ast = parse(source)
    } catch (e) {
      return source          // QuickJS reports syntax errors with the right line
    }
    const edits = []          // [position, order, text, endOfReplacement]
    const before = (at, depth, text) => edits.push([at, depth, text, at])
    const after = (at, depth, text) => edits.push([at, 1e6 - depth, text, at])
    const replace = (from, to, text) => edits.push([from, 2e6, text, to])   // after any insert at the same place
    const token = (op, from) => {
      const at = source.indexOf(op, from)
      if (at < 0) throw new Error('rewrite: lost an operator')
      return at
    }

    const plain = plainNames(ast)
    function visit(node, depth) {
      if (!node || typeof node.type !== 'string') return
      if (isUiCall(node, 'slice') || isUiCall(node, 'select')) return      // reducers and selectors run in the browser too: shipped as written
      if (plain.size && (node.type === 'CallExpression' || node.type === 'MemberExpression') && plain.has(plain.rootOf(node))) return
      switch (node.type) {
        case 'BinaryExpression':
          if (BINARY.has(node.operator) && node.left.type !== 'PrivateIdentifier') {
            const at = token(node.operator, node.left.end)
            before(node.left.start, depth, `__op(${JSON.stringify(node.operator)}, `)
            replace(at, at + node.operator.length, ',')
            after(node.right.end, depth, ')')
          }
          break
        case 'LogicalExpression': {
          const at = token(node.operator, node.left.end)
          before(node.left.start, depth, `__logic(${JSON.stringify(node.operator)}, `)
          replace(at, at + node.operator.length, ', () => (')
          after(node.right.end, depth, '))')
          break
        }
        case 'UnaryExpression':
          if (node.operator === '!') {
            replace(node.start, node.start + 1, '__not(')
            after(node.end, depth, ')')
          } else if (node.operator === '-' && node.argument.type !== 'Literal') {
            replace(node.start, node.start + 1, '__neg(')
            after(node.end, depth, ')')
          }
          break
        case 'ConditionalExpression': {
          const q = token('?', node.test.end)
          const c = token(':', node.consequent.end)
          before(node.test.start, depth, '__cond(')
          replace(q, q + 1, ', () => (')
          replace(c, c + 1, '), () => (')
          after(node.end, depth, '))')
          break
        }
        case 'TaggedTemplateExpression':
          node.quasi.tagged = true          // a tag gets its strings as written
          break
        case 'TemplateLiteral': {
          if (node.tagged || !node.expressions.length) break
          const q = node.quasis, x = node.expressions
          replace(node.start, q[0].end + 2, `__tpl(${JSON.stringify(q.map(t => t.value.cooked))}, [`)
          for (let i = 1; i < q.length - 1; i++) replace(x[i - 1].end, q[i].end + 2, ', ')
          replace(x[x.length - 1].end, node.end, '])')
          break
        }
        case 'ImportDeclaration':
          replace(node.start, node.end, importText(node))
          return
        case 'ExportDefaultDeclaration': {
          const d = node.declaration
          replace(node.start, d.start, inModule ? 'module.exports.default = (' : '__ninq_export_default(')
          after(d.end, depth, ')')
          break
        }
        case 'ExportNamedDeclaration':
          if (node.declaration) {
            replace(node.start, node.declaration.start, '')
            if (inModule) after(node.end, depth, `; Object.assign(module.exports, { ${names(node.declaration).join(', ')} });`)
          } else {
            const pairs = node.specifiers.map(sp => sp.exported.name === sp.local.name ? sp.local.name : `${sp.exported.name}: ${sp.local.name}`)
            replace(node.start, node.end, inModule ? `Object.assign(module.exports, { ${pairs.join(', ')} });` : '')
            return
          }
          break
        case 'IfStatement': case 'WhileStatement': case 'DoWhileStatement':
          before(node.test.start, depth, '__test(')
          after(node.test.end, depth, ')')
          break
        case 'ForStatement':
          if (node.test) { before(node.test.start, depth, '__test('); after(node.test.end, depth, ')') }
          break
      }
      for (const key of Object.keys(node)) {
        if (key === 'type' || key === 'start' || key === 'end') continue
        const child = node[key]
        if (Array.isArray(child)) child.forEach(c => visit(c, depth + 1))
        else if (child && typeof child.type === 'string') visit(child, depth + 1)
      }
    }
    visit(ast, 0)
    edits.sort((x, y) => x[0] - y[0] || x[1] - y[1])
    let out = '', at = 0
    for (const [pos, , text, end] of edits) {
      if (pos < at) continue          // never happens with well-formed code
      out += source.slice(at, pos) + text
      at = end
    }
    return out + source.slice(at)
  }

  global.__ninq_rewrite = rewrite

  // --- tools for editing scripts (the bench writes its state and tiles into the script) ----------------------
  // A literal made only of data: objects, arrays, strings, numbers, booleans, null
  function literal(node) {
    switch (node.type) {
      case 'ObjectExpression': {
        const out = {}
        for (const p of node.properties) {
          if (p.type !== 'Property' || p.computed || p.kind !== 'init') throw new Error('state must be plain data')
          const key = p.key.type === 'Identifier' ? p.key.name : String(p.key.value)
          out[key] = literal(p.value)
        }
        return out
      }
      case 'ArrayExpression': return node.elements.map(e => e === null ? null : literal(e))
      case 'Literal': return node.value
      case 'ParenthesizedExpression': return literal(node.expression)
      case 'UnaryExpression':
        if (node.operator === '-' && node.argument.type === 'Literal' && typeof node.argument.value === 'number') return -node.argument.value
        throw new Error('state must be plain data')
      case 'TemplateLiteral':
        if (!node.expressions.length) return node.quasis[0].value.cooked
        throw new Error('state must be plain data')
      default: throw new Error(`state must be plain data, not ${node.type}`)
    }
  }

  function walk(node, fn) {
    if (!node || typeof node.type !== 'string') return
    fn(node)
    for (const key of Object.keys(node)) {
      if (key === 'type' || key === 'start' || key === 'end') continue
      const child = node[key]
      if (Array.isArray(child)) child.forEach(c => walk(c, fn))
      else if (child && typeof child.type === 'string') walk(child, fn)
    }
  }

  const isBenchCall = n => isUiCall(n, 'bench')
  // the object a bench function returns: s => ({ … }), or the last return { … } of its body
  function returned(fn) {
    const bare = x => { while (x && x.type === 'ParenthesizedExpression') x = x.expression; return x }
    const body = bare(fn.body)
    if (body && body.type === 'ObjectExpression') return body
    if (body && body.type === 'BlockStatement') {
      const ret = [...body.body].reverse().find(st => st.type === 'ReturnStatement')
      const x = ret && bare(ret.argument)
      if (x && x.type === 'ObjectExpression') return x
    }
    return null
  }

  // Where the bench is in a script: the ui.bench(title, tiles) call, its tiles, its .state({...}), and the statement holding it
  function findBench(source) {
    const ast = parse(source)
    let bench = null, chain = null, statement = null
    for (const st of ast.body) {
      walk(st, n => {
        if (!bench && isBenchCall(n)) { bench = n; statement = st }
      })
      if (bench) break
    }
    if (!bench) return { found: false }
    // the outermost call chain around ui.bench(...): ui.bench(...).state(...)…
    let state = null, outer = bench
    walk(statement, n => {
      if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed) {
        let o = n.callee.object
        while (o && o.type === 'CallExpression' && o.callee.type === 'MemberExpression') { if (o === bench) break; o = o.callee.object }
        if (o === bench) {
          if (n.end > outer.end) outer = n
          if (n.callee.property.name === 'state' && n.arguments[0]) state = n.arguments[0]
        }
      }
    })
    let tilesNode = bench.arguments[1], form = 'object'
    if (tilesNode && (tilesNode.type === 'ArrowFunctionExpression' || tilesNode.type === 'FunctionExpression')) {
      form = 'function'
      tilesNode = returned(tilesNode)
    }
    const tiles = tilesNode && tilesNode.type === 'ObjectExpression'
      ? tilesNode.properties.filter(p => p.type === 'Property').map(p => ({ key: p.key.type === 'Identifier' ? p.key.name : String(p.key.value), start: p.start, end: p.end }))
      : null
    const lineStart = at => source.lastIndexOf('\n', at - 1) + 1
    return {
      found: true,
      form,
      statementStart: lineStart(statement.start),
      chainEnd: outer.end,
      tiles: tiles && { start: tilesNode.start, end: tilesNode.end, items: tiles, lastEnd: tilesNode.properties.length ? tilesNode.properties[tilesNode.properties.length - 1].end : null },
      state: state && { start: state.start, end: state.end, value: literal(state) },
      declared: ast.body.filter(n => n.type === 'VariableDeclaration').flatMap(n => n.declarations.filter(d => d.id.type === 'Identifier').map(d => d.id.name))
        .concat(ast.body.filter(n => n.type === 'ExportNamedDeclaration' && n.declaration && n.declaration.type === 'VariableDeclaration')
          .flatMap(n => n.declaration.declarations.filter(d => d.id.type === 'Identifier').map(d => d.id.name))),
    }
  }

  // An eval: the value of its last expression is returned (or what it returns itself)
  function evalBody(code) {
    const ast = parse(code)
    let returns = false
    for (const st of ast.body) walk(st, n => {
      if (n.type === 'ReturnStatement') returns = true
      if (n.type === 'FunctionExpression' || n.type === 'FunctionDeclaration' || n.type === 'ArrowFunctionExpression') n.body = { type: 'Skip' }
    })
    if (returns) return code
    const last = ast.body[ast.body.length - 1]
    if (!last || last.type !== 'ExpressionStatement') return code
    return code.slice(0, last.start) + 'return (' + code.slice(last.expression.start, last.expression.end) + ');' + code.slice(last.end)
  }

  // A reducer as text the browser can run, and what it uses besides its arguments and JavaScript itself
  const PURE_GLOBALS = new Set(['Math', 'JSON', 'Object', 'Array', 'Number', 'String', 'Boolean', 'undefined', 'NaN', 'Infinity',
    'isNaN', 'isFinite', 'parseInt', 'parseFloat', 'Map', 'Set', 'Symbol'])
  function pure(src) {
    let text = src.trim()
    const name = text.match(/^[A-Za-z_$][\w$]*/)
    if (!/^(async\s+)?function\b/.test(text) && !/^(\(|[A-Za-z_$][\w$]*\s*=>)/.test(text) && name) text = 'function' + text.slice(name[0].length)
    let ast
    try { ast = acorn.parse(`(${text})`, { ecmaVersion: 'latest' }) } catch (e) { return { error: e.message } }
    const fn = ast.body[0].expression
    const bound = new Set(), used = [], problems = []
    const bind = p => {
      if (!p) return
      if (p.type === 'Identifier') bound.add(p.name)
      else if (p.type === 'ObjectPattern') p.properties.forEach(q => bind(q.type === 'RestElement' ? q.argument : q.value))
      else if (p.type === 'ArrayPattern') p.elements.forEach(bind)
      else if (p.type === 'RestElement') bind(p.argument)
      else if (p.type === 'AssignmentPattern') bind(p.left)
    }
    walk(fn, n => {
      if (/Function/.test(n.type)) { n.params.forEach(bind); if (n.id) bound.add(n.id.name) }
      if (n.type === 'VariableDeclarator') bind(n.id)
      if (n.type === 'CatchClause') bind(n.param)
      if (n.type === 'MemberExpression' && !n.computed && n.object.type === 'Identifier' && n.object.name === 'Math' && n.property.name === 'random') problems.push('Math.random')
    })
    const refs = (n, parent, key) => {
      if (!n || typeof n.type !== 'string') return
      if (n.type === 'Identifier') {
        const name = parent && (
          (parent.type === 'MemberExpression' && key === 'property' && !parent.computed) ||
          (parent.type === 'Property' && key === 'key' && !parent.computed) ||
          (parent.type === 'MethodDefinition' && key === 'key') ||
          /Labeled|Break|Continue/.test(parent.type))
        if (!name) used.push(n.name)
        return
      }
      for (const k of Object.keys(n)) {
        if (k === 'type' || k === 'start' || k === 'end') continue
        const c = n[k]
        if (Array.isArray(c)) c.forEach(x => refs(x, n, k))
        else if (c && typeof c.type === 'string') refs(c, n, k)
      }
    }
    refs(fn, null, null)
    for (const u of used) if (!bound.has(u) && !PURE_GLOBALS.has(u)) problems.push(`'${u}'`)
    return { shipped: text, problems: [...new Set(problems)] }
  }

  global.__ninq_tools = {
    pure: src => JSON.stringify(pure(src)),
    findBench: source => JSON.stringify(findBench(source)),
    evalBody: code => evalBody(code),
    check: source => { try { parse(source); return '' } catch (e) { return String(e.message) } },
  }
})(globalThis)
