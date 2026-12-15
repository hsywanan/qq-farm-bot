import type { ActivityGameplayModule, ResolvedActivityGameplay } from './types'
import type { ActivityDirectoryItemDto, ActivityGameplayKey } from '@/stores/activity-center'
import { stellarGameplay } from './stellar'

const gameplayModules: Record<ActivityGameplayKey, ActivityGameplayModule> = {
  'pet-travel': {key:'pet-travel',defaultTab:'pet-travel',tabs:['pet-travel']},
  maple: { key: 'maple', defaultTab: 'maple', tabs: ['maple'] },
  stellar: stellarGameplay,
}

function inferGameplayKey(activity: ActivityDirectoryItemDto): ActivityGameplayKey | null {
  if (activity.gameplayKey)
    return activity.gameplayKey
  if (activity.detailTarget === 'maple')
    return 'maple'
  if (activity.detailTarget)
    return 'stellar'

  const activityIds = new Set(activity.activityIds.map(id => id.trim()))
  if (['2026072700', '2026072701'].some(id => activityIds.has(id)))
    return 'stellar'
  if (/千星|星砂|星宿|节令/.test(activity.name))
    return 'stellar'
  return null
}

export function resolveActivityGameplay(activity: ActivityDirectoryItemDto): ResolvedActivityGameplay | null {
  const gameplayKey = inferGameplayKey(activity)
  if (!gameplayKey)
    return null
  const module = gameplayModules[gameplayKey]
  if (!module)
    return null
  const entryTab = activity.detailTarget && module.tabs.includes(activity.detailTarget)
    ? activity.detailTarget
    : activity.gameplayTargets.find(tab => module.tabs.includes(tab)) || module.defaultTab
  return { module, entryTab, activity }
}

export function activityHasGameplay(activity: ActivityDirectoryItemDto) {
  return resolveActivityGameplay(activity) !== null
}
