package app.kothai.share

import android.app.Activity
import android.content.Intent
import android.graphics.drawable.GradientDrawable
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import java.io.File
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Saves from the share sheet, as a card over the app it came from. Kothai itself
 *  never opens: a save should not pull anyone out of what they were reading. */
class ShareActivity : Activity() {
  private val scope: CoroutineScope = MainScope()
  private lateinit var card: TextView

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    setContentView(layout())
    // Rebuilt after a rotation or by a process restart, the same intent comes
    // back: saving it again would make a second card.
    if (savedInstanceState != null) return finish()
    scope.launch { run() }
  }

  override fun onDestroy() {
    scope.cancel()
    super.onDestroy()
  }

  private suspend fun run() {
    val connected = withContext(Dispatchers.IO) { Credentials(this@ShareActivity).read() }
    if (connected == null) return close("Open Kothai to connect it to your server", 3000)

    val entries = try {
      withContext(Dispatchers.IO) {
        val outbox = outboxOf(this@ShareActivity)
        read(intent).map { outbox.add(it, connected.server) }
      }
    } catch (e: Exception) {
      return close("Couldn't read what was shared. Nothing was saved", 3000)
    }
    if (entries.isEmpty()) return close("Nothing here Kothai can save", 2000)
    SendWorker.now(this)

    val ids = entries.map { it.clientId }
    val online = online()
    if (online) {
      val deadline = System.currentTimeMillis() + 4000
      while (!SendWorker.answers.keys.containsAll(ids) && System.currentTimeMillis() < deadline) delay(100)
    }
    val answers = ids.mapNotNull { SendWorker.answers.remove(it) }
    close(message(answers, waiting = answers.size < ids.size, online), 1200)
  }

  private suspend fun close(message: String, after: Long) {
    card.text = message
    card.announceForAccessibility(message)
    delay(after)
    finish()
  }

  private fun read(intent: Intent): List<Save> {
    val uris = if (intent.action == Intent.ACTION_SEND_MULTIPLE) streams(intent) else listOfNotNull(stream(intent))
    val files = uris.mapNotNull(::copy)
    // A picture's caption rides along as text: the picture is what was shared.
    return files.ifEmpty { listOfNotNull(classifyShared(intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString())) }
  }

  /** Copied while the sender's permission lasts, and never read into memory. */
  private fun copy(uri: Uri): Save.Upload? {
    if (!mayRead(uri.scheme, uri.authority, packageName)) return null
    val mime = contentResolver.getType(uri) ?: intent.type.orEmpty()
    if (!mime.startsWith("image/") && mime != "application/pdf") return null
    val name = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
      ?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "Shared file"
    val inbox = File(cacheDir, "inbox").apply { mkdirs() }
    val file = File(inbox, UUID.randomUUID().toString())
    contentResolver.openInputStream(uri)?.use { from -> file.outputStream().use { from.copyTo(it) } } ?: return null
    if (mime == "application/pdf") return Save.Upload(file, name)
    return jpegIfNeeded(file, mime, name).let { (picture, named) -> Save.Upload(picture, named) }
  }

  private fun online(): Boolean {
    val manager = getSystemService(ConnectivityManager::class.java)
    return manager.getNetworkCapabilities(manager.activeNetwork)
      ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
  }

  private fun layout(): View {
    fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()
    card = TextView(this).apply {
      text = "Saving…"
      textSize = 16f
      gravity = Gravity.CENTER
      setTextColor(getColor(R.color.kothai_ink))
      setPadding(dp(24), dp(22), dp(24), dp(22))
      background = GradientDrawable().apply {
        cornerRadius = dp(12).toFloat()
        setColor(getColor(R.color.kothai_raise))
        setStroke(1, getColor(R.color.kothai_line))
      }
    }
    val margin = dp(16)
    return FrameLayout(this).apply {
      fitsSystemWindows = true
      setOnClickListener { finish() }
      addView(card, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM).apply { setMargins(margin, margin, margin, margin) })
    }
  }
}

/** The words the iPhone's sheet uses (targets/share/ShareViewController.swift). */
fun message(answers: List<Outcome>, waiting: Boolean, online: Boolean): String {
  answers.firstNotNullOfOrNull { it as? Outcome.Refused }?.let { return it.message }
  if (Outcome.SignedOut in answers) return "Sign in again in the Kothai app"
  if (Outcome.Unreachable in answers || (waiting && !online))
    return "Saved on this phone, will send when Kothai can reach your server"
  // Nothing has answered yet, so "Saved" would be a guess.
  if (waiting) return "Sending… you can close this"
  if (answers.any { it is Outcome.AlreadySaved }) return "Already saved"
  return if (answers.size == 1) "Saved" else "Saved ${answers.size}"
}

@Suppress("DEPRECATION")
private fun stream(intent: Intent): Uri? =
  if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
  else intent.getParcelableExtra(Intent.EXTRA_STREAM)

@Suppress("DEPRECATION")
private fun streams(intent: Intent): List<Uri> =
  (if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
  else intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)).orEmpty()
