// The Stats words the pane keeps as its own (hooks/stats-terms.ts) still equal the core copy's: a drift guard while the
// core copy ships with the pane, so a word teamrig adds or renames fails here before the pane draws it wrong.
import { describe, expect, test } from 'claude-code/testing'
import { AREA_MEASURE_LABELS as CORE_AREA_MEASURE_LABELS, AREA_MEASURES as CORE_AREA_MEASURES, AREA_THRESHOLDS } from '../hooks/core/register/area-stats'
import { STATS_ACTIVE_STATUSES as CORE_ACTIVE_STATUSES, STATS_RANGES as CORE_STATS_RANGES, WORK_SOURCES as CORE_WORK_SOURCES } from '../hooks/core/register/stats'
import { HEALTH_LEVELS as CORE_HEALTH_LEVELS } from '../hooks/core/register/stats-health'
import { WAIT_KINDS as CORE_WAIT_KINDS } from '../hooks/core/register/waits'
import { AREA_MEASURE_LABELS, AREA_MEASURES, HEALTH_LEVELS, LONG_WAIT_DAYS, STATS_ACTIVE_STATUSES, STATS_RANGES, WAIT_KINDS, WORK_SOURCES } from '../hooks/stats-terms'

describe('the pane\'s Stats words', () => {
  test('each list equals the core copy\'s, in its order', () => {
    expect([...STATS_RANGES]).toEqual([...CORE_STATS_RANGES])
    expect([...STATS_ACTIVE_STATUSES]).toEqual([...CORE_ACTIVE_STATUSES])
    expect([...WORK_SOURCES]).toEqual([...CORE_WORK_SOURCES])
    expect([...WAIT_KINDS]).toEqual([...CORE_WAIT_KINDS])
    expect([...HEALTH_LEVELS]).toEqual([...CORE_HEALTH_LEVELS])
    expect([...AREA_MEASURES]).toEqual([...CORE_AREA_MEASURES])
  })

  test('each Bottlenecks label equals the core copy\'s', () => {
    expect({ ...AREA_MEASURE_LABELS }).toEqual({ ...CORE_AREA_MEASURE_LABELS })
  })

  test('a long wait starts after the days the core areas fold counts', () => {
    expect(LONG_WAIT_DAYS).toBe(AREA_THRESHOLDS.waitDays)
  })
})
