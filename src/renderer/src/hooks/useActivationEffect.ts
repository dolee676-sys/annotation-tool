import { useEffect, type DependencyList, type EffectCallback } from 'react'

export function useActivationEffect(
  active: boolean,
  effect: EffectCallback,
  dependencies: DependencyList
): void {
  useEffect(() => {
    if (!active) return
    return effect()
  }, [active, ...dependencies])
}
