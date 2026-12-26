import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

/**
 * CPU measurement report for the todo 5 STOP gate (Workers Free).
 *
 * Reads newline-delimited JSON captured from
 *   cf observability tail --worker mugenriki
 * (stdin, or a file given as the first argument) and reports per route the
 * invocation count, p50, p95 and max CPU milliseconds and the count of
 * exceeded-CPU errors.
 *
 * The exact CPU field name inside invocation events is not documented; it
 * must be confirmed on a live capture with `cf o11y telemetry keys` before a
 * report is trusted. Until then the parser accepts the candidate field paths
 * in CPU_FIELD_CANDIDATES, and when worker events are present but none of
 * them yields a readable CPU number it exits non-zero instead of silently
 * reporting zeros.
 */

export interface RouteCpuStats {
  route: string
  invocations: number
  p50Ms: number
  p95Ms: number
  maxMs: number
  exceededCpuErrors: number
}

export interface CpuReport {
  routes: RouteCpuStats[]
  workerEvents: number
  cpuSamples: number
  malformedLines: number
  unattributedEvents: number
  exitCode: number
  message: string | null
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
type JsonObject = { [key: string]: Json }

const CPU_FIELD_CANDIDATES: readonly (readonly string[])[] = [
  // Confirmed on a live capture on 2026-12-26 with `cf o11y telemetry keys`:
  // cf-worker-event lines expose $workers.cpuTimeMs (rounded down to whole ms).
  ['$workers', 'cpuTimeMs'],
  ['metrics', 'cpuMs'],
  ['metrics', 'cpuTime'],
  ['metrics', 'cpu_ms'],
  ['cpuMs'],
  ['cpuTime'],
  ['cpu_ms'],
  ['cpu'],
]

const URL_FIELD_CANDIDATES: readonly (readonly string[])[] = [
  ['$workers', 'event', 'request', 'url'],
  ['$metadata', 'url'],
  ['event', 'request', 'url'],
  ['request', 'url'],
  ['url'],
]

const WORKER_EVENT_MARKER_PATHS: readonly (readonly string[])[] = [
  ['$metadata', 'type'],
  ['$cloudflare', '$metadata', 'type'],
  ['eventType'],
]

const OUTCOME_FIELD_PATHS: readonly (readonly string[])[] = [
  ['$workers', 'outcome'],
  ['outcome'],
]

const ERROR_TEXT_PATHS: readonly (readonly string[])[] = [
  ['$metadata', 'error'],
  ['error'],
  ['message'],
]

const EXCEEDED_CPU_PATTERN = /exceeded\s*cpu|error\s*1102|cpu\s*(?:time\s*)?limit/i

function isJsonObject(value: Json | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readPath(obj: JsonObject, path: readonly string[]): Json | undefined {
  let value: Json | undefined = obj
  for (const key of path) {
    if (!isJsonObject(value)) return undefined
    value = value[key]
  }
  return value
}

export function percentile(sortedValues: readonly number[], p: number): number {
  if (sortedValues.length === 0) throw new RangeError('percentile of an empty sample')
  if (!Number.isFinite(p) || p <= 0 || p > 100) {
    throw new RangeError('percentile must be a number in (0, 100]')
  }
  const rank = Math.ceil((p / 100) * sortedValues.length)
  return sortedValues[rank - 1] as number
}

export function readCpuMs(event: JsonObject): number | null {
  for (const path of CPU_FIELD_CANDIDATES) {
    const value = readPath(event, path)
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  }
  return null
}

export function extractRoute(event: JsonObject): string | null {
  for (const path of URL_FIELD_CANDIDATES) {
    const value = readPath(event, path)
    if (typeof value === 'string') {
      try {
        return new URL(value).pathname
      } catch {
        // not a URL; try the next candidate field
      }
    }
  }
  return null
}

export function isWorkerEvent(event: JsonObject): boolean {
  for (const path of WORKER_EVENT_MARKER_PATHS) {
    if (readPath(event, path) === 'cf-worker-event') return true
  }
  return (
    extractRoute(event) !== null ||
    readCpuMs(event) !== null ||
    Array.isArray(event['exceptions'])
  )
}

function evidenceText(value: Json | undefined): string {
  if (typeof value === 'string') return value
  if (isJsonObject(value)) {
    return [value['message'], value['name'], value['text']]
      .filter((part): part is string => typeof part === 'string')
      .join(' ')
  }
  return ''
}

export function isExceededCpuEvent(event: JsonObject): boolean {
  const outcomes = OUTCOME_FIELD_PATHS.map((path) => evidenceText(readPath(event, path)))
  const errors = ERROR_TEXT_PATHS.map((path) => evidenceText(readPath(event, path)))
  const exceptions = Array.isArray(event['exceptions'])
    ? event['exceptions'].map((entry) => evidenceText(entry)).join(' ')
    : ''
  return EXCEEDED_CPU_PATTERN.test([...outcomes, ...errors, exceptions].join(' '))
}

export function summarize(lines: readonly string[]): CpuReport {
  const samplesByRoute = new Map<string, number[]>()
  const exceededByRoute = new Map<string, number>()
  let workerEvents = 0
  let cpuSamples = 0
  let malformedLines = 0
  let unattributedEvents = 0

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue

    let parsed: Json
    try {
      parsed = JSON.parse(trimmed) as Json
    } catch {
      malformedLines++
      continue
    }
    if (!isJsonObject(parsed)) {
      malformedLines++
      continue
    }

    if (!isWorkerEvent(parsed)) continue
    workerEvents++

    const route = extractRoute(parsed)
    if (route === null) unattributedEvents++
    const routeKey = route ?? '(unattributed)'

    const cpuMs = readCpuMs(parsed)
    if (cpuMs !== null) {
      cpuSamples++
      const samples = samplesByRoute.get(routeKey) ?? []
      samples.push(cpuMs)
      samplesByRoute.set(routeKey, samples)
    }

    if (isExceededCpuEvent(parsed)) {
      exceededByRoute.set(routeKey, (exceededByRoute.get(routeKey) ?? 0) + 1)
    }
  }

  const routeNames = [...new Set([...samplesByRoute.keys(), ...exceededByRoute.keys()])].sort()
  const routes: RouteCpuStats[] = routeNames.map((route) => {
    const samples = (samplesByRoute.get(route) ?? []).sort((a, b) => a - b)
    return {
      route,
      invocations: samples.length,
      p50Ms: samples.length > 0 ? percentile(samples, 50) : 0,
      p95Ms: samples.length > 0 ? percentile(samples, 95) : 0,
      maxMs: samples.length > 0 ? (samples[samples.length - 1] as number) : 0,
      exceededCpuErrors: exceededByRoute.get(route) ?? 0,
    }
  })

  let exitCode = 0
  let message: string | null = null
  const totalExceeded = [...exceededByRoute.values()].reduce((sum, n) => sum + n, 0)
  if (workerEvents > 0 && cpuSamples === 0) {
    exitCode = 2
    message =
      `${workerEvents} worker event(s) captured but no CPU field could be read; ` +
      'confirm the field name with `cf o11y telemetry keys` on a live capture'
  } else if (totalExceeded > 0) {
    exitCode = 1
    message = `${totalExceeded} exceeded-CPU error(s) captured`
  }

  return { routes, workerEvents, cpuSamples, malformedLines, unattributedEvents, exitCode, message }
}

export function gatePassed(report: CpuReport, limitMs: number): boolean {
  return (
    report.exitCode !== 2 &&
    report.routes.every((route) => route.p95Ms <= limitMs && route.exceededCpuErrors === 0)
  )
}

export function formatReport(report: CpuReport): string {
  const lines = [
    `worker events: ${report.workerEvents}  cpu samples: ${report.cpuSamples}  malformed lines: ${report.malformedLines}`,
  ]
  if (report.routes.length === 0) {
    lines.push('no per-route data in this capture')
  } else {
    lines.push('route\tinvocations\tp50 ms\tp95 ms\tmax ms\texceeded-CPU')
    for (const route of report.routes) {
      lines.push(
        `${route.route}\t${route.invocations}\t${route.p50Ms}\t${route.p95Ms}\t${route.maxMs}\t${route.exceededCpuErrors}`,
      )
    }
  }
  if (report.message) lines.push(report.message)
  return lines.join('\n')
}

async function readCapture(fileArgument: string | undefined): Promise<string[]> {
  if (fileArgument !== undefined) {
    return (await readFile(fileArgument, 'utf8')).split('\n')
  }
  let text = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) {
    text += chunk as string
  }
  return text.split('\n')
}

export async function main(argv: readonly string[]): Promise<number> {
  const report = summarize(await readCapture(argv[0]))
  console.log(formatReport(report))
  return report.exitCode
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit(await main(process.argv.slice(2)))
}
