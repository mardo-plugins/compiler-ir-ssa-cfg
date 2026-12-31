import {instructions, list} from './studio.js'

const ink = '#162f43', muted = '#577184', green = '#007669', blue = '#3556a4', red = '#b33d22'
const mono = 'Menlo, Consolas, monospace'
const entities = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;', '\n': '&#10;', '\r': '&#13;', '\t': '&#9;'}
const escape = s => String(s).replace(/[&<>"'\u0000-\u001f\ud800-\udfff\ufffe\uffff]/gu, ch => entities[ch] || '�')
function label(x, y, value, size, color, extra = '') {
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" ${extra}>${escape(value)}</text>`
}

function wrap(line, color) {
  const rows = []
  while (line.length > 54) {
    const space = line.lastIndexOf(' ', 54)
    const cut = space > 14 ? space : 54
    rows.push({text: line.slice(0, cut), color})
    line = '  ' + line.slice(cut).trimStart()
  }
  rows.push({text: line, color})
  return rows
}

export function diagram(unit, mode = 'cfg') {
  if (!['cfg', 'tree', 'optimized'].includes(mode)) throw new Error('Unknown graph')
  const {graph: g} = unit, tree = mode === 'tree'
  const ir = mode === 'optimized' ? unit.optimized : unit.ssa
  const blocks = new Map(ir.blocks.map(b => [b.id, b]))
  const order = new Map(g.rpo.map((id, i) => [id, i]))
  const depth = new Map([[ir.entry, 0]]), nodes = new Map(), edges = [], layers = []
  for (const id of g.rpo) {
    const b = blocks.get(id), rank = depth.get(id)
    const lines = tree ? [
      'idom   ' + (g.idom.get(id) || 'root'), 'DF     ' + (g.df.get(id).size ? list(g.df.get(id)) : '—')
    ] : instructions(b, g)
    const rows = lines.flatMap((s, i) => wrap(s,
      tree ? (i ? blue : muted) : i < b.phis.length ? blue : i === lines.length - 1 ? green : ink))
    const chars = Math.max(id.length + 6, ...rows.map(row => row.text.length))
    const node = {id, rows, rank, w: Math.max(242, chars * 8 + 36), h: 56 + rows.length * 19}
    nodes.set(id, node)
    if (!layers[rank]) layers[rank] = []
    layers[rank].unshift(node)
    const next = tree ? [...g.children.get(id)].reverse() : b.term.targets
    next.forEach((to, i) => {
      const forward = order.get(to) > order.get(id)
      if (forward) depth.set(to, Math.max(depth.get(to) || 0, rank + 1))
      const loop = !tree && g.dominates(to, id)
      const tag = !tree && next.length > 1 ? (i ? 'F' : 'T') : ''
      edges.push({from: id, to, loop, forward, tag, i, n: next.length})
    })
  }

  // Only adjacent forward arcs use the inter-layer gap. Long arcs bypass
  // intervening blocks in reserved exterior lanes on either side.
  let left = 0, right = 0
  const incoming = new Map(g.rpo.map(id => [id, []]))
  for (const e of edges) {
    const delta = nodes.get(e.to).rank - nodes.get(e.from).rank
    e.lane = !e.forward ? ++right : delta > 1 ? -(++left) : 0
    incoming.get(e.to).push(e)
  }
  const spans = layers.map(layer => layer.reduce((w, b) => w + b.w + 42, -42))
  const inner = Math.max(510, ...spans)
  const start = 36 + left * 18, width = start + inner + 36 + right * 18
  let y = 102
  layers.forEach((layer, rank) => {
    let x = start + (inner - spans[rank]) / 2
    const maxH = Math.max(...layer.map(b => b.h))
    for (const b of layer) {
      b.x = x
      b.y = y
      b.bottom = y + maxH
      x += b.w + 42
    }
    y += maxH + 78
  })
  const height = y + 16
  // Route incoming ports in spatial order, independently of the φ operand order.
  function approach(edge) {
    const b = nodes.get(edge.from)
    if (edge.lane) return (edge.lane < 0 ? start : start + inner) + 18 * edge.lane
    return b.x + b.w * (edge.i + 1) / (edge.n + 1)
  }
  for (const group of incoming.values()) group.sort((a, b) => approach(a) - approach(b))
  const title = tree ? 'Dominator tree' : mode === 'cfg' ? 'Control flow  /  SSA' : 'Control flow  /  optimized'
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Helvetica, Arial, sans-serif">`,
    `<title>${title}</title><desc>${nodes.size} blocks in reverse postorder. ${g.dead.length} unreachable blocks pruned.</desc>`,
    `<rect width="${width}" height="${height}" fill="#f4f7fa"/>`,
    label(26, 28, 'COMPILER    /    01     •     SSA STUDIO', 10, green, 'font-weight="bold" letter-spacing="1.8"'),
    label(26, 60, title, 24, ink, 'font-weight="bold"'),
    label(width - 26, 56, `${nodes.size} block${nodes.size === 1 ? "" : "s"}   /   ${g.loops.length} back edge${g.loops.length === 1 ? "" : "s"}`, 12, muted, 'text-anchor="end"'),
    `<path d="M26 77 H${width - 26}" stroke="#ccdae3" stroke-opacity="1"/>`
  ]
  const tags = []
  for (const e of edges) {
    const a = nodes.get(e.from), b = nodes.get(e.to)
    const group = incoming.get(e.to)
    const sx = a.x + a.w * (e.i + 1) / (e.n + 1), sy = a.y + a.h
    const tx = b.x + b.w * (group.indexOf(e) + 1) / (group.length + 1), ty = b.y
    const color = e.loop ? red : e.tag === 'T' ? green : e.tag ? blue : muted
    let d = `M${sx} ${sy} V${a.bottom + 24}`
    if (!e.lane) {
      d += ` C${sx} ${ty - 31} ${tx} ${ty - 46} ${tx} ${ty - 10}`
    } else {
      const lane = (e.lane > 0 ? start + inner : start) + e.lane * 18
      d += ` V${a.bottom + 34 + 8 * e.i} H${lane} V${ty - 22} H${tx} V${ty - 10}`
    }
    out.push(`<path d="${d} V${ty - 6}" stroke="${color}" stroke-opacity="1" fill="none" stroke-width="1.8" stroke-linejoin="round"${e.loop ? ' stroke-dasharray="5 3"' : ''}/>`,
      `<path d="M${tx - 4.5} ${ty - 9} h9 l-4.5 9 Z" fill="${color}"/>`)
    if (e.tag) tags.push(label(sx + 7, sy + 17, e.tag, 12, color, 'font-weight="bold"'))
  }
  out.push(...tags)
  for (const b of nodes.values()) {
    const tone = b.id === ir.entry ? green : ink
    out.push(`<g transform="translate(${b.x} ${b.y})">`,
      `<rect y="3" width="${b.w}" height="${b.h}" rx="9" fill="#dfe7ed"/>`,
      `<rect width="${b.w}" height="${b.h}" rx="9" fill="white" stroke="#b7cad6" stroke-opacity="1"/>`,
      `<path d="M0 9 Q0 0 9 0 H${b.w - 9} Q${b.w} 0 ${b.w} 9 V33 H0 Z" fill="${tone}"/>`,
      label(14, 22, b.id, 13, 'white', `font-weight="bold" font-family="${mono}"`),
      label(b.w - 14, 22, String(order.get(b.id) + 1).padStart(2, '0'), 11, '#bfdedc', 'text-anchor="end"'),
      `<g font-family="${mono}">`)
    b.rows.forEach((row, i) => out.push(label(15, 54 + i * 19, row.text, 12, row.color)))
    out.push('</g></g>')
  }
  out.push(label(26, height - 21, tree ? 'Immediate dominance   /   DF = dominance frontier' :
    'T  true     F  false     /     dashed red  natural back edge     /     φ  parallel merge', 12, muted),
    label(width - 26, height - 21, 'RPO  01–' + String(nodes.size).padStart(2, '0'), 11, muted, 'text-anchor="end"'), '</svg>')
  return out.join('')
}
