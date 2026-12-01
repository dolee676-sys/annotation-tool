import type { IpcMainInvokeEvent } from 'electron'

export type IpcHandle = (
  channel: string,
  listener: (event: IpcMainInvokeEvent, ...args: any[]) => unknown
) => void
