import { defineComponent } from 'vue'

export const StylePreviewPanelStub = defineComponent({
  name: 'StylePreviewPanel',
  props: { css: { type: String, default: '' } },
  template: '<div data-test="style-preview-stub" />',
})
