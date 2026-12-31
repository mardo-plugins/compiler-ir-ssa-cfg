// Total, side-effect-free i32 operations. Division truncates toward zero.
export function operation(op, a, b) {
  switch (op) {
    case 'copy': return a | 0
    case 'neg': return -a | 0
    case '!': return +!a
    case '+': return (a + b) | 0
    case '-': return (a - b) | 0
    case '*': return Math.imul(a, b)
    case '/': return b === 0 ? 0 : (a / b) | 0
    case '%': return b === 0 ? 0 : (a % b) | 0
    case '<': return +(a < b)
    case '>': return +(a > b)
    case '<=': return +(a <= b)
    case '>=': return +(a >= b)
    case '==': return +(a === b)
    case '!=': return +(a !== b)
    case '&&': return +(!!a && !!b)
    case '||': return +(!!a || !!b)
    default: throw new Error('Invalid operation ' + op)
  }
}

export function execute(program, graph, inputs = {}, limit = 10000) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100000) throw new Error('Invalid block budget')
  const byId = new Map(program.blocks.map(b => [b.id, b]))
  const initial = new Map(program.inputs), env = new Map()
  for (const [name, n] of Object.entries(inputs)) {
    if (!Number.isSafeInteger(n)) throw new Error('Expected an integer input')
    initial.set(name, n | 0)
  }
  if (program.form === 'ir') {
    for (const [name, n] of initial) env.set(name, n)
  } else for (const name of program.params) env.set(name + '.0', initial.get(name) || 0)
  function read(arg) {
    if (typeof arg === 'number') return arg
    if (env.has(arg)) return env.get(arg)
    if (program.form === 'ir') return 0
    throw new Error('Undefined SSA use ' + arg)
  }
  let id = program.entry, previous = null
  const trace = [], path = []
  for (let step = 0; step < limit; step++) {
    const b = byId.get(id), edge = graph.pred.get(id).indexOf(previous)
    const parallel = b.phis.map(phi => read(phi.args[edge]))
    b.phis.forEach((phi, i) => env.set(phi.dest, parallel[i]))
    for (const ins of b.body) {
      if (ins.op === 'trace') trace.push(read(ins.args[0]))
      else env.set(ins.dest, operation(ins.op, ...ins.args.map(read)))
    }
    const t = b.term
    if (t.op === 'return') {
      path.push(id)
      return {halted: true, value: read(t.args[0]), trace, path}
    }
    const branch = t.op === 'if', taken = branch && !!read(t.args[0])
    path.push(id + (branch ? (taken ? ':T' : ':F') : ''))
    previous = id
    id = t.targets[branch && !taken ? 1 : 0]
  }
  return {halted: false, value: null, trace, path}
}
