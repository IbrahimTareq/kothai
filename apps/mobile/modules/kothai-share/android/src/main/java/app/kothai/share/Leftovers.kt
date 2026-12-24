package app.kothai.share

import com.facebook.react.modules.network.OkHttpClientProvider
import java.io.File

/**
 * React Native keeps the answers the app fetches in `http-cache`: titles, notes
 * and chats were still there after Disconnect. Nothing reads them back, so none
 * are kept, which also covers an answer that lands after a clean-up.
 */
fun keepNoCopies(cacheDir: File) {
  OkHttpClientProvider.setOkHttpClientFactory { OkHttpClientProvider.createClientBuilder().build() }
  // What an older version kept, and photos whose save was cut short. Only as the
  // app starts: later, a photo in there may still be waiting its turn.
  for (name in listOf("http-cache", "ImagePicker", "inbox")) File(cacheDir, name).deleteRecursively()
}
