import { useCallback, useEffect, useRef, useState } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import type { FavoriteRecord } from '../../../shared/types.ts'
import { readableError } from '../logic/format.ts'
import type { Tab } from './useAppState.ts'

export interface FavoritesApi {
  favorites: FavoriteRecord[] | null
  favoritesError: string
  setFavorites: Dispatch<SetStateAction<FavoriteRecord[] | null>>
  loadFavorites: () => Promise<void>
}

// 收藏同时被「收藏」页和「历史记录」页（收藏标记/切换）使用，因此放在壳层共享。
export function useFavorites(tab: Tab, tabRef: MutableRefObject<Tab>): FavoritesApi {
  const [favorites, setFavorites] = useState<FavoriteRecord[] | null>(null)
  const [favoritesError, setFavoritesError] = useState('')
  const favoritesDirty = useRef(false)

  const loadFavorites = useCallback(async () => {
    try {
      setFavorites(await window.zhujie.listFavorites())
      setFavoritesError('')
    } catch (error) {
      setFavoritesError(readableError(error))
    }
  }, [])

  useEffect(() => {
    if (tab === 'favorites' && favorites === null) void loadFavorites()
  }, [tab, favorites, loadFavorites])

  useEffect(() => {
    if (tab === 'history' && favorites === null) void loadFavorites()
  }, [tab, favorites, loadFavorites])

  useEffect(
    () =>
      window.zhujie.on('favorites:changed', () => {
        if (
          (tabRef.current === 'favorites' || tabRef.current === 'history') &&
          !document.hidden
        ) {
          void loadFavorites()
        } else {
          favoritesDirty.current = true
        }
      }),
    [loadFavorites]
  )

  useEffect(() => {
    if (tab === 'favorites' && favoritesDirty.current) {
      favoritesDirty.current = false
      void loadFavorites()
    }
    if (tab === 'history' && favoritesDirty.current) {
      favoritesDirty.current = false
      void loadFavorites()
    }
  }, [tab, loadFavorites])

  return { favorites, favoritesError, setFavorites, loadFavorites }
}