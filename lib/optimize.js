import {operation} from './machine.js'

// Sparse lattice propagation over all CFG edges. Keep branch structure observable.
export function optimize(ssa) {
  const unknown = Symbol('unknown'), varying = Symbol('varying')
  const values = new Map(), users = new Map(), work = []
  for (const p of ssa.params) values.set(p + '.0', varying)
  for (const b of ssa.blocks) for (const ins of [...b.phis, ...b.body]) {
    if (!ins.dest) continue
    work.push(ins)
    values.set(ins.dest, unknown)
    for (const v of ins.args) if (typeof v === 'string') {
      if (!users.has(v)) users.set(v, [])
      users.get(v).push(ins)
    }
  }
  const value = arg => typeof arg === 'number' ? arg : values.get(arg)
  function merge(a, b) {
    if (a === unknown) return b
    return b === unknown || a === b ? a : varying
  }
  function transfer(ins) {
    const args = ins.args.map(value)
    if (ins.op === 'phi') return args.reduce(merge, unknown)
    if (args.includes(varying)) return varying
    if (args.includes(unknown)) return unknown
    return operation(ins.op, ...args)
  }
  const pending = new Set(work)
  while (work.length) {
    const ins = work.pop()
    pending.delete(ins)
    const old = values.get(ins.dest)
    if (old === varying) continue
    const next = merge(old, transfer(ins))
    if (next === old) continue
    values.set(ins.dest, next)
    for (const user of users.get(ins.dest) || []) if (!pending.has(user)) {
      work.push(user)
      pending.add(user)
    }
  }
  const substitute = arg => typeof value(arg) === 'number' ? value(arg) : arg
  const defs = new Map(), roots = []
  function rewrite(ins) {
    const out = {...ins, args: ins.args.map(substitute)}
    if (ins.targets) out.targets = [...ins.targets]
    if (ins.dest) defs.set(ins.dest, out)
    else roots.push(...out.args)
    return out
  }
  const blocks = ssa.blocks.map(b => ({
    id: b.id, phis: b.phis.map(rewrite), body: b.body.map(rewrite), term: rewrite(b.term)
  }))
  // Mark from control, returns and trace effects. Unobserved φ cycles die together.
  const live = new Set()
  while (roots.length) {
    const v = roots.pop()
    if (typeof v !== 'string' || live.has(v)) continue
    live.add(v)
    if (defs.has(v)) roots.push(...defs.get(v).args)
  }
  const keep = ins => !ins.dest || live.has(ins.dest)
  for (const b of blocks) {
    b.body = b.body.filter(keep)
    b.phis = b.phis.filter(keep)
  }
  const constants = [...values.values()].filter(v => typeof v === 'number').length
  const removed = defs.size - [...defs.keys()].filter(v => live.has(v)).length
  return {...ssa, blocks, form: 'optimized', params: ssa.params.filter(p => live.has(p + '.0')),
    stats: {constants, removed}}
}
