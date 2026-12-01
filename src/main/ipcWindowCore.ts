import type { IpcHandle } from './ipcTypes.ts'

export interface WindowIpcRuntime {
  pickFolder: () => Promise<string>
  minimize: (sender: Electron.WebContents) => void
  hide: (sender: Electron.WebContents) => void
  quit: () => void
}

export function registerWindowIpcCore(handle: IpcHandle, runtime: WindowIpcRuntime): void {
  handle('project:pick-folder', () => runtime.pickFolder())
  handle('window:minimize', (event) => {
    runtime.minimize(event.sender)
    return true
  })
  handle('window:hide', (event) => {
    runtime.hide(event.sender)
    return true
  })
  handle('window:quit', () => {
    runtime.quit()
    return true
  })
}
