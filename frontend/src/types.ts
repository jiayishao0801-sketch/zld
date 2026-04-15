export type ValidationStatus = 'matched' | 'unmatched' | 'empty_or_garbled'

/** MinerU block types (non-exhaustive; extra values from newer models are allowed). */
export type BlockType =
  | 'text'
  | 'para'
  | 'title'
  | 'table'
  | 'figure'
  | 'figure_caption'
  | 'table_caption'
  | 'equation'
  | 'interline_equation'
  | 'list'
  | (string & {})  // allow unknown future values

export type PreviewMeta = {
  /**
   * 'pdf' – rendered via pdfjs (canvas per page)
   * 'png' – rendered as <img> (pageWidthPt/pageHeightPt hold pixel dimensions)
   * 'svg' – reserved
   */
  type: 'pdf' | 'png' | 'svg'
  url: string
  pageWidthPt: number
  pageHeightPt: number
}

export type FieldResult = {
  id: string
  page: number
  block_type?: BlockType
  text: string
  /** MinerU 原始表格 HTML（含 colspan/rowspan），仅 block_type==='table' 时存在 */
  table_html?: string | null
  font_name?: string | null
  font_size_pt?: number | null
  font_height_mm?: number | null
  x0_pt: number
  top_pt: number
  x1_pt: number
  bottom_pt: number
  normalized_text: string
  validation_status: ValidationStatus
  validation_reason: string
  matched_excerpt: string | null
}

export type BarcodeResult = {
  format: string
  format_label: string
  text: string
  x0: number
  y0: number
  x1: number
  y1: number
  valid: boolean
  /** 后端裁剪出的条码图片相对 URL，用于条形码面板预览 */
  crop_url?: string
}

export type ProcessResponse = {
  preview: PreviewMeta
  fields: FieldResult[]
  word_text?: string
  /** pandoc 转换的 HTML 片段，保留 colspan/rowspan，用于 Word 解析结果 tab 展示 */
  word_html?: string | null
  barcodes?: BarcodeResult[]
}
