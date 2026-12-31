export function buildSSA(graph) {
  const {program, df, pred, succ, children} = graph
  const blocks = program.blocks.map(b => ({id: b.id, phis: [], body: b.body, term: b.term}))
  const byId = new Map(blocks.map(b => [b.id, b]))
  const sites = new Map()
  for (const b of blocks) for (const {dest} of b.body) {
    // Expression temporaries are single-definition and used only in this block.
    if (!dest || dest.startsWith('$')) continue
    if (!sites.has(dest)) sites.set(dest, new Set())
    sites.get(dest).add(b.id)
  }
  let phiCount = 0
  for (const [base, defs] of sites) {
    const placed = new Set(), work = [...defs]
    for (let i = 0; i < work.length; i++) for (const id of df.get(work[i])) {
      if (placed.has(id)) continue
      if (++phiCount > 1024) throw new Error('Exceeded 1024 φ nodes')
      placed.add(id)
      byId.get(id).phis.push({op: 'phi', base, args: Array(pred.get(id).length)})
      if (!defs.has(id)) work.push(id)
    }
  }

  const stacks = new Map(), serial = new Map(), params = new Set()
  function read(value) {
    if (typeof value === 'number') return value
    const versions = stacks.get(value)
    if (versions && versions.length) return versions[versions.length - 1]
    params.add(value)
    return value + '.0'
  }
  function rename(id) {
    const b = byId.get(id), pushed = []
    function define(base) {
      if (!stacks.has(base)) stacks.set(base, [])
      const n = (serial.get(base) || 0) + 1
      serial.set(base, n)
      const version = base + '.' + n
      stacks.get(base).push(version)
      pushed.push(base)
      return version
    }
    for (const phi of b.phis) phi.dest = define(phi.base)
    b.body = b.body.map(ins => {
      const args = ins.args.map(read)
      return {...ins, args, dest: ins.dest && define(ins.dest)}
    })
    b.term = {...b.term, args: b.term.args.map(read), targets: [...b.term.targets]}
    for (const to of succ.get(id)) {
      const slot = pred.get(to).indexOf(id)
      for (const phi of byId.get(to).phis) phi.args[slot] = read(phi.base)
    }
    children.get(id).forEach(rename)
    for (const base of pushed) stacks.get(base).pop()
  }
  rename(program.entry)
  return {...program, blocks, params: [...params], form: 'ssa'}
}

const unary = new Set(['trace', 'copy', 'neg', '!'])
const binary = new Set(['+', '-', '*', '/', '%', '<', '>', '<=', '>=', '==', '!=', '&&', '||'])

export function verifySSA(ir, graph) {
  const defs = new Map(), remaining = new Map(graph.program.blocks.map(b => [b.id, b.term]))
  if (ir.entry !== graph.program.entry) throw new Error('Wrong SSA entry')
  function define(dest, id, index) {
    if (typeof dest !== 'string' || !dest) throw new Error('Missing SSA destination')
    if (defs.has(dest)) throw new Error('Multiple definitions of ' + dest)
    defs.set(dest, {id, index})
  }
  for (const p of ir.params) define(p + '.0', ir.entry, -2)
  for (const b of ir.blocks) {
    const term = remaining.get(b.id)
    if (!term) throw new Error('Duplicate or unknown SSA block ' + b.id)
    remaining.delete(b.id)
    // Branch order is observable even when both edges lead to the same block.
    if (b.term.op !== term.op || b.term.args.length !== term.args.length ||
        b.term.targets.length !== term.targets.length || term.targets.some((to, i) => to !== b.term.targets[i])) {
      throw new Error('Inconsistent control flow at ' + b.id)
    }
    for (const phi of b.phis) {
      if (phi.op !== 'phi') throw new Error('Invalid φ at ' + b.id)
      define(phi.dest, b.id, -1)
    }
    b.body.forEach((ins, i) => {
      const arity = unary.has(ins.op) ? 1 : binary.has(ins.op) ? 2 : -1
      if (!Array.isArray(ins.args) || ins.args.length !== arity) throw new Error('Invalid instruction at ' + b.id)
      if (ins.op !== 'trace') define(ins.dest, b.id, i)
      else if (ins.dest != null) throw new Error('Trace cannot define a value')
    })
  }
  if (remaining.size) throw new Error('Missing reachable SSA block')
  function check(arg, id, index) {
    if (typeof arg === 'number') {
      if (!Object.is(arg, arg | 0)) throw new Error('Invalid i32 constant at ' + id)
      return
    }
    const d = defs.get(arg)
    if (!d || (d.id === id ? d.index >= index : !graph.dominates(d.id, id))) {
      throw new Error(`${id} · ${arg} has no dominating definition`)
    }
  }
  for (const b of ir.blocks) {
    const from = graph.pred.get(b.id)
    for (const phi of b.phis) {
      if (phi.args.length !== from.length) throw new Error('Wrong φ arity')
      from.forEach((id, i) => check(phi.args[i], id, Infinity))
    }
    for (const [index, ins] of [...b.body, b.term].entries()) {
      for (const arg of ins.args) check(arg, b.id, index)
    }
  }
  return true
}
