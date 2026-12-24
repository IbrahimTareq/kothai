import { CameraView, useCameraPermissions } from 'expo-camera'
import { useEffect, useRef, useState } from 'react'
import { BackHandler, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { readScan, type ConnectCode } from '../lib/phoneCode'
import { useColors } from '../theme'
import { IconButton } from './controls'
import { Text } from './Text'

export const WHERE = 'On your computer, open Kothai → Settings → Phone & keys'

// Reads the code in Settings. Mounted only while scanning: that is what asks for
// the camera, and unmounting is what turns it off.
export function Scanner({
  onScan,
  onClose,
  onProblem,
}: {
  onScan: (link: ConnectCode) => void
  onClose: () => void
  onProblem: (message: string) => void
}) {
  const c = useColors()
  const insets = useSafeAreaInsets()
  const [permission] = useCameraPermissions({ request: true })
  const [wrong, setWrong] = useState(false)
  const read = useRef(false)

  const refused = permission?.granted === false
  useEffect(() => {
    if (refused) onProblem("Allow the camera in your phone's Settings, or type it in instead")
  }, [refused, onProblem])
  // This is not a screen of its own, so Android's back would leave the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose()
      return true
    })
    return () => sub.remove()
  }, [onClose])

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ paddingTop: insets.top, paddingHorizontal: 4 }}>
        <IconButton icon="close" label="Close" onPress={onClose} />
      </View>
      <View style={{ flex: 1 }}>
        {permission?.granted ? (
          <CameraView
            style={{ flex: 1 }}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onMountError={() => onProblem("The camera didn't open. Type it in instead")}
            onBarcodeScanned={({ data }) => {
              // Fires many times a second, and a code works once: a second swap
              // would answer that it has expired.
              if (read.current) return
              const link = readScan(data)
              if (!link) return setWrong(true)
              read.current = true
              onScan(link)
            }}
          />
        ) : null}
      </View>
      <View style={{ padding: 24, paddingBottom: insets.bottom + 24, gap: 6 }}>
        {wrong ? (
          <Text tone="danger" accessibilityLiveRegion="polite" style={{ textAlign: 'center' }}>
            That isn't a Kothai code
          </Text>
        ) : null}
        <Text tone="mute" style={{ textAlign: 'center' }}>
          {WHERE}
        </Text>
      </View>
    </View>
  )
}
