// Source identifiers cannot contain '$' (generated names) or '.' (SSA versions).
const precedence = new Map([
  ['||', 1], ['&&', 2], ['==', 3], ['!=', 3],
  ['<', 4], ['<=', 4], ['>', 4], ['>=', 4],
  ['+', 5], ['-', 5], ['*', 6], ['/', 6], ['%', 6]
])
const keywords = new Set(['input', 'if', 'else', 'while', 'return', 'goto', 'trace'])
const identifier = /^[A-Za-z_]\w*$/

function scan(source) {
  if (typeof source !== 'string' || source.length > 32768) throw new Error('Expected up to 32 Ki UTF-16 units')
  const tokens = []
  const pattern = /[ \t]+|\/\/[^\n]*|#[^\n]*|[A-Za-z_]\w*|\d+|==|!=|<=|>=|&&|\|\||[{}():,;+\-*/%<>=!]/y
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  lines.forEach((row, i) => {
    let pos = 0
    while (pos < row.length) {
      pattern.lastIndex = pos
      const match = pattern.exec(row)
      if (!match) throw new Error(`Line ${i + 1}, column ${pos + 1} · unexpected character`)
      const value = match[0]
      pos = pattern.lastIndex
      if (value[0] === '#' || value.startsWith('//')) break
      if (value[0] === ' ' || value[0] === '\t') continue
      if (value.length > 40) throw new Error(`Line ${i + 1} · token too long`)
      tokens.push({value, line: i + 1})
    }
    if (tokens.length && tokens[tokens.length - 1].value !== ';') tokens.push({value: ';', line: i + 1})
  })
  if (tokens.length > 4096) throw new Error('Exceeded 4096 tokens')
  tokens.push({value: '', line: lines.length})
  return tokens
}

export function parse(source) {
  const tokens = scan(source)
  const blocks = [], labels = new Set(), inputs = new Map()
  let pos = 0, serial = 0, temp = 0, count = 0, current = null
  const peek = () => tokens[pos].value
  const fail = reason => { throw new Error(`Line ${tokens[pos].line} · ${reason}`) }
  function take(value) {
    if (peek() !== value) return false
    pos++
    return true
  }
  function need(value) {
    if (!take(value)) fail(`expected ‘${value}’`)
  }
  function separators() {
    while (take(';')) { /* blank statements */ }
  }
  function name() {
    if (!identifier.test(peek()) || keywords.has(peek())) fail('expected an identifier')
    return tokens[pos++].value
  }
  function number() {
    if (!/^\d+$/.test(peek()) || Number(peek()) > 4294967295) fail('expected a 32-bit integer')
    return Number(tokens[pos++].value) | 0
  }
  const fresh = role => '$' + role + ++serial
  function finish(op, args, targets = []) {
    current.term = {op, args, targets}
    current = null
  }
  function jump(id) {
    if (current) finish('goto', [], [id])
  }
  function start(id) {
    if (labels.has(id)) fail('duplicate label ' + id)
    if (blocks.length >= 128) fail('exceeded 128 blocks')
    labels.add(id)
    jump(id)
    current = {id, body: [], phis: [], term: null}
    blocks.push(current)
  }
  function emit(dest, op, args) {
    if (++count > 512) fail('exceeded 512 instructions')
    current.body.push({dest, op, args})
    return dest
  }
  function expr(min = 1, depth = 0) {
    if (depth > 40) fail('expression too deep')
    let left
    if (take('(')) {
      left = expr(1, depth + 1)
      need(')')
    } else if (peek() === '-' || peek() === '!' || peek() === '+') {
      const op = tokens[pos++].value
      const arg = expr(7, depth + 1)
      left = op === '+' ? arg : emit('$t' + ++temp, op === '-' ? 'neg' : '!', [arg])
    } else {
      left = /^\d/.test(peek()) ? number() : name()
    }
    while (precedence.get(peek()) >= min) {
      const op = tokens[pos++].value
      const right = expr(precedence.get(op) + 1, depth + 1)
      left = emit('$t' + ++temp, op, [left, right])
    }
    return left
  }
  function scope(depth) {
    separators()
    need('{')
    sequence(depth + 1)
    need('}')
  }
  function branch(loop, depth) {
    const header = loop ? fresh('test') : null
    if (loop) start(header)
    const cond = expr()
    if (!loop && take('goto')) {
      const yes = name(), explicit = take('else')
      if (explicit) take('goto')
      const no = explicit ? name() : fresh('fall')
      finish('if', [cond], [yes, no])
      if (!explicit) start(no)
      return false
    }
    const yes = fresh(loop ? 'body' : 'then'), end = fresh('end')
    const no = loop ? end : fresh('else')
    const term = current
    finish('if', [cond], [yes, no])
    start(yes)
    scope(depth)
    jump(loop ? header : end)
    if (!loop) {
      separators()
      if (take('else')) {
        start(no)
        scope(depth)
        jump(end)
      } else term.term.targets[1] = end
    }
    start(end)
    return true
  }
  function sequence(depth) {
    if (depth > 24) fail('nesting exceeds 24 levels')
    while (true) {
      separators()
      if (!peek() || peek() === '}') return
      if (tokens[pos + 1].value === ':') {
        const id = name()
        need(':')
        start(id)
        continue
      }
      if (!current) start(blocks.length ? fresh('dead') : '$entry')
      if (take('if')) {
        if (branch(false, depth)) continue
      } else if (take('while')) {
        branch(true, depth)
        continue
      } else if (take('return')) finish('return', [expr()])
      else if (take('goto')) finish('goto', [], [name()])
      else if (take('trace')) emit(null, 'trace', [expr()])
      else {
        const dest = name()
        need('=')
        const before = current.body.length
        const val = expr()
        // Fuse only the top operation of this RHS into its final destination.
        if (current.body.length > before) current.body[current.body.length - 1].dest = dest
        else emit(dest, 'copy', [val])
      }
      if (peek() && peek() !== '}' && peek() !== ';') fail('expected a newline or semicolon')
    }
  }
  separators()
  while (take('input')) {
    do {
      const id = name()
      if (inputs.has(id)) fail('duplicate input ' + id)
      let value = 0
      if (take('=')) {
        const sign = take('-') ? -1 : 1
        value = (sign * number()) | 0
      }
      inputs.set(id, value)
    } while (take(','))
    need(';')
    separators()
  }
  sequence(0)
  if (peek()) fail('unmatched }')
  if (!blocks.length) fail('empty program')
  if (current) finish('return', [0])
  for (const b of blocks) for (const id of b.term.targets) {
    if (!labels.has(id)) throw new Error(`${b.id} · unknown target ${id}`)
  }
  // An edge to the first label needs a real preheader for initial φ operands.
  const first = blocks[0].id
  if (blocks.some(b => b.term.targets.includes(first))) {
    const byId = new Map(blocks.map(b => [b.id, b]))
    const reached = new Set([first])
    for (const id of reached) {
      const targets = byId.get(id).term.targets
      if (targets.includes(first)) {
        blocks.unshift({id: '$start', body: [], phis: [], term: {op: 'goto', args: [], targets: [first]}})
        break
      }
      for (const to of targets) reached.add(to)
    }
  }
  return {entry: blocks[0].id, blocks, inputs, params: [], form: 'ir'}
}
