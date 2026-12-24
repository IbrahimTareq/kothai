package app.kothai.share

import android.content.ContextWrapper
import com.facebook.react.modules.network.OkHttpClientProvider
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class LeftoversTest {
  @get:Rule val tmp = TemporaryFolder()

  @Test fun noCopyIsKeptAndTheOldOnesGo() {
    val context = object : ContextWrapper(null) {
      override fun getCacheDir(): File = tmp.root
    }
    for (name in listOf("http-cache", "ImagePicker", "inbox", "another"))
      tmp.newFolder(name).resolve("0").writeText("a private title")
    assertNotNull(OkHttpClientProvider.createClient(context).cache)

    keepNoCopies(tmp.root)

    assertEquals(listOf("another"), tmp.root.list()!!.toList())
    // The call Expo's fetch makes its client with.
    assertNull(OkHttpClientProvider.createClient(context).cache)
  }
}
