import {editor} from './lib/editor.js'
import {compile, compare, detail, list, report} from './lib/studio.js'
import {diagram} from './lib/diagram.js'

export function action(command, source) {
  const unit = compile(source)
  const {graph, optimized} = unit
  if (command === 'inspect') return {
    choices: graph.rpo.map(id => ({
      title: id, data: {id},
      detail: `idom  ${graph.idom.get(id) || 'root'}    ·    DF  ${list(graph.df.get(id))}`
    })),
    pick: data => data && graph.pred.has(data.id) ? data.id + '\n\n' + detail(unit, data.id) : 'Unknown block'
  }
  if (command === 'run') {
    const load = Math.max(...unit.ssa.blocks.map(b => b.body.length + b.phis.length + 1))
    const result = compare(unit, {}, Math.min(2000, Math.floor(30000 / load)))
    const short = a => a.slice(0, 48).join(' → ') + (a.length > 48 ? ' …' : '')
    return {text: [
      result.halted ? 'Matched return  ' + result.value : 'Block budget reached · matched prefix only',
      'IR  =  SSA  =  optimized SSA', '',
      `${result.path.length} visits   ·   ${optimized.stats.constants} constants   ·   ${optimized.stats.removed} definitions removed`,
      '', 'Trace   ' + (short(result.trace) || '∅'), '', 'Path   ' + short(result.path)
    ].join('\n')}
  }
  if (command === 'copy-report') return {copy: report(unit), name: 'analysis and IR'}
  const svg = diagram(unit, command.replace(/^copy-/, ''))
  return command.startsWith('copy-') ? {copy: svg, name: 'SVG'} : {svg}
}

export function onLoad(context) {
  return editor(context, 'ssa', ['cfg', 'ssa', 'ir'], 20000, action)
}
