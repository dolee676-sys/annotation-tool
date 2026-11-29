import { contextBridge, ipcRenderer } from 'electron'

const EVENT_CHANNELS = [
  'panel:init',
  'panel:reset',
  'panel:context',
  'panel:depth',
  'panel:domain',
  'panel:diagnosis-option',
  'panel:light-check-option',
  'panel:diagnosis',
  'panel:replace',
  'panel:delta',
  'panel:done',
  'panel:error'
] as const

type EventChannel = (typeof EVENT_CHANNELS)[number]

const api = {
  writeClipboard: (text: string) => ipcRenderer.invoke('clipboard:write', text),
  panelReady: () => ipcRenderer.invoke('panel:ready'),
  panelClose: () => ipcRenderer.invoke('panel:close'),
  panelRegenerate: () => ipcRenderer.invoke('panel:regenerate'),
  panelSetDepth: (depth: 'brief' | 'standard' | 'deep') =>
    ipcRenderer.invoke('panel:set-depth', depth),
  panelSetDomain: (domain: 'general' | 'programming') =>
    ipcRenderer.invoke('panel:set-domain', domain),
  panelSetFullDiagnosis: (enabled: boolean) =>
    ipcRenderer.invoke('panel:set-full-diagnosis', enabled),
  panelSetLightCheck: (enabled: boolean) =>
    ipcRenderer.invoke('panel:set-light-check', enabled),
  panelAsk: (payload: { question: string; files?: string[]; replaceLast?: boolean }) =>
    ipcRenderer.invoke('panel:ask', payload),
  panelFavorite: () => ipcRenderer.invoke('panel:favorite'),
  panelSetPinned: (pinned: boolean) => ipcRenderer.invoke('panel:pin', pinned),
  panelSwitchModel: (payload: { providerId: string; model: string }) =>
    ipcRenderer.invoke('panel:switch-model', payload),
  panelOpenSettings: () => ipcRenderer.invoke('panel:open-settings'),
  on: (channel: EventChannel, callback: (payload: unknown) => void) => {
    if (!EVENT_CHANNELS.includes(channel)) return () => undefined
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown): void => callback(payload)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  }
}

contextBridge.exposeInMainWorld('zhujie', api)
