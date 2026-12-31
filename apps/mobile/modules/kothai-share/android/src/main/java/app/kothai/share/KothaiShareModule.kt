package app.kothai.share

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import androidx.core.content.FileProvider
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Named, so it cannot collide with another library's FileProvider in the merged manifest. */
class ViewerFiles : FileProvider()

class KothaiShareModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private lateinit var saveAs: AppContextActivityResultLauncher<String, Uri?>

  override fun definition() = ModuleDefinition {
    Name("KothaiShare")

    AsyncFunction("setCredentials") { server: String, token: String, keyName: String, keyId: String ->
      Credentials(context).write(Credentials.Value(server, token, keyName, keyId))
    }

    AsyncFunction("clearCredentials") { Credentials(context).clear() }

    AsyncFunction("connected") {
      Credentials(context).read()?.let {
        mapOf("server" to it.server, "token" to it.token, "keyName" to it.keyName, "keyId" to it.keyId)
      }
    }

    AsyncFunction("save") Coroutine { text: String ->
      withContext(Dispatchers.IO) { send(classify(text) ?: throw IllegalArgumentException("Nothing to save")) }
    }

    AsyncFunction("saveFile") Coroutine { uri: String, name: String, mime: String ->
      withContext(Dispatchers.IO) {
        val inbox = File(context.cacheDir, "inbox").apply { mkdirs() }
        val copy = File(inbox, UUID.randomUUID().toString())
        context.contentResolver.openInputStream(Uri.parse(uri))!!.use { from -> copy.outputStream().use { from.copyTo(it) } }
        val (file, named) = jpegIfNeeded(copy, mime, name)
        send(Save.Upload(file, named))
      }
    }

    AsyncFunction("nameOf") { uri: String -> nameOf(context, Uri.parse(uri)) }

    AsyncFunction("pending") { outboxOf(context).pending().size - elsewhere().size }

    AsyncFunction("elsewhere") { elsewhere().mapNotNull { it.server } }

    AsyncFunction("adopt") {
      Credentials(context).read()?.let { outboxOf(context).adopt(it.server) }
      Unit
    }

    AsyncFunction("drain") Coroutine { ->
      withContext(Dispatchers.IO) {
        val credentials = Credentials(context).read() ?: return@withContext emptyList<Map<String, String>>()
        val outcomes = Sender(credentials.server, credentials.token).drain(outboxOf(context))
        if (outcomes.lastOrNull() is Outcome.Unreachable) SendWorker.later(context)
        outcomes.map(::describe)
      }
    }

    AsyncFunction("recent") { outboxOf(context).recent().map(::describe) }

    // A PDF needs the key, so a browser cannot fetch it: the app downloads it and
    // hands the copy to whatever reads PDFs here.
    AsyncFunction("openFile") { path: String ->
      val file = File(Uri.parse(path).path!!)
      val uri = FileProvider.getUriForFile(context, "${context.packageName}.viewer", file)
      val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/pdf")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      try {
        appContext.throwingActivity.startActivity(view)
        true
      } catch (e: ActivityNotFoundException) {
        false
      }
    }

    RegisterActivityContracts { saveAs = registerForActivityResult(SaveAs()) }

    AsyncFunction("saveAs") Coroutine { name: String -> saveAs.launch(name)?.toString() }

    AsyncFunction("fill") Coroutine { place: String, path: String ->
      withContext(Dispatchers.IO) {
        context.contentResolver.openOutputStream(Uri.parse(place), "wt")!!.use { to ->
          File(Uri.parse(path).path!!).inputStream().use { it.copyTo(to) }
        }
        Unit
      }
    }

    AsyncFunction("unsave") { place: String ->
      DocumentsContract.deleteDocument(context.contentResolver, Uri.parse(place))
    }
  }

  private fun elsewhere(): List<Entry> =
    Credentials(context).read()?.let { outboxOf(context).elsewhere(it.server) }.orEmpty()

  private fun send(save: Save): Map<String, String> {
    val outbox = outboxOf(context)
    val credentials = Credentials(context).read()
    val entry = outbox.add(save, credentials?.server)
    // Queued either way: it goes with the next drain once signed in again.
    if (credentials == null) return describe(Outcome.SignedOut)
    val outcome = Sender(credentials.server, credentials.token).deliver(outbox, entry) ?: Outcome.Unreachable
    if (outcome is Outcome.Unreachable) SendWorker.later(context)
    return describe(outcome)
  }
}
