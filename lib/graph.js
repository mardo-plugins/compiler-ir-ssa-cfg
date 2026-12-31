function table(order, init) {
  return new Map(order.map(id => [id, init()]))
}

export function analyze(ir) {
  const all = new Map(ir.blocks.map(b => [b.id, b]))
  const succ = new Map(), post = []
  function visit(id) {
    if (succ.has(id)) return
    const next = [...new Set(all.get(id).term.targets)]
    succ.set(id, next)
    next.forEach(visit)
    post.push(id)
  }
  visit(ir.entry)
  const rpo = post.reverse(), index = new Map(rpo.map((id, i) => [id, i]))
  const pred = table(rpo, () => [])
  for (const id of rpo) for (const to of succ.get(id)) pred.get(to).push(id)
  const dead = ir.blocks.filter(b => !succ.has(b.id)).map(b => b.id)
  const program = {...ir, blocks: ir.blocks.filter(b => succ.has(b.id))}

  // Cooper–Harvey–Kennedy. The entry is its own sentinel only during iteration.
  const idom = new Map([[ir.entry, ir.entry]])
  function intersect(a, b) {
    while (a !== b) {
      while (index.get(a) > index.get(b)) a = idom.get(a)
      while (index.get(b) > index.get(a)) b = idom.get(b)
    }
    return a
  }
  let changed
  do {
    changed = false
    for (let i = 1; i < rpo.length; i++) {
      const id = rpo[i]
      const parent = pred.get(id).filter(p => idom.has(p)).reduce(intersect)
      if (parent !== idom.get(id)) {
        changed = true
        idom.set(id, parent)
      }
    }
  } while (changed)
  idom.set(ir.entry, null)
  const children = table(rpo, () => []), df = table(rpo, () => new Set())
  for (const id of rpo) {
    if (id !== ir.entry) children.get(idom.get(id)).push(id)
    if (pred.get(id).length < 2) continue
    for (const p of pred.get(id)) {
      for (let runner = p; runner !== idom.get(id); runner = idom.get(runner)) df.get(runner).add(id)
    }
  }
  const enter = new Map(), leave = new Map()
  let clock = 0
  function stamp(id) {
    enter.set(id, clock++)
    children.get(id).forEach(stamp)
    leave.set(id, clock++)
  }
  stamp(ir.entry)
  function dominates(a, b) {
    return enter.get(a) <= enter.get(b) && leave.get(a) >= leave.get(b)
  }
  const loops = []
  for (const tail of rpo) for (const head of succ.get(tail)) {
    if (!dominates(head, tail)) continue
    const members = new Set([head]), todo = [tail]
    while (todo.length) {
      const id = todo.pop()
      if (members.has(id)) continue
      members.add(id)
      todo.push(...pred.get(id))
    }
    loops.push({tail, head, members: rpo.filter(id => members.has(id))})
  }
  return {program, rpo, pred, succ, dead, idom, children, df, dominates, loops}
}

// A φ reads its incoming value on the corresponding edge, before the parallel writes.
export function liveness(program, graph) {
  const {rpo, succ, pred} = graph
  const byId = new Map(program.blocks.map(b => [b.id, b]))
  const use = table(rpo, () => new Set()), def = table(rpo, () => new Set())
  const liveIn = table(rpo, () => new Set()), liveOut = table(rpo, () => new Set())
  // The original IR may still contain unreachable islands. Only reachable
  // blocks have edges and data-flow sets in this graph.
  for (const id of rpo) {
    const b = byId.get(id), defs = def.get(id)
    for (const phi of b.phis) defs.add(phi.dest)
    for (const ins of [...b.body, b.term]) {
      for (const arg of ins.args) if (typeof arg === 'string' && !defs.has(arg)) use.get(b.id).add(arg)
      if (ins.dest) defs.add(ins.dest)
    }
  }
  // Monotone growth from the empty sets. No kill set changes during iteration.
  let changed
  do {
    changed = false
    for (let i = rpo.length - 1; i >= 0; i--) {
      const id = rpo[i], input = liveIn.get(id), out = liveOut.get(id)
      const size = input.size + out.size
      for (const to of succ.get(id)) {
        for (const v of liveIn.get(to)) out.add(v)
        const edge = pred.get(to).indexOf(id)
        for (const phi of byId.get(to).phis) {
          if (typeof phi.args[edge] === 'string') out.add(phi.args[edge])
        }
      }
      for (const v of use.get(id)) input.add(v)
      for (const v of out) if (!def.get(id).has(v)) input.add(v)
      if (input.size + out.size !== size) changed = true
    }
  } while (changed)
  return {liveIn, liveOut, use, def}
}
