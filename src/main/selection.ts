import { screen } from 'electron'
import { toDipPointWith, type Point } from './selectionGeometry.ts'

export { SelectionService } from './selectionCore.ts'
export type {
  HookStatus,
  MousePoint,
  RawSelection,
  SelectionHookFactory,
  SelectionHookInstance,
  SelectionHandlers
} from './selectionCore.ts'
export { isUsablePoint } from './selectionGeometry.ts'
export type { Point } from './selectionGeometry.ts'

export function toDipPoint(point: Point): Point {
  const anyScreen = screen as unknown as {
    screenToDipPoint?: (p: Point) => Point
    getPrimaryDisplay: () => { scaleFactor?: number }
  }
  return toDipPointWith(point, process.platform, {
    screenToDipPoint: anyScreen.screenToDipPoint,
    scaleFactor: anyScreen.getPrimaryDisplay().scaleFactor
  })
}
