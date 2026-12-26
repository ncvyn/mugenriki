import { describe, expect, test } from 'vitest'
import {
  extractRoute,
  gatePassed,
  isExceededCpuEvent,
  percentile,
  readCpuMs,
  summarize,
} from '../../scripts/measure-cpu'

function invocationLine(route: string, cpuMs: number): string {
  // Mirrors the confirmed live cf-worker-event shape from
  // `cf observability tail --worker mugenriki`.
  return JSON.stringify({
    $metadata: { type: 'cf-worker-event', url: `https://mugenriki.example${route}` },
    $workers: {
      eventType: 'fetch',
      event: { request: { url: `https://mugenriki.example${route}` }, path: route },
      cpuTimeMs: cpuMs,
      outcome: 'ok',
    },
  })
}

describe('percentile', () => {
  test('uses the nearest-rank method', () => {
    const oneToTen = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    expect(percentile(oneToTen, 50)).toBe(5)
    expect(percentile(oneToTen, 95)).toBe(10)
    expect(percentile([2, 3, 5, 9], 50)).toBe(3)
    expect(percentile([2, 3, 5, 9], 95)).toBe(9)
  })

  test('rejects an empty sample or an out-of-range percentile', () => {
    expect(() => percentile([], 50)).toThrow(RangeError)
    expect(() => percentile([1, 2], 0)).toThrow(RangeError)
    expect(() => percentile([1, 2], 101)).toThrow(RangeError)
  })
})

describe('field readers', () => {
  test('reads CPU milliseconds from any candidate field path', () => {
    expect(readCpuMs({ $workers: { cpuTimeMs: 3 } })).toBe(3)
    expect(readCpuMs({ metrics: { cpuMs: 3 } })).toBe(3)
    expect(readCpuMs({ metrics: { cpuTime: 2.5 } })).toBe(2.5)
    expect(readCpuMs({ cpuTime: 2 })).toBe(2)
    expect(readCpuMs({ cpu: 7 })).toBe(7)
    expect(readCpuMs({ cpuMs: -1 })).toBeNull()
    expect(readCpuMs({ cpuMs: 'fast' })).toBeNull()
    expect(readCpuMs({})).toBeNull()
  })

  test('extracts the route pathname and drops the query string', () => {
    expect(
      extractRoute({
        $workers: { event: { request: { url: 'https://mugenriki.example/month/2026-08?x=1' } } },
      }),
    ).toBe('/month/2026-08')
    expect(extractRoute({ event: { request: { url: 'https://mugenriki.example/login' } } })).toBe(
      '/login',
    )
    expect(extractRoute({ request: { url: 'https://mugenriki.example/login' } })).toBe('/login')
    expect(extractRoute({ url: 'https://mugenriki.example/' })).toBe('/')
    expect(extractRoute({})).toBeNull()
  })

  test('detects exceeded-CPU errors from outcomes and exceptions', () => {
    expect(isExceededCpuEvent({ $workers: { outcome: 'exceededCpu' } })).toBe(true)
    expect(isExceededCpuEvent({ outcome: 'exceededCpu' })).toBe(true)
    expect(
      isExceededCpuEvent({ exceptions: [{ name: 'Error', message: 'Error 1102: Worker exceeded CPU time limit' }] }),
    ).toBe(true)
    expect(isExceededCpuEvent({ $workers: { outcome: 'ok' } })).toBe(false)
    expect(isExceededCpuEvent({ exceptions: [{ message: 'some other failure' }] })).toBe(false)
    expect(isExceededCpuEvent({})).toBe(false)
  })
})

describe('summarize', () => {
  test('reports per-route count, percentiles, max and exit code 0', () => {
    const lines = [
      ...Array.from({ length: 10 }, (_, i) => invocationLine('/login', i + 1)),
      invocationLine('/month/2026-08', 2),
      invocationLine('/month/2026-08', 3),
      invocationLine('/month/2026-08', 5),
      invocationLine('/month/2026-08', 9),
    ]

    const report = summarize(lines)

    expect(report.workerEvents).toBe(14)
    expect(report.cpuSamples).toBe(14)
    expect(report.malformedLines).toBe(0)
    expect(report.exitCode).toBe(0)
    expect(report.message).toBeNull()
    expect(report.routes).toHaveLength(2)
    expect(report.routes[0]).toMatchObject({
      route: '/login',
      invocations: 10,
      p50Ms: 5,
      p95Ms: 10,
      maxMs: 10,
      exceededCpuErrors: 0,
    })
    expect(report.routes[1]).toMatchObject({
      route: '/month/2026-08',
      invocations: 4,
      p50Ms: 3,
      p95Ms: 9,
      maxMs: 9,
      exceededCpuErrors: 0,
    })
    expect(gatePassed(report, 10)).toBe(true)
  })

  test('an empty capture reports no routes and exits zero', () => {
    const report = summarize(['', '   ', ''])

    expect(report.routes).toEqual([])
    expect(report.workerEvents).toBe(0)
    expect(report.exitCode).toBe(0)
    expect(gatePassed(report, 10)).toBe(true)
  })

  test('malformed lines are counted, not fatal', () => {
    const report = summarize(['not json', invocationLine('/login', 3), '{ "uneven": '])

    expect(report.malformedLines).toBe(2)
    expect(report.exitCode).toBe(0)
    expect(report.routes[0]?.invocations).toBe(1)
  })

  test('an exceeded-CPU event fails the capture', () => {
    const lines = [
      invocationLine('/login', 2),
      JSON.stringify({
        $metadata: { type: 'cf-worker-event' },
        $workers: {
          event: { request: { url: 'https://mugenriki.example/month/2026-08' } },
          outcome: 'exceededCpu',
        },
      }),
    ]

    const report = summarize(lines)

    expect(report.exitCode).toBe(1)
    expect(report.message).toMatch(/exceeded-CPU/)
    expect(report.routes[1]?.exceededCpuErrors).toBe(1)
    expect(gatePassed(report, 10)).toBe(false)
  })

  test('worker events without a readable CPU field exit non-zero', () => {
    const lines = [
      JSON.stringify({
        $metadata: { type: 'cf-worker-event' },
        $workers: { event: { request: { url: 'https://mugenriki.example/login' } } },
      }),
    ]

    const report = summarize(lines)

    expect(report.workerEvents).toBe(1)
    expect(report.cpuSamples).toBe(0)
    expect(report.exitCode).toBe(2)
    expect(report.message).toMatch(/cf o11y telemetry keys/)
    expect(gatePassed(report, 10)).toBe(false)
  })

  test('a p95 above the gate limit fails the gate', () => {
    const lines = Array.from({ length: 20 }, (_, i) => invocationLine('/login', i + 1))
    const report = summarize(lines)

    expect(report.routes[0]?.p95Ms).toBe(19)
    expect(gatePassed(report, 10)).toBe(false)
    expect(gatePassed(report, 19)).toBe(true)
  })
})
