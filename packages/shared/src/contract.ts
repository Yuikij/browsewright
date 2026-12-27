import type { Identifier } from "./core.js"

/**
 * 用例 API 契约（Case Contract）。
 *
 * 设计要点（见 API 需求讨论总结）：
 * - 契约是用例的「一等公民」、被冻结的接口定义，不能每次调用临时生成；否则入参非确定，
 *   调用方无法对接。人确认后冻结成契约。
 * - 采用 JSON Schema 子集，为进阶 MCP 铺路：一个用例 = 一个 MCP tool，
 *   `paramsSchema` 直接当 `inputSchema`，零转换。
 */

export type ContractFieldType = "string" | "number" | "integer" | "boolean" | "array" | "object"

export interface ContractField {
  /** 参数名，作为 `params.get(name)` / 响应体的 key。 */
  name: string
  type: ContractFieldType
  description?: string
  /** 是否必填（入参缺失即拒绝；响应缺失即出参校验失败）。 */
  required?: boolean
  /** 缺省值：入参未提供时注入。 */
  default?: unknown
  /**
   * JSON Schema `format` 提示。文件类参数用 `"uri"`：调用方传图片/视频 URL，
   * 脚本用 `files.download(url)` 落盘再 `setInputFiles`（B 方案）。
   * 将来上 A 方案（用户上传素材）时，参数契约这层不用改，只是多一种 format。
   */
  format?: string
  /** type=array 时声明元素类型。 */
  items?: { type: ContractFieldType }
  /** 枚举取值（string / number）。 */
  enum?: Array<string | number>
}

export interface CaseContract {
  /** 入参契约：外部调用方传入、经网关校验后通过 `params.get()` 读取。 */
  params: ContractField[]
  /** 响应契约：脚本通过 `result.set()` 产出，按此校验后返回给调用方。 */
  response: ContractField[]
  /**
   * 运行所需登录态（AuthProfile id）。冗余声明，便于调用方「无脑调」。
   * 实际注入仍由用例自身的 `authProfileId` 驱动；此处主要用于文档与 MCP 描述。
   */
  requiresAuthProfileId?: Identifier
  /** 是否需要素材（A 方案预留）。当前 B 方案（脚本从 URL 下载）用不到。 */
  requiresAssets?: boolean
  /**
   * 同一用例允许的最大并发 API 调用数（默认 1）。超过即返回 busy。
   * 小红书等强风控站点建议保持 1；幂等的读类用例可调高。
   */
  maxConcurrency?: number
  /** 契约版本：人 review 冻结后递增，便于调用方感知不兼容变更。 */
  version?: number
  updatedAt?: string
}

/** JSON Schema 子集对象（用于文档渲染、测试表单、MCP inputSchema）。 */
export interface JsonSchemaObject {
  type: "object"
  properties: Record<string, JsonSchemaProperty>
  required: string[]
  additionalProperties: boolean
}

export interface JsonSchemaProperty {
  type: ContractFieldType
  description?: string
  default?: unknown
  format?: string
  items?: { type: ContractFieldType }
  enum?: Array<string | number>
}

const fieldToJsonSchemaProperty = (field: ContractField): JsonSchemaProperty => {
  const property: JsonSchemaProperty = { type: field.type }
  if (field.description) property.description = field.description
  if (field.default !== undefined) property.default = field.default
  if (field.format) property.format = field.format
  if (field.items) property.items = field.items
  if (field.enum) property.enum = field.enum
  return property
}

/** 把契约字段数组转换为 JSON Schema 对象（文档 / 测试表单 / MCP inputSchema 通用）。 */
export const fieldsToJsonSchema = (fields: ContractField[]): JsonSchemaObject => {
  const properties: Record<string, JsonSchemaProperty> = {}
  const required: string[] = []
  for (const field of fields) {
    properties[field.name] = fieldToJsonSchemaProperty(field)
    if (field.required) required.push(field.name)
  }
  return { type: "object", properties, required, additionalProperties: false }
}

export interface ValidationResult {
  ok: boolean
  /** 校验并按类型「轻度强转」后的值（应用了 default）。 */
  value: Record<string, unknown>
  errors: string[]
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** Coerce a single value according to the declared contract field type. */
const coerceValue = (field: ContractField, raw: unknown): { value?: unknown; error?: string } => {
  switch (field.type) {
    case "string": {
      if (typeof raw === "string") return { value: raw }
      if (typeof raw === "number" || typeof raw === "boolean") return { value: String(raw) }
      return { error: `Parameter "${field.name}" must be a string` }
    }
    case "number":
    case "integer": {
      let num: number
      if (typeof raw === "number") num = raw
      else if (typeof raw === "string" && raw.trim() !== "" && Number.isFinite(Number(raw))) num = Number(raw)
      else return { error: `Parameter "${field.name}" must be a ${field.type}` }
      if (field.type === "integer" && !Number.isInteger(num)) return { error: `Parameter "${field.name}" must be an integer` }
      return { value: num }
    }
    case "boolean": {
      if (typeof raw === "boolean") return { value: raw }
      if (raw === "true") return { value: true }
      if (raw === "false") return { value: false }
      return { error: `Parameter "${field.name}" must be a boolean` }
    }
    case "array": {
      if (!Array.isArray(raw)) return { error: `Parameter "${field.name}" must be an array` }
      if (field.items) {
        const coercedItems: unknown[] = []
        for (const item of raw) {
          const itemField: ContractField = { name: `${field.name}[]`, type: field.items.type }
          const result = coerceValue(itemField, item)
          if (result.error) return { error: result.error }
          coercedItems.push(result.value)
        }
        return { value: coercedItems }
      }
      return { value: raw }
    }
    case "object": {
      if (!isPlainObject(raw)) return { error: `Parameter "${field.name}" must be an object` }
      return { value: raw }
    }
    default:
      return { error: `Parameter "${field.name}" has unknown type: ${String(field.type)}` }
  }
}

/**
 * Validate a record against declared contract fields (shared by request & response gateways).
 */
export const validateAgainstFields = (
  fields: ContractField[],
  input: Record<string, unknown> | undefined,
): ValidationResult => {
  const source = input ?? {}
  const value: Record<string, unknown> = {}
  const errors: string[] = []

  for (const field of fields) {
    const provided = Object.prototype.hasOwnProperty.call(source, field.name) ? source[field.name] : undefined
    const isMissing =
      provided === undefined || provided === null || (provided === "" && field.type !== "string")
    if (isMissing) {
      if (field.default !== undefined) {
        value[field.name] = field.default
        continue
      }
      if (field.required) {
        errors.push(`Missing required parameter "${field.name}"`)
      }
      continue
    }
    const coerced = coerceValue(field, provided)
    if (coerced.error) {
      errors.push(coerced.error)
      continue
    }
    if (field.enum && !field.enum.includes(coerced.value as string | number)) {
      errors.push(`Parameter "${field.name}" must be one of [${field.enum.join(", ")}]`)
      continue
    }
    value[field.name] = coerced.value
  }

  return { ok: errors.length === 0, value, errors }
}
