/**
 * Matrix table commands and AI table/cell generation streaming.
 */
import { splitColumns } from '@mindmap-prompt/core/draft.js'
import { applyMatrixEventToMatrix } from '@mindmap-prompt/core/matrix.js'
import { applyMatrixPaste, normalizeRange, parseMatrixClipboard } from '@mindmap-prompt/core/matrix-exchange.js'
import {
  DEFAULT_ROW_HEADER, acceptMatrixDrafts, clearMatrixDrafts,
  isMatrixRenderable, matrixDrafts, newId,
} from '@mindmap-prompt/core/model.js'
import { renderMatrix } from '@mindmap-prompt/core/render.js'
import { htmlTableToGrid } from './clipboard.js'
import { FILL_KEY, MATRIX_KEY, MORE_KEY } from './constants.js'

export function createMatrixActions({
  docRef,
  stored,
  draft,
  wantColumns,
  update,
  runStream,
  flash,
}) {
  const patchMatrix = (fn, tag) => update(d => {
    const matrix = fn(d.matrix ?? { rowHeader: '', columns: [], rows: [] })
    return matrix === d.matrix ? d : { ...d, matrix }
  }, tag)

  const mapRow = (id, fn) => m => ({ ...m, rows: m.rows.map(r => r.id === id ? fn(r) : r) })
  const cellKey = (rowId, columnId) => `cell:${rowId}:${columnId}`

  const matrixBody = (m, mode) => ({
    mode,
    background: docRef.current.background,
    keyword: docRef.current.title,
    rowHeader: m?.rowHeader || '',
    columns: (m?.columns || []).map(c => c.label.trim()).filter(Boolean),
    rows: (m?.rows || []).map(r => r.label.trim()).filter(Boolean),
    table: renderMatrix(m),
  })

  const applyMatrixEvent = (event, runId) => patchMatrix(m => applyMatrixEventToMatrix(m, event), `ai:${runId}`)

  return {
    KEY: MATRIX_KEY,
    MORE_KEY,
    FILL_KEY,
    drafts: matrixDrafts(stored.matrix),
    fill: async () => {
      const m = docRef.current.matrix
      if (!isMatrixRenderable(m)) return
      const done = await runStream(FILL_KEY, 'matrix', 'AI 填写空白格', 'matrix', matrixBody(m, 'fill'), applyMatrixEvent)
      if (done) flash('AI 草稿已填入空白格：蓝色的是草稿，采用或改过之后才会写进提示词')
    },
    acceptDrafts: () => update(d => {
      const matrix = acceptMatrixDrafts(d.matrix)
      return matrix === d.matrix ? d : { ...d, matrix }
    }),
    acceptCell: (rowId, columnId) => update(d => {
      const matrix = acceptMatrixDrafts(d.matrix, rowId, columnId)
      return matrix === d.matrix ? d : { ...d, matrix }
    }),
    clearDrafts: () => update(d => {
      const matrix = clearMatrixDrafts(d.matrix)
      return matrix === d.matrix ? d : { ...d, matrix }
    }),
    cellKey,
    createEmpty: () => update(d => ({
      ...d,
      matrix: {
        rowHeader: DEFAULT_ROW_HEADER,
        columns: [{ id: newId(), label: '', question: '' }],
        rows: [{ id: newId(), label: '', cells: {}, options: {}, drafts: {} }],
      },
    })),
    generate: async () => {
      const d = docRef.current
      const effectiveKeyword = d.title.trim()
      if (!effectiveKeyword) {
        flash('先在左侧输入表格主题，或点下方分词填入', 'error')
        return
      }
      update(current => current.draftSeen === draft ? current : ({ ...current, draftSeen: draft }), '', { history: false })
      let eventsSeen = 0
      const done = await runStream(
        MATRIX_KEY,
        'matrix',
        `生成表格「${effectiveKeyword}」`,
        'matrix',
        { ...matrixBody(null, 'matrix'), keyword: effectiveKeyword, wanted: splitColumns(wantColumns) },
        (event, runId) => {
          if (eventsSeen === 0) update(current => ({ ...current, matrix: { rowHeader: '', columns: [], rows: [] } }), `ai:${runId}`)
          eventsSeen += 1
          applyMatrixEvent(event, runId)
        },
      )
      if (done) flash('表格生成好了：点格子填写，或让 AI 针对这一格给候选')
    },
    more: async mode => {
      const m = docRef.current.matrix
      const done = await runStream(
        MORE_KEY,
        'matrix',
        mode === 'rows' ? 'AI 补充行' : 'AI 补充列',
        'matrix',
        matrixBody(m, mode),
        applyMatrixEvent,
      )
      if (done) flash(`AI 加了 ${done.count} ${mode === 'rows' ? '行' : '列'}`)
    },
    cellAi: async (rowId, columnId) => {
      const d = docRef.current
      const m = d.matrix
      const row = m?.rows.find(r => r.id === rowId)
      const column = m?.columns.find(c => c.id === columnId)
      if (!row || !column) return
      let seenValues = 0
      await runStream(
        cellKey(rowId, columnId),
        'values',
        `候选「${row.label} × ${column.label}」`,
        'suggest',
        {
          mode: 'values',
          background: d.background,
          keyword: d.title,
          path: [`${m.rowHeader || '行'}：${row.label}`],
          label: column.label,
          question: column.question,
          value: row.cells[columnId] || '',
          existing: row.options?.[columnId] || [],
          siblings: [],
          outline: renderMatrix(m),
        },
        (event, runId) => {
          if (event.type !== 'value') return
          const replaceExisting = seenValues === 0
          seenValues += 1
          patchMatrix(mapRow(rowId, r => {
            const options = replaceExisting ? [event.value] : [...(r.options?.[columnId] || []), event.value]
            return { ...r, options: { ...r.options, [columnId]: options } }
          }), `ai:${runId}`)
        },
      )
    },
    setHeader: rowHeader => patchMatrix(m => ({ ...m, rowHeader }), 'm:header'),
    setColumn: (id, patch) => patchMatrix(m => ({
      ...m,
      columns: m.columns.map(c => c.id === id ? { ...c, ...patch } : c),
    }), `m:col:${id}`),
    addColumn: () => patchMatrix(m => ({ ...m, columns: [...m.columns, { id: newId(), label: '', question: '' }] })),
    removeColumn: id => patchMatrix(m => ({
      ...m,
      columns: m.columns.filter(c => c.id !== id),
      rows: m.rows.map(r => {
        const { [id]: _c, ...cells } = r.cells
        const { [id]: _o, ...options } = r.options || {}
        const { [id]: _d, ...drafts } = r.drafts || {}
        return { ...r, cells, options, drafts }
      }),
    })),
    setRow: (id, label) => patchMatrix(mapRow(id, r => ({ ...r, label })), `m:row:${id}`),
    addRow: () => patchMatrix(m => ({
      ...m,
      rows: [...m.rows, { id: newId(), label: '', cells: {}, options: {}, drafts: {} }],
    })),
    removeRow: id => patchMatrix(m => ({ ...m, rows: m.rows.filter(r => r.id !== id) })),
    setCell: (rowId, columnId, value) => patchMatrix(mapRow(rowId, r => {
      const { [columnId]: _draft, ...drafts } = r.drafts || {}
      return { ...r, cells: { ...r.cells, [columnId]: value }, drafts }
    }), `m:cell:${rowId}:${columnId}`),
    pasteGrid: (startRowIdx, startColIdx, text, html) => {
      const parsed = parseMatrixClipboard(text, html, htmlTableToGrid)
      if (!parsed) return { handled: false }
      let result = null
      update(d => {
        result = applyMatrixPaste(d.matrix, startRowIdx, startColIdx, parsed)
        return result ? { ...d, matrix: result.matrix } : d
      })
      if (!result) return { handled: false }
      flash(`已粘贴 ${result.rows}×${result.cols} 格（⌘Z 可撤销）`)
      return { handled: true, range: result.range }
    },
    clearRange: range => {
      const m = docRef.current.matrix
      const norm = normalizeRange(range, m?.rows.length ?? 0, m?.columns.length ?? 0)
      if (!norm) return
      let cleared = 0
      patchMatrix(cur => {
        const nextRows = cur.rows.map((r, rIdx) => {
          if (rIdx < norm.r1 || rIdx > norm.r2) return r
          const cells = { ...r.cells }
          const drafts = { ...r.drafts }
          let rowChanged = false
          for (let cIdx = norm.c1; cIdx <= norm.c2; cIdx++) {
            const colId = cur.columns[cIdx]?.id
            if (!colId) continue
            if ((cells[colId] || '').trim() || drafts[colId]) {
              cells[colId] = ''
              delete drafts[colId]
              rowChanged = true
              cleared += 1
            }
          }
          return rowChanged ? { ...r, cells, drafts } : r
        })
        return cleared ? { ...cur, rows: nextRows } : cur
      })
      if (cleared) flash(`已清空 ${cleared} 格（⌘Z 可撤销）`)
    },
  }
}
