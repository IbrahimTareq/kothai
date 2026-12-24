package app.kothai.share

import android.app.Application
import android.content.Context
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

/**
 * As the app starts: Expo's fetch makes its client before any screen runs. In a
 * file of its own, since Expo looks for these only in files named *Package.kt.
 */
class LeftoversPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
    listOf(
      object : ApplicationLifecycleListener {
        override fun onCreate(application: Application) = keepNoCopies(application.cacheDir)
      }
    )
}
