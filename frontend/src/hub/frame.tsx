/** The size of the design. In the hub it is that of the window; the mock-up shows a phone on a wide screen. */
import { createContext, useContext } from 'react'

export const WIDE_FROM = 900
/** Also in CSS: `wide:` classes apply under [data-size=wide]. Never use `md:` or `lg:` here. */
export const FrameContext = createContext<{ width: number; height: number }>({ width: 0, height: 0 })
export const useFrame = () => useContext(FrameContext)
export const useWide = () => useFrame().width >= WIDE_FROM
