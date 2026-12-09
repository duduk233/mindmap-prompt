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

/**
 * Create a cancellable timeout AbortSignal backed by a ref'd `setTimeout`.
 * Always call `dispose()` in a `finally` block once the operation settles so
 * timers never leak and Node 22 event loops do not exit prematurely while
 * awaiting in-memory/mock abort listeners.
 * @param {number} ms
 */
export function createTimeoutSignal(ms) {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
  }, ms)
  return {
    signal: controller.signal,
    dispose: () => clearTimeout(timer),
  }
}
