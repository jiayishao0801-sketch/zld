import type { FieldResult } from '../types'

export type ContainerSize = {
  width: number
  height: number
}

export type PageMetric = {
  width: number
  height: number
}

export type OverlayRect = {
  left: number
  top: number
  width: number
  height: number
  strokeWidth: number
}

export type ScrollTargetInput = {
  containerWidth: number
  containerHeight: number
  scrollWidth: number
  scrollHeight: number
  pageOffsetLeft: number
  pageOffsetTop: number
  rect: OverlayRect
}

export type ScrollTarget = {
  left: number
  top: number
}

export function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min
  }
  return Math.min(Math.max(value, min), max)
}

export function getOverlayRect(field: FieldResult, xScale: number, yScale: number): OverlayRect {
  const rawWidth = Math.max((field.x1_pt - field.x0_pt) * xScale, 0)
  const rawHeight = Math.max((field.bottom_pt - field.top_pt) * yScale, 0)
  const scaleFloor = Math.min(xScale, yScale)
  const minSize = scaleFloor < 0.45 ? 4 : scaleFloor < 0.8 ? 6 : 8
  const width = Math.max(rawWidth, minSize)
  const height = Math.max(rawHeight, minSize)
  const strokeWidth = scaleFloor < 0.5 ? 1 : scaleFloor < 1 ? 1.5 : 2

  return {
    left: field.x0_pt * xScale - (width - rawWidth) / 2,
    top: field.top_pt * yScale - (height - rawHeight) / 2,
    width,
    height,
    strokeWidth,
  }
}

export function getTargetZoom(
  field: FieldResult,
  containerSize: ContainerSize,
  fitScale: number,
): number {
  const { width: containerWidth, height: containerHeight } = containerSize
  if (containerWidth <= 0 || containerHeight <= 0 || fitScale <= 0) {
    return 1
  }

  const fieldWidth = Math.max(Math.abs(field.x1_pt - field.x0_pt), 24)
  const fieldHeight = Math.max(Math.abs(field.bottom_pt - field.top_pt), 24)
  const zoomWidth = (containerWidth * 0.45) / (fieldWidth * fitScale)
  const zoomHeight = (containerHeight * 0.45) / (fieldHeight * fitScale)

  return clamp(Math.min(zoomWidth, zoomHeight), 1, 2.8)
}

export function getScrollTarget(input: ScrollTargetInput): ScrollTarget {
  const {
    containerWidth,
    containerHeight,
    scrollWidth,
    scrollHeight,
    pageOffsetLeft,
    pageOffsetTop,
    rect,
  } = input

  const centerLeft = pageOffsetLeft + rect.left + rect.width / 2
  const centerTop = pageOffsetTop + rect.top + rect.height / 2

  return {
    left: clamp(centerLeft - containerWidth / 2, 0, scrollWidth - containerWidth),
    top: clamp(centerTop - containerHeight / 2, 0, scrollHeight - containerHeight),
  }
}
