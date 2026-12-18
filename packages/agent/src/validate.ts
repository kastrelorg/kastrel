/** The subset of JSON Schema the tool definitions use. */
export interface JsonSchema {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean'
  description?: string
  properties?: Record<string, JsonSchema>
  required?: readonly string[]
  additionalProperties?: boolean
  items?: JsonSchema
  enum?: readonly (string | number)[]
  minimum?: number
  maximum?: number
  minLength?: number
  maxLength?: number
  minItems?: number
  maxItems?: number
}

/**
 * Tool inputs are model output, and with eager input streaming the API no longer checks them,
 * so every call is validated here before anything runs. Returns a list of problems; empty means valid.
 */
export function validate(schema: JsonSchema, value: unknown, path = '$'): string[] {
  const errs: string[] = []
  if (schema.enum && !schema.enum.includes(value as string | number)) {
    errs.push(`${path}: must be one of ${schema.enum.join(', ')}`)
    return errs
  }
  switch (schema.type) {
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return [`${path}: expected object`]
      const obj = value as Record<string, unknown>
      for (const key of schema.required ?? []) if (!(key in obj)) errs.push(`${path}.${key}: required`)
      for (const [key, v] of Object.entries(obj)) {
        const sub = schema.properties?.[key]
        if (sub) errs.push(...validate(sub, v, `${path}.${key}`))
        else if (schema.additionalProperties === false) errs.push(`${path}.${key}: not allowed`)
      }
      break
    }
    case 'array': {
      if (!Array.isArray(value)) return [`${path}: expected array`]
      if (schema.minItems !== undefined && value.length < schema.minItems) errs.push(`${path}: at least ${schema.minItems} items`)
      if (schema.maxItems !== undefined && value.length > schema.maxItems) errs.push(`${path}: at most ${schema.maxItems} items`)
      if (schema.items) value.forEach((v, i) => errs.push(...validate(schema.items!, v, `${path}[${i}]`)))
      break
    }
    case 'string': {
      if (typeof value !== 'string') return [`${path}: expected string`]
      if (schema.minLength !== undefined && value.length < schema.minLength) errs.push(`${path}: too short`)
      if (schema.maxLength !== undefined && value.length > schema.maxLength) errs.push(`${path}: longer than ${schema.maxLength}`)
      break
    }
    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return [`${path}: expected number`]
      if (schema.type === 'integer' && !Number.isInteger(value)) errs.push(`${path}: expected integer`)
      if (schema.minimum !== undefined && value < schema.minimum) errs.push(`${path}: below ${schema.minimum}`)
      if (schema.maximum !== undefined && value > schema.maximum) errs.push(`${path}: above ${schema.maximum}`)
      break
    }
    case 'boolean':
      if (typeof value !== 'boolean') errs.push(`${path}: expected boolean`)
      break
  }
  return errs
}
