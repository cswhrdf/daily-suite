export type ChipSelectValue = string | number

export interface ChipSelectItem<Value extends ChipSelectValue> {
  title: string
  value: Value
}
