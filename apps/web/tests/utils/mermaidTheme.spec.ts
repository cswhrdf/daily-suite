import { beforeEach, describe, expect, it } from 'vitest'

import { THEME_COLORS } from '@/theme/colors'
import {
  MERMAID_FONT_FAMILY,
  MERMAID_FONT_SIZE,
  resolveMermaidThemeVariables,
} from '@/utils/mermaidTheme'

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('utils/mermaidTheme')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('Mermaid 主题变量', () => {
  it('亮色主题按 token 映射节点、连线与文字颜色', () => {
    expect(resolveMermaidThemeVariables(THEME_COLORS.light)).toEqual({
      background: '#FFFFFF',
      primaryColor: '#DCEAFF',
      primaryTextColor: '#0C2D4D',
      primaryBorderColor: '#1867C0',
      secondaryColor: '#FFE7D6',
      secondaryTextColor: '#571E04',
      secondaryBorderColor: '#C2410C',
      tertiaryColor: '#F3F0ED',
      tertiaryTextColor: '#5D6470',
      tertiaryBorderColor: '#5D6470',
      lineColor: '#5D6470',
      arrowheadColor: '#5D6470',
      textColor: '#20242B',
      mainBkg: '#DCEAFF',
      nodeBorder: '#1867C0',
      nodeTextColor: '#0C2D4D',
      clusterBkg: 'rgb(249, 248, 246)',
      clusterBorder: '#D8D4D0',
      titleColor: '#20242B',
      edgeLabelBackground: '#FFFFFF',
      labelBoxBkgColor: '#FFFFFF',
      labelBoxBorderColor: '#5D6470',
      labelTextColor: '#20242B',
      actorBkg: '#DCEAFF',
      actorBorder: '#1867C0',
      actorTextColor: '#0C2D4D',
      actorLineColor: '#5D6470',
      signalColor: '#5D6470',
      signalTextColor: '#20242B',
      noteBkgColor: '#FFE7D6',
      noteBorderColor: '#C2410C',
      noteTextColor: '#571E04',
      activationBkgColor: 'rgb(128, 171, 220)',
      activationBorderColor: '#1867C0',
      sequenceNumberColor: '#20242B',
      fontFamily: MERMAID_FONT_FAMILY,
      fontSize: MERMAID_FONT_SIZE,
    })
  })

  it('暗色主题使用同一组 token 的暗色取值，连线取 on-surface-variant', () => {
    const variables = resolveMermaidThemeVariables(THEME_COLORS.dark)

    expect(variables.background).toBe('#1B1E23')
    expect(variables.primaryColor).toBe('#5B2A12')
    expect(variables.nodeTextColor).toBe('#FFE8DB')
    expect(variables.lineColor).toBe('#BBC2CC')
    expect(variables.arrowheadColor).toBe('#BBC2CC')
    expect(variables.actorLineColor).toBe('#BBC2CC')
    expect(variables.signalColor).toBe('#BBC2CC')
    expect(variables.textColor).toBe('#F4F5F7')
    expect(variables.clusterBkg).toBe('rgb(35, 38, 44)')
    expect(variables.clusterBorder).toBe('#4A515B')
    expect(variables.activationBkgColor).toBe('rgb(152, 99, 72)')
    expect(variables.noteBkgColor).toBe('#173C63')
    expect(variables.fontFamily).toBe(MERMAID_FONT_FAMILY)
    expect(variables.fontSize).toBe(MERMAID_FONT_SIZE)
  })

  it('缺少主题 token 时抛出明确错误', () => {
    expect(() => resolveMermaidThemeVariables({})).toThrow('缺少主题颜色 token：primary')
    expect(() =>
      resolveMermaidThemeVariables({ primary: '#000000', 'primary-container': '#111111' }),
    ).toThrow('缺少主题颜色 token：on-primary-container')
  })
})
