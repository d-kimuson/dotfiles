/**
 * Minimal zero-dependency YAML parser tailored for x-mode Playbook files.
 * Supports: mappings, sequences, nested structures, quoted strings,
 * inline arrays ([a, b]), booleans, numbers, null, comments, and
 * block scalars (|, |-, >, >-).
 */

export type YamlValue =
  | string
  | number
  | boolean
  | null
  | YamlValue[]
  | { [key: string]: YamlValue }

interface Line {
  num: number
  indent: number
  text: string
  raw: string
}

function stripComment(text: string): string {
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle
    } else if (ch === '"' && !inSingle && text[i - 1] !== '\\') {
      inDouble = !inDouble
    } else if (ch === '#' && !inSingle && !inDouble) {
      const prev = i > 0 ? text[i - 1] : undefined
      if (i === 0 || (prev !== undefined && /\s/.test(prev))) {
        return text.slice(0, i).trimEnd()
      }
    }
  }
  return text.trimEnd()
}

function parseScalar(raw: string): YamlValue {
  const val = raw.trim()
  if (val === '' || val === 'null' || val === '~') return null
  if (val === 'true') return true
  if (val === 'false') return false

  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    if (val.startsWith('"')) {
      try {
        return JSON.parse(val)
      } catch {
        return val.slice(1, -1)
      }
    }
    return val.slice(1, -1).replace(/''/g, "'")
  }

  if (val.startsWith('[') && val.endsWith(']')) {
    const inner = val.slice(1, -1).trim()
    if (!inner) return []
    return splitInline(inner).map((item) => parseScalar(item))
  }

  if (/^-?\d+(\.\d+)?$/.test(val)) {
    return Number(val)
  }

  return val
}

function splitInline(str: string): string[] {
  const parts: string[] = []
  let current = ''
  let inSingle = false
  let inDouble = false
  let depth = 0
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]
    if (ch === "'" && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle && str[i - 1] !== '\\') inDouble = !inDouble
    else if (!inSingle && !inDouble) {
      if (ch === '[' || ch === '{') depth++
      else if (ch === ']' || ch === '}') depth--
      else if (ch === ',' && depth === 0) {
        parts.push(current.trim())
        current = ''
        continue
      }
    }
    current += ch
  }
  if (current.trim().length > 0) {
    parts.push(current.trim())
  }
  return parts
}

function findKeyValueSplit(text: string): number {
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === "'" && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle && text[i - 1] !== '\\') inDouble = !inDouble
    else if (ch === ':' && !inSingle && !inDouble) {
      const next = text[i + 1]
      if (next === undefined || next === ' ' || next === '\t') {
        return i
      }
    }
  }
  return -1
}

