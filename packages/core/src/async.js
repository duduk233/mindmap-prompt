/**
 * Shared AbortSignal helpers across hosts and browser clients.
 */

/** @param {AbortSignal | undefined} signal */
export function abortError(signal) {
  if (signal?.reason !== undefined) {
    return signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason))
  }
  const error = new Error('已取消')
  error.name = 'AbortError'
  return error
}

/**
 * Race a promise against `signal` without leaking the abort listener.
 * @template T
 * @param {Promise<T>} promise
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<T>}
 */
export function awaitWithSignal(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(abortError(signal))
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      value => { signal.removeEventListener('abort', onAbort); resolve(value) },
      error => { signal.removeEventListener('abort', onAbort); reject(error) },
    )
  })
}
