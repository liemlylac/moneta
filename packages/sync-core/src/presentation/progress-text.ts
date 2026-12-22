export interface ProgressText {
  readonly downloading: string;
  readonly verifying: string;
}

function isCount(value: number, limit = Number.MAX_SAFE_INTEGER): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= limit;
}

export function progressText(downloaded: number, checked: number, total?: number): ProgressText {
  const validTotal = total === undefined || isCount(total);
  if (!validTotal || !isCount(downloaded, total) || !isCount(checked, downloaded)) {
    throw new RangeError('progress counts are not possible');
  }
  const of = total === undefined ? '' : `/${String(total)}`;
  return {
    downloading: `Downloading ${String(downloaded)}${of}`,
    verifying: `Verifying ${String(checked)}${of}`,
  };
}
