export interface ScheduledTaskDescription {
  label: string
  description: string
  category: 'game' | 'maintenance'
}
const descriptions: Record<string, ScheduledTaskDescription> = {
  'farm/farm_push_check': { label: '土地变化检查', description: '收到土地变化通知后，检查收获和种植状态。', category: 'game' },
  'farm/farm_plant_continue': { label: '继续种植', description: '按种植间隔处理剩余地块。', category: 'game' },
  'farm/farm_check_loop': { label: '农场巡查', description: '按当前配置检查自己的农场。', category: 'game' },
  'farm/fertilizer_buy_check': { label: '化肥余量检查', description: '按购买设置检查化肥是否需要补充。', category: 'game' },
  'friend/friend_check_loop': { label: '好友农场巡查', description: '按当前配置检查好友农场。', category: 'game' },
  'friend/friend_check_bootstrap_applications': { label: '好友申请检查', description: '登录后检查好友申请。', category: 'game' },
  'friend-pet-sync/friend_pet_sync_round': { label: '好友宠物状态同步', description: '更新好友宠物信息，供巡查策略判断。', category: 'game' },
  'friend-pet-cache/friend_pet_cache_flush': { label: '保存好友宠物信息', description: '保存已读取的好友宠物状态。', category: 'maintenance' },
  'task/task_claim_debounce': { label: '任务奖励检查', description: '收到任务变化后检查可领取的奖励。', category: 'game' },
  'task/task_init_bootstrap': { label: '登录任务检查', description: '登录后读取游戏任务状态。', category: 'game' },
  'worker/farm_reward_notify': { label: '农场图鉴奖励检查', description: '收到奖励通知后检查图鉴奖励。', category: 'game' },
  'worker/daily_routine_interval': { label: '每日福利检查', description: '检查邮箱、分享、商城及会员礼包等日常项目。', category: 'game' },
  'worker/pet_auto_feed': { label: '宠物自动喂食', description: '按宠物配置检查并补充守护时间。', category: 'game' },
  'worker/mystery_shop_interval': { label: '神秘商人检查', description: '按自动购买设置检查神秘商人的商品。', category: 'game' },
  'worker/fertilizer_immediate_after_save': { label: '保存后检查化肥', description: '应用新配置后检查化肥余量。', category: 'game' },
  'worker/automation_resume': { label: '恢复自动任务', description: '到达设置的恢复时间后继续自动任务。', category: 'game' },
  'worker/status_sync': { label: '面板数据更新', description: '更新当前账号在面板上的状态和统计。', category: 'maintenance' },
  'worker/unified_next_tick': { label: '巡查时间安排', description: '根据到期时间安排农场、好友和牧场巡查。', category: 'maintenance' },
}
export function describeScheduledTask(namespace: string, name: string): ScheduledTaskDescription {
  return descriptions[`${namespace}/${name}`] || { label: '其他后台任务', description: '由面板自动安排，无需手动执行。', category: 'maintenance' }
}
export function scheduledTaskTime(value: unknown): string {
  const at = Number(value)
  if (!Number.isFinite(at) || at <= 0 || !Number.isFinite(new Date(at).getTime()))
    return '等待安排'
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(at))
}

export function taskMatchesSpace(namespace: string, name: string, space: 'farm' | 'ranch'): boolean {
  if (namespace.startsWith('ranch') || name.startsWith('ranch_'))
    return space === 'ranch'
  if (['farm', 'friend', 'friend-pet-sync', 'friend-pet-cache', 'task'].includes(namespace))
    return space === 'farm'
  if (namespace === 'worker' && ['farm_reward_notify', 'daily_routine_interval', 'pet_auto_feed', 'mystery_shop_interval', 'fertilizer_immediate_after_save'].includes(name))
    return space === 'farm'
  return true
}
