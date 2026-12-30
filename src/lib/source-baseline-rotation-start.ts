import {
  sourceFetchAttemptTaskKey,
  type SourceFetchAttemptRecord,
} from "./cron/source-fetch-attempt-types";

function contiguousForwardLength(
  startIndex: number,
  present: ReadonlySet<number>,
  taskCount: number,
): number {
  let length = 0;
  let index = startIndex;
  while (length < present.size && present.has(index)) {
    length += 1;
    index = (index + 1) % taskCount;
  }
  return length;
}

export function inferFirstRunStartIndex(
  attempts: readonly SourceFetchAttemptRecord[],
  taskIndexByKey: ReadonlyMap<string, number>,
  taskCount: number,
): number {
  if (taskCount <= 0) return 0;
  const present = new Set<number>();
  for (const attempt of attempts) {
    const key = sourceFetchAttemptTaskKey(attempt.companyId, attempt.mode);
    const index = taskIndexByKey.get(key);
    if (index !== undefined) present.add(index);
  }
  if (present.size === 0) return 0;
  const candidates = [...present].sort((a, b) => a - b);
  let bestIndex = candidates[0];
  let bestLength = -1;
  for (const candidate of candidates) {
    const length = contiguousForwardLength(candidate, present, taskCount);
    if (length > bestLength) {
      bestLength = length;
      bestIndex = candidate;
    }
  }
  return bestIndex;
}
