import { useEffect, useState } from 'react'
import { Keyboard, Platform } from 'react-native'

// For a sheet with a field in it. Android is edge to edge, so its window does
// not shrink for the keyboard any more than iOS's does.
export function useKeyboardHeight() {
  const [height, setHeight] = useState(0)
  useEffect(() => {
    const ios = Platform.OS === 'ios'
    const subs = [
      Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', e => setHeight(e.endCoordinates.height)),
      Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setHeight(0)),
    ]
    return () => {
      for (const s of subs) s.remove()
    }
  }, [])
  return height
}
