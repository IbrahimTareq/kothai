package app.kothai.share

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import expo.modules.kotlin.activityresult.AppContextActivityResultContract

/**
 * Android's own "Save as". A folder was asked for first, and it refuses an app the
 * whole of Downloads, where most people would put a backup: "Can't use this folder".
 */
internal class SaveAs : AppContextActivityResultContract<String, Uri?> {
  override fun createIntent(context: Context, input: String): Intent =
    Intent(Intent.ACTION_CREATE_DOCUMENT)
      .addCategory(Intent.CATEGORY_OPENABLE)
      // No kind of its own: for one it does not match to .gz or .json, it adds an ending.
      .setType("application/octet-stream")
      .putExtra(Intent.EXTRA_TITLE, input)

  override fun parseResult(input: String, resultCode: Int, intent: Intent?): Uri? =
    intent?.data?.takeIf { resultCode == Activity.RESULT_OK }
}
