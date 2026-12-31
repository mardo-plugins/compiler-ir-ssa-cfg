// One bounded, synchronous snapshot per command. Mardo's ranges are UTF-16.
function source(doc, langs, max) {
  const blocks = doc.codeBlocks().filter(b => typeof b.lang === 'string' && langs.includes(b.lang.toLowerCase()))
  const caret = doc.selection()[0]
  const block = blocks.find(b => b.at[0] <= caret && caret < b.at[1]) ||
    blocks.find(b => b.at[1] === caret) ||
    (blocks.length === 1 && blocks[0])
  if (!block) throw new Error('Place the caret in a fenced block tagged ' + langs.join(', ') + '.')
  const [start, end] = block.at
  if (end - start > max) throw new Error('Block is too large for this command.')
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > doc.length) {
    throw new Error('Invalid code block range.')
  }
  const lines = doc.readText({range: block.at}).replace(/\r\n?/g, '\n').trim().split('\n')
  if (/^(?:```|~~~)/.test(lines[0])) {
    const mark = lines.shift()[0]
    if (lines.length && lines[lines.length - 1].trim().startsWith(mark.repeat(3))) lines.pop()
  }
  return lines.join('\n')
}

export function editor({doc, mardo}, prefix, langs, max, action) {
  let scene = [], revision = 0, picker = null
  const current = () => mardo.editorInfo({editor: doc.id})
  function show(item, turn) {
    if (turn !== revision) return
    const info = current()
    if (!info) return
    const id = prefix + '-' + turn
    const at = {window: info.window, place: 'modal'}
    if (item.choices) {
      picker = item.pick
      scene = [{id, kind: 'picker', mode: 'filter', at: {window: info.window},
        choices: item.choices, placeholder: 'Select a block'}]
    } else if (item.svg) {
      // A single static vector image. No script, scroll handler or external assets.
      const html = '<div style="width: min(80vw, 980px)">' +
        item.svg.replace('<svg ', '<svg style="display:block;width:100%;height:auto;max-height:78vh" ') + '</div>'
      scene = [{id, kind: 'html', at, html}]
    } else scene = [{id, kind: 'text', at, text: item.text, style: 'font-family: var(--mardo-mono)'}]
  }
  return {
    on: {
      async command({command, editor}) {
        if ((editor && editor !== doc.id) || typeof command !== 'string' || !command.startsWith(prefix + '-')) return
        const turn = ++revision
        picker = null
        scene = []
        if (!current()) return
        try {
          if (mardo.editorInfo({editor: doc.id})?.capped) throw new Error('Document exceeds the editor limit.')
          const item = action(command.slice(prefix.length + 1), source(doc, langs, max))
          if (item.copy) {
            const ok = await mardo.clipboard({mode: 'write', text: item.copy})
            show({text: ok ? 'Copied ' + item.name + '.' : 'Clipboard write declined.'}, turn)
          } else show(item, turn)
        } catch (error) {
          show({text: error?.message || 'Unable to read the current block.'}, turn)
        }
      },
      pick({id, data, cancelled}) {
        if (scene[0]?.id !== id || !picker) return
        const pick = picker
        picker = null
        scene = []
        if (!cancelled) show({text: pick(data)}, ++revision)
      },
      dismiss({id}) {
        if (scene[0]?.id === id) { scene = []; picker = null }
      }
    },
    onRender() { return scene },
    onUnload() { revision++; picker = null; scene = [] }
  }
}
