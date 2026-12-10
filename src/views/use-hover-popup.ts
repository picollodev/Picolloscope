import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'preact/hooks'

const delay = 500
const duration = 1000
export const popupFade = {opacity: 0, transition: `opacity ${duration}ms linear ${delay}ms`}

export function useHoverPopup() {
  const [visible, setVisible] = useState(false)
  const [fading, setFading] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const cancelClose = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = undefined
    setFading(false)
  }, [])
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const open = useCallback(() => {
    cancelClose()
    setVisible(true)
  }, [cancelClose])
  const close = useCallback(() => {
    cancelClose()
    setVisible(false)
  }, [cancelClose])
  const scheduleClose = () => {
    if (!visible || timer.current !== undefined) return
    setFading(true)
    timer.current = window.setTimeout(close, delay + duration)
  }
  useLayoutEffect(() => {
    if (!visible) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [close, visible])
  return {visible, fading, open, close, cancelClose, scheduleClose}
}
