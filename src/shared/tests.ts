/**
 * Reads a test run's summary from its output: vitest, jest, mocha, pytest, cargo, go test. Only the
 * summary lines count ("3 passed", "test result: ok."), and a single failure outweighs any passes.
 */
const FAILED = [/\b[1-9]\d* (?:failed|failing)\b/, /\btest result: FAILED\b/, /^FAIL\s/m, /^--- FAIL:/m]
const PASSED = [/\b[1-9]\d* (?:passed|passing)\b/, /\btest result: ok\./, /^ok\s+\S+\s+(?:\(cached\)|[\d.]+s)\s*$/m]

export type TestOutcome = 'pass' | 'fail'

export function testOutcome(text: string): TestOutcome | undefined {
  if (FAILED.some((re) => re.test(text))) return 'fail'
  if (PASSED.some((re) => re.test(text))) return 'pass'
  return undefined
}
