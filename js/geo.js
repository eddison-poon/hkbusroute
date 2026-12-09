/** Geolocation policy. No DOM, so the page and the tests share it. */

export const HIGH_ACCURACY_OPTIONS = {
  enableHighAccuracy: true,
  timeout: 12000,
  maximumAge: 20000,
};

export const LOW_ACCURACY_OPTIONS = {
  enableHighAccuracy: false,
  timeout: 12000,
  maximumAge: 20000,
};

export function geoStatus(code) {
  if (code === 1) return "denied";
  if (code === 3) return "timeout";
  return "unavailable";
}

/** Retry only the first high-accuracy miss that is a timeout or an unavailable fix. */
export function shouldRetryLowAccuracy(code, attempt) {
  return attempt === 0 && (code === 2 || code === 3);
}

/**
 * Ask once at high accuracy. A timeout (code 3) or an unavailable position
 * (code 2) is tried again at low accuracy. A permission denial (code 1) stops.
 */
export function requestPosition(getCurrentPosition) {
  return new Promise((resolve) => {
    const ask = (options, attempt) => {
      getCurrentPosition(
        (position) => resolve({ ok: true, position, attempt }),
        (error) => {
          const code = error?.code;
          if (shouldRetryLowAccuracy(code, attempt)) {
            ask(LOW_ACCURACY_OPTIONS, attempt + 1);
            return;
          }
          resolve({ ok: false, code, status: geoStatus(code), attempt });
        },
        options,
      );
    };
    ask(HIGH_ACCURACY_OPTIONS, 0);
  });
}
