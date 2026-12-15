/** Only total a complete sequence of configured upgrades; never quote a partial path. */
export function landUpgradeRows(rows: any[], land: number, from: number, to: number): any[] | null {
  if (![land, from, to].every(Number.isSafeInteger) || land < 1 || from < 1 || to <= from || to - from > 100)
    return null
  const result: any[] = []
  for (let level = from + 1; level <= to; level++) {
    const row = rows.find(value => value.land_id === land && value.level === level)
    if (!row)
      return null
    result.push(row)
  }
  return result
}

export function buildingUpgradeRows(rows: any[], currentId: number, targetLevel: number): any[] | null {
  let current = rows.find(row => row.id === currentId)
  if (!current || !Number.isSafeInteger(targetLevel) || targetLevel <= current.level || targetLevel - current.level > 100)
    return null
  const result: any[] = []
  const visited = new Set<number>([current.id])
  while (current.level < targetLevel) {
    const next = rows.find(row => row.id === current.nextId)
    if (!next || visited.has(next.id) || next.level !== current.level + 1)
      return null
    visited.add(next.id)
    result.push(next)
    current = next
  }
  return result
}
