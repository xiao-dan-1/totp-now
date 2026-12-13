const rolloverThresholdMs = 400;

export function counterAt(timestampMs, periodSeconds) {
  return Math.floor(timestampMs / (periodSeconds * 1000));
}

export function clockAt(timestampMs, periodSeconds, previous, tick = false) {
  const counter = counterAt(timestampMs, periodSeconds);
  const periodMs = periodSeconds * 1000;
  const elapsedMs = timestampMs - counter * periodMs;
  const remainingMs = periodMs - elapsedMs;
  const secondsLeft = Math.ceil(remainingMs / 1000);

  // Only regular timer ticks animate. A resumed tab or a new theme snaps to the current time.
  const continuous = tick && previous?.counter === counter
    && Math.abs(previous.secondsLeft - secondsLeft) <= 1;
  const rollover = tick && previous?.counter === counter - 1 && elapsedMs < rolloverThresholdMs;

  return {
    counter,
    secondsLeft,
    fraction: remainingMs / periodMs,
    step: secondsLeft / periodSeconds,
    continuous,
    rollover,
  };
}
