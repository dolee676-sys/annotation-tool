import type { Dispatch, SetStateAction } from 'react'
import type { FavoriteRecord } from '../../../shared/types.ts'
import { t } from '../i18n.ts'
import { readableError } from '../logic/format.ts'
import { FavoriteCard } from '../components/FavoriteCard.tsx'

interface FavoritesTabProps {
  active: boolean
  favorites: FavoriteRecord[] | null
  favoritesError: string
  loadFavorites: () => Promise<void>
  setFavorites: Dispatch<SetStateAction<FavoriteRecord[] | null>>
  flash: (message: string) => void
}

export function FavoritesTab({
  active,
  favorites,
  favoritesError,
  loadFavorites,
  setFavorites,
  flash
}: FavoritesTabProps): JSX.Element | null {
  const removeFavorite = async (id: string): Promise<void> => {
    try {
      setFavorites(await window.zhujie.deleteFavorite(id))
      flash(t('收藏已删除'))
    } catch (error) {
      flash(readableError(error))
    }
  }

  const clearFavorites = async (): Promise<void> => {
    if (!window.confirm(t('清空全部收藏？此操作不可恢复。'))) return
    try {
      setFavorites(await window.zhujie.clearFavorites())
      flash(t('收藏已清空'))
    } catch (error) {
      flash(readableError(error))
    }
  }

  if (!active) return null
  return (
    <section className="section">
      <header className="section-head">
        <div>
          <h1>{t('收藏')}</h1>
          <p>{t('在注解面板点右上角星星，收藏当前的问答；只保存在本机。')}</p>
        </div>
        <button
          className="ghost danger"
          disabled={!favorites?.length}
          onClick={() => void clearFavorites()}
        >
          {t('清空收藏')}
        </button>
      </header>

      {favoritesError ? (
        <div className="panel-card empty tall">
          <p className="test-error">{t('收藏加载失败：{error}', { error: favoritesError })}</p>
          <button className="ghost" onClick={() => void loadFavorites()}>
            {t('重试')}
          </button>
        </div>
      ) : !favorites ? (
        <div className="panel-card empty tall">{t('正在加载收藏…')}</div>
      ) : favorites.length === 0 ? (
        <div className="panel-card empty tall">
          {t('还没有收藏。打开一条注解或提问，点右上角的星星即可收藏当前问答。')}
        </div>
      ) : (
        <div className="favorite-list">
          {favorites.map((favorite) => (
            <FavoriteCard
              key={favorite.id}
              favorite={favorite}
              onDelete={() => void removeFavorite(favorite.id)}
            />
          ))}
        </div>
      )}
    </section>
  )
}