import type {
  AnswerDepth,
  AppEntry,
  AppState,
  DomainMode,
  FavoriteRecord,
  FavoriteToggleResult,
  HistoryCompressProgress,
  HistoryCompressResult,
  HistoryRecord,
  HistorySummary,
  PanelDone,
  PanelError,
  PanelContext,
  PanelInit,
  PanelModelOption,
  ProjectIndexInfo,
  ProviderPatch,
  SettingsPatch,
  TestProviderResult,
  UpdateProgress,
  UpdateStatus,
  UsageSummary
} from '../shared/types.ts'

export interface PanelReset {
  mode: 'annotate' | 'ask'
  followUp?: boolean
  replaceLast?: boolean
  question?: string
  files?: string[]
  providerId: string
  providerName: string
  model: string
  depth: AnswerDepth
  domain: DomainMode
  fullProjectDiagnosis: boolean
  lightCheck: boolean
  localOnly: boolean
}

export interface ZhujieApi {
  getState(): Promise<AppState>
  listApps(force?: boolean): Promise<AppEntry[]>
  updateSettings(patch: SettingsPatch): Promise<AppState>
  saveProvider(patch: ProviderPatch): Promise<AppState>
  removeProvider(id: string): Promise<AppState>
  testProvider(id: string): Promise<TestProviderResult>
  getUsage(): Promise<UsageSummary>
  clearUsage(): Promise<UsageSummary>
  listHistory(): Promise<HistoryRecord[]>
  listHistorySummaries(): Promise<HistorySummary[]>
  compressHistory(): Promise<HistoryCompressResult>
  deleteHistory(id: string): Promise<HistoryRecord[]>
  clearHistory(): Promise<HistoryRecord[]>
  listFavorites(): Promise<FavoriteRecord[]>
  deleteFavorite(id: string): Promise<FavoriteRecord[]>
  clearFavorites(): Promise<FavoriteRecord[]>
  toggleHistoryFavorite(id: string): Promise<FavoriteToggleResult>
  checkUpdates(): Promise<UpdateStatus>
  downloadUpdate(): Promise<UpdateStatus>
  installUpdate(): Promise<{ ok: boolean; error?: string }>
  openReleasePage(): Promise<boolean>
  restartHook(): Promise<AppState>
  writeClipboard(text: string): Promise<boolean>
  chipClick(action: 'annotate' | 'ask'): Promise<boolean>
  getLocale(): Promise<'zh-CN' | 'en-US'>
  onAppear(callback: () => void): () => void
  panelReady(): Promise<boolean>
  panelClose(): Promise<boolean>
  panelRegenerate(): Promise<boolean>
  panelSetDepth(depth: AnswerDepth): Promise<boolean>
  panelSetDomain(domain: DomainMode): Promise<boolean>
  panelSetFullDiagnosis(enabled: boolean): Promise<boolean>
  panelSetLightCheck(enabled: boolean): Promise<boolean>
  panelAsk(payload: { question: string; files?: string[]; replaceLast?: boolean }): Promise<boolean>
  panelFavorite(): Promise<FavoriteToggleResult>
  panelSetPinned(pinned: boolean): Promise<boolean>
  panelSwitchModel(payload: { providerId: string; model: string }): Promise<boolean>
  panelOpenSettings(): Promise<boolean>
  projectPickFolder(): Promise<string>
  projectPreview(payload?: { currentPath?: string; referencePath?: string }): Promise<ProjectIndexInfo>
  minimizeWindow(): Promise<boolean>
  hideWindow(): Promise<boolean>
  quitApp(): Promise<boolean>
  on(channel: 'state:changed', callback: (payload: AppState) => void): () => void
  on(channel: 'usage:changed', callback: () => void): () => void
  on(channel: 'panel:init', callback: (payload: PanelInit) => void): () => void
  on(channel: 'panel:reset', callback: (payload: PanelReset) => void): () => void
  on(channel: 'panel:context', callback: (payload: PanelContext) => void): () => void
  on(channel: 'panel:depth', callback: (payload: { depth: AnswerDepth }) => void): () => void
  on(channel: 'panel:domain', callback: (payload: { domain: DomainMode }) => void): () => void
  on(
    channel: 'panel:diagnosis-option',
    callback: (payload: { enabled: boolean }) => void
  ): () => void
  on(
    channel: 'panel:light-check-option',
    callback: (payload: { enabled: boolean }) => void
  ): () => void
  on(channel: 'panel:diagnosis', callback: (payload: { message: string }) => void): () => void
  on(channel: 'panel:replace', callback: (payload: { text: string }) => void): () => void
  on(channel: 'panel:delta', callback: (payload: { chunk: string }) => void): () => void
  on(channel: 'panel:done', callback: (payload: PanelDone) => void): () => void
  on(channel: 'panel:error', callback: (payload: PanelError) => void): () => void
  on(channel: 'history:changed', callback: () => void): () => void
  on(channel: 'favorites:changed', callback: () => void): () => void
  on(channel: 'settings:navigate', callback: (tab: string) => void): () => void
  on(channel: 'update:progress', callback: (payload: UpdateProgress) => void): () => void
  on(
    channel: 'history:compress-progress',
    callback: (payload: HistoryCompressProgress) => void
  ): () => void
}

declare global {
  interface Window {
    zhujie: ZhujieApi
  }
}

export type { PanelModelOption }
