export interface Point {
  x: number
  y: number
}

export const INVALID_COORDINATE = -99999

export function isUsablePoint(point?: Point | null): point is Point {
  return Boolean(
    point &&
      Number.isFinite(point.x) &&
      Number.isFinite(point.y) &&
      point.x > INVALID_COORDINATE + 1 &&
      point.y > INVALID_COORDINATE + 1
  )
}

export function chooseAnchorPoints(raw: {
  mousePosEnd?: Point
  endBottom?: Point
  startTop?: Point
  startBottom?: Point
}): { anchorSource: Point | null; contextSource: Point | null } {
  const anchorSource = isUsablePoint(raw.mousePosEnd)
    ? raw.mousePosEnd
    : isUsablePoint(raw.endBottom)
      ? raw.endBottom
      : isUsablePoint(raw.startTop)
        ? raw.startTop
        : null
  const contextSource = isUsablePoint(raw.startTop)
    ? raw.startTop
    : isUsablePoint(raw.startBottom)
      ? raw.startBottom
      : anchorSource
  return { anchorSource, contextSource }
}

export function isPointInside(
  point: Point,
  bounds: { x: number; y: number; width: number; height: number },
  padding = 0
): boolean {
  return (
    point.x >= bounds.x - padding &&
    point.x <= bounds.x + bounds.width + padding &&
    point.y >= bounds.y - padding &&
    point.y <= bounds.y + bounds.height + padding
  )
}

export function toDipPointWith(
  point: Point,
  platform: NodeJS.Platform,
  api?: {
    screenToDipPoint?: (point: Point) => Point
    scaleFactor?: number
  }
): Point {
  if (platform !== 'win32' && platform !== 'linux') return point
  if (typeof api?.screenToDipPoint === 'function') {
    try {
      return api.screenToDipPoint(point)
    } catch {
      /* fall through to manual conversion */
    }
  }
  const scale = api?.scaleFactor || 1
  return { x: point.x / scale, y: point.y / scale }
}

export function placeChip(
  x: number,
  y: number,
  area: { x: number; y: number; width: number; height: number },
  width: number,
  height: number,
  margin = 4
): { x: number; y: number; width: number; height: number } {
  return {
    x: Math.round(Math.min(Math.max(x, area.x + margin), area.x + area.width - width - margin)),
    y: Math.round(Math.min(Math.max(y, area.y + margin), area.y + area.height - height - margin)),
    width,
    height
  }
}
