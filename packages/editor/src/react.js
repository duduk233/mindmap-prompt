/**
 * The dsh host supplies its React instance to the plugin factory; OpenCode
 * bundles its own React root. Each adapter binds the instance it renders with.
 */
let R
let RD

/** @param {any} react @param {any} reactDom */
export function bindReact(react, reactDom) {
  R = react
  RD = reactDom
}

export const h = (...args) => R.createElement(...args)
/** Fragment as a plain component so it is a value at module-evaluation time. */
export function Fragment(props) {
  return props.children ?? null
}
export const useState = (...args) => R.useState(...args)
export const useEffect = (...args) => R.useEffect(...args)
export const useLayoutEffect = (...args) => (typeof window !== 'undefined' ? R.useLayoutEffect : R.useEffect)(...args)
export const useMemo = (...args) => R.useMemo(...args)
export const useCallback = (...args) => R.useCallback(...args)
export const useRef = (...args) => R.useRef(...args)
export const useSyncExternalStore = (...args) => R.useSyncExternalStore(...args)
export const createPortal = (...args) => RD.createPortal(...args)
