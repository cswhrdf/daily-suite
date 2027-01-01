import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DESCRIPTION_ROWS, useDescriptionMaxHeight } from '@/composables/useDescriptionField'

const display = vi.hoisted(() => ({ smAndDown: false, height: 900 }))

vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  const { ref } = await import('vue')
  return {
    ...actual,
    useDisplay: () => ({
      smAndDown: ref(display.smAndDown),
      height: ref(display.height),
    }),
  }
})

beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('composables/useDescriptionField')
  void allure.layer('unit')
  void allure.severity('normal')
  display.smAndDown = false
  display.height = 900
})

describe('useDescriptionMaxHeight', () => {
  it('桌面端按 35% 视口高计算上限并封顶 480px', () => {
    expect(DESCRIPTION_ROWS).toBe(3)
    expect(useDescriptionMaxHeight().value).toBe(315)

    display.height = 2000
    expect(useDescriptionMaxHeight().value).toBe(480)
  })

  it('移动端按 30% 视口高计算上限并封顶 320px', () => {
    display.smAndDown = true
    display.height = 700
    expect(useDescriptionMaxHeight().value).toBe(210)

    display.height = 1200
    expect(useDescriptionMaxHeight().value).toBe(320)
  })
})