export function parseYaml(source: string): YamlValue {
  const rawLines = source.replace(/\r\n/g, '\n').split('\n')
  const lines: Line[] = rawLines.map((raw, idx) => {
    const match = raw.match(/^( *)/)
    const indent = match?.[1]?.length ?? 0
    return {
      num: idx + 1,
      indent,
      text: raw.slice(indent),
      raw,
    }
  })

  let pos = 0

  function skipEmptyAndComments(): void {
    while (pos < lines.length) {
      const cur = lines[pos]
      if (!cur) break
      const trimmed = cur.text.trim()
      if (trimmed === '' || trimmed.startsWith('#')) {
        pos++
      } else {
        break
      }
    }
  }

  function parseBlockScalar(parentIndent: number, indicator: string): string {
    const folded = indicator.startsWith('>')
    const stripTrailing = indicator.endsWith('-')
    const collected: { indent: number; raw: string }[] = []
    let blockIndent: number | null = null

    while (pos < lines.length) {
      const line = lines[pos]
      if (!line) break
      if (line.raw.trim() === '') {
        collected.push({ indent: -1, raw: '' })
        pos++
        continue
      }
      if (line.indent <= parentIndent) {
        break
      }
      if (blockIndent === null) {
        blockIndent = line.indent
      }
      collected.push({ indent: line.indent, raw: line.raw })
      pos++
    }

    while (collected.length > 0 && collected[collected.length - 1]?.raw === '') {
      collected.pop()
    }

    const effectiveIndent = blockIndent ?? parentIndent + 2
    const contentLines = collected.map((item) =>
      item.indent === -1 ? '' : item.raw.slice(Math.min(effectiveIndent, item.raw.length)),
    )

    let result: string
    if (folded) {
      const paragraphs: string[] = []
      let buf: string[] = []
      for (const l of contentLines) {
        if (l === '') {
          if (buf.length > 0) {
            paragraphs.push(buf.join(' '))
            buf = []
          }
          paragraphs.push('')
        } else {
          buf.push(l)
        }
      }
      if (buf.length > 0) paragraphs.push(buf.join(' '))
      result = paragraphs.join('\n')
    } else {
      result = contentLines.join('\n')
    }

    return stripTrailing ? result : `${result}\n`
  }

  function parseNode(minIndent: number): YamlValue {
    skipEmptyAndComments()
    const current = lines[pos]
    if (!current) return null
    if (current.indent < minIndent) return null

    if (current.text === '-' || current.text.startsWith('- ')) {
      return parseSequence(current.indent)
    }
    return parseMapping(current.indent)
  }

  function parseSequence(seqIndent: number): YamlValue[] {
    const arr: YamlValue[] = []

    while (pos < lines.length) {
      skipEmptyAndComments()
      const line = lines[pos]
      if (!line) break
      if (line.indent !== seqIndent) break
      if (!(line.text === '-' || line.text.startsWith('- '))) break

      const afterDash = line.text.slice(1).trimStart()
      pos++

      if (afterDash === '' || afterDash.startsWith('#')) {
        arr.push(parseNode(seqIndent + 1))
        continue
      }

      const cleaned = stripComment(afterDash)
      const colonIdx = findKeyValueSplit(cleaned)
      if (colonIdx !== -1) {
        // Inline mapping start inside sequence item: "- key: val"
        const itemIndent = seqIndent + (line.text.length - afterDash.length)
        const obj: { [key: string]: YamlValue } = {}
        const key = cleaned.slice(0, colonIdx).trim()
        const rest = cleaned.slice(colonIdx + 1).trim()

        if (rest === '|' || rest === '|-' || rest === '>' || rest === '>-') {
          obj[key] = parseBlockScalar(seqIndent, rest)
        } else if (rest === '') {
          obj[key] = parseNode(itemIndent + 1)
        } else {
          obj[key] = parseScalar(rest)
        }

        // Parse remaining keys of this mapping item
        while (pos < lines.length) {
          skipEmptyAndComments()
          const nextLine = lines[pos]
          if (!nextLine) break
          if (nextLine.indent < itemIndent) break
          if (nextLine.indent === itemIndent) {
            if (nextLine.text === '-' || nextLine.text.startsWith('- ')) break
            const nextClean = stripComment(nextLine.text)
            const nextColon = findKeyValueSplit(nextClean)
            if (nextColon === -1) {
              throw new Error(`Invalid YAML at line ${nextLine.num}: ${nextLine.raw}`)
            }
            const k = nextClean.slice(0, nextColon).trim()
            const v = nextClean.slice(nextColon + 1).trim()
            pos++
            if (v === '|' || v === '|-' || v === '>' || v === '>-') {
              obj[k] = parseBlockScalar(itemIndent, v)
            } else if (v === '') {
              obj[k] = parseNode(itemIndent + 1)
            } else {
              obj[k] = parseScalar(v)
            }
          } else {
            break
          }
        }
        arr.push(obj)
      } else {
        arr.push(parseScalar(cleaned))
      }
    }

    return arr
  }

  function parseMapping(mapIndent: number): { [key: string]: YamlValue } {
    const obj: { [key: string]: YamlValue } = {}

    while (pos < lines.length) {
      skipEmptyAndComments()
      const line = lines[pos]
      if (!line) break
      if (line.indent !== mapIndent) break
      if (line.text === '-' || line.text.startsWith('- ')) break

      const cleaned = stripComment(line.text)
      const colonIdx = findKeyValueSplit(cleaned)
      if (colonIdx === -1) {
        throw new Error(`Invalid YAML mapping at line ${line.num}: ${line.raw}`)
      }

      const key = cleaned.slice(0, colonIdx).trim()
      const rest = cleaned.slice(colonIdx + 1).trim()
      pos++

      if (rest === '|' || rest === '|-' || rest === '>' || rest === '>-') {
        obj[key] = parseBlockScalar(mapIndent, rest)
      } else if (rest === '') {
        skipEmptyAndComments()
        const nextLine = lines[pos]
        if (nextLine && nextLine.indent > mapIndent) {
          obj[key] = parseNode(nextLine.indent)
        } else {
          obj[key] = null
        }
      } else {
        obj[key] = parseScalar(rest)
      }
    }

    return obj
  }

  return parseNode(0)
}
