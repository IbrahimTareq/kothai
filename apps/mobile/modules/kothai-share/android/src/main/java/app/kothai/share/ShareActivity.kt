package app.kothai.share

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.accessibility.AccessibilityManager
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

/** Saves from the share sheet, over the app it came from. Kothai itself opens only
 *  when asked to: a save should not pull anyone out of what they were reading. */
class ShareActivity : Activity() {
  private val scope: CoroutineScope = MainScope()
  private lateinit var light: SavedView
  private lateinit var said: TextView
  private lateinit var note: TextView

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    @Suppress("DEPRECATION")
    window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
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
    val waiting = answers.size < ids.size
    val kept = !waiting && answers.all { it is Outcome.Saved || it is Outcome.AlreadySaved }
    close(message(answers, waiting, online), 3800, kept, idOf(answers).takeIf { kept })
  }

  /** `kept`: it is on the server, and only then is it circled. */
  private suspend fun close(message: String, after: Long, kept: Boolean = false, id: String? = null) {
    said.text = message
    said.textSize = if (kept) 34f else 19f
    said.announceForAccessibility(message)
    if (kept) {
      said.performHapticFeedback(if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.LONG_PRESS)
      said.post {
        val (across, down) = dp(38) to dp(26)
        light.circle(said.x - across, said.y - down, said.width + 2f * across, said.height + 2f * down)
      }
    }
    if (id != null) {
      note.setOnClickListener { write(id) }
      note.visibility = View.VISIBLE
      note.animate().alpha(1f).setStartDelay(350).setDuration(300)
    }
    // Longer for someone who has asked their phone for time to read and to press.
    val stay = if (Build.VERSION.SDK_INT < 29) after else getSystemService(AccessibilityManager::class.java)
      .getRecommendedTimeoutMillis(after.toInt(), AccessibilityManager.FLAG_CONTENT_TEXT or AccessibilityManager.FLAG_CONTENT_CONTROLS).toLong()
    @Suppress("DEPRECATION")
    light.count(stay, under = light.rootWindowInsets?.systemWindowInsetTop ?: 0)
    delay(stay)
    leave()
  }

  private fun leave() {
    window.decorView.animate().alpha(0f).setDuration(200).withEndAction { finish() }
  }

  /** Kothai, at this save with its note open (src/app/item/[id].tsx). */
  private fun write(id: String) {
    startActivity(
      Intent(Intent.ACTION_VIEW, Uri.parse("kothai://item/${Uri.encode(id)}?note=1"))
        .setPackage(packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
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
    val name = nameOf(this, uri) ?: "Shared file"
    val inbox = File(cacheDir, "inbox").apply { mkdirs() }
    val file = File(inbox, UUID.randomUUID().toString())
    contentResolver.openInputStream(uri)?.use { from -> file.outputStream().use { from.copyTo(it) } } ?: return null
    return jpegIfNeeded(file, mime, name).let { (picture, named) -> Save.Upload(picture, named) }
  }

  private fun online(): Boolean {
    val manager = getSystemService(ConnectivityManager::class.java)
    return manager.getNetworkCapabilities(manager.activeNetwork)
      ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
  }

  private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()

  private fun layout(): View {
    val geist = if (Build.VERSION.SDK_INT >= 26) resources.getFont(R.font.geist) else Typeface.DEFAULT
    light = SavedView(this)
    said = TextView(this).apply {
      text = "Saving…"
      textSize = 19f
      typeface = geist
      gravity = Gravity.CENTER
      setTextColor(Color.WHITE)
      maxWidth = dp(290)
    }
    note = TextView(this).apply {
      text = "Add a note"
      textSize = 15f
      typeface = geist
      gravity = Gravity.CENTER
      setTextColor(Color.WHITE)
      setPadding(dp(24), 0, dp(24), 0)
      minHeight = dp(48)
      alpha = 0f
      visibility = View.INVISIBLE
      background = GradientDrawable().apply {
        cornerRadius = dp(24).toFloat()
        setStroke(dp(1), 0x99FFFFFF.toInt())
      }
    }
    return FrameLayout(this).apply {
      setOnClickListener { leave() }
      addView(light, FrameLayout.LayoutParams(-1, -1))
      addView(said, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
      addView(note, FrameLayout.LayoutParams(-2, dp(48), Gravity.CENTER).apply { topMargin = dp(150) })
      alpha = 0f
      animate().alpha(1f).duration = 260
    }
  }
}

/** The one save there is a note to add to. */
private fun idOf(answers: List<Outcome>): String? = when (val one = answers.singleOrNull()) {
  is Outcome.Saved -> one.id
  is Outcome.AlreadySaved -> one.id
  else -> null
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

/** What a file is called where it came from. Its address can be a bare number. */
fun nameOf(context: Context, uri: Uri): String? =
  context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
    ?.use { if (it.moveToFirst()) it.getString(0) else null }

@Suppress("DEPRECATION")
private fun stream(intent: Intent): Uri? =
  if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
  else intent.getParcelableExtra(Intent.EXTRA_STREAM)

@Suppress("DEPRECATION")
private fun streams(intent: Intent): List<Uri> =
  (if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
  else intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)).orEmpty()
