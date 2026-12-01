import { BrowserWindow, dialog } from 'electron'
import type { IpcHandle } from './ipcTypes.ts'
import { registerWindowIpcCore } from './ipcWindowCore.ts'

export function registerWindowIpc(handle: IpcHandle, quit: () => void): void {
  registerWindowIpcCore(handle, {
    pickFolder: async () => {
      const result = await dialog.showOpenDialog({ properties: ['openDirectory'] })
      return result.canceled ? '' : (result.filePaths[0] ?? '')
    },
    minimize: (sender) => BrowserWindow.fromWebContents(sender)?.minimize(),
    hide: (sender) => BrowserWindow.fromWebContents(sender)?.hide(),
    quit
  })
}
