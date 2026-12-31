import {parse} from './frontend.js'
import {analyze, liveness} from './graph.js'
import {buildSSA, verifySSA} from './ssa.js'
import {optimize} from './optimize.js'
import {execute} from './machine.js'

export function compile(source) {
  const original = parse(source)
  const graph = analyze(original)
  const ssa = buildSSA(graph)
  verifySSA(ssa, graph)
  const optimized = optimize(ssa)
  verifySSA(optimized, graph)
  const live = liveness(graph.program, graph)
  return {original, graph, ssa, optimized, live}
}

export function compare(unit, inputs = {}, limit = 10000) {
  const {graph, original, ssa, optimized} = unit
  const result = execute(original, graph, inputs, limit)
  const same = (a, b) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
  for (const ir of [ssa, optimized]) {
    const other = execute(ir, graph, inputs, limit)
    if (result.halted !== other.halted || !Object.is(result.value, other.value) ||
        !same(result.trace, other.trace) || !same(result.path, other.path)) {
      throw new Error('Execution mismatch in ' + ir.form)
    }
  }
  return result
}

export function format(ins, pred) {
  const {op, args, dest, targets} = ins
  if (op === 'phi') return dest + ' = φ(' + args.map((v, i) => pred[i] + ': ' + v).join(', ') + ')'
  if (op === 'if') return `if ${args[0]} goto ${targets[0]} else ${targets[1]}`
  if (op === 'goto') return 'goto ' + targets[0]
  if (op === 'return' || op === 'trace') return op + ' ' + args[0]
  const prefix = op === 'neg' ? '-' : op === '!' ? '!' : ''
  return dest + ' = ' + prefix + args.join(' ' + op + ' ')
}

export function instructions(b, graph) {
  return [...b.phis, ...b.body, b.term].map(i => format(i, graph.pred.get(b.id)))
}

export function list(set) {
  return [...set].join(', ') || '∅'
}

export function detail(unit, id) {
  const {graph: g, live} = unit
  return [
    'Predecessors   ' + list(g.pred.get(id)),
    'Successors     ' + list(g.succ.get(id)),
    'Dominator      ' + (g.idom.get(id) || 'root'),
    'Frontier       ' + list(g.df.get(id)),
    'IR live in     ' + list(live.liveIn.get(id)),
    'IR live out    ' + list(live.liveOut.get(id)),
    ...[g.program, unit.ssa, unit.optimized].flatMap(ir => [
      '', ir.form.toUpperCase(), ...instructions(ir.blocks.find(b => b.id === id), g)
    ])
  ].join('\n')
}

export function report(unit) {
  const {graph: g, ssa, optimized} = unit
  return [
    'SSA STUDIO   /   ' + g.rpo.length + ' reachable blocks',
    'RPO            ' + g.rpo.join(' → '),
    'Unreachable    ' + list(g.dead),
    'Entry values   ' + list(ssa.params.map(p => p + '.0 = ' + (ssa.inputs.get(p) || 0))),
    'Constants      ' + optimized.stats.constants,
    'Defs removed   ' + optimized.stats.removed,
    ...g.loops.map(l => `Loop ${l.tail} → ${l.head}   {${list(l.members)}}`),
    ...g.rpo.flatMap(id => ['', '── ' + id + ' ──', detail(unit, id)])
  ].join('\n')
}
