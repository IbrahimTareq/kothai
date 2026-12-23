package app.kothai.share

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONObject

/** Builds the request for an entry and reads its answer. */
class Sender(private val server: String, private val token: String) {
  fun send(entry: Entry): Outcome = try {
    val conn = URL("${server.trimEnd('/')}/api/v1/items").openConnection() as HttpURLConnection
    try {
      conn.requestMethod = "POST"
      conn.connectTimeout = 10_000
      conn.readTimeout = 60_000
      // A redirect would carry the key to wherever it points.
      conn.instanceFollowRedirects = false
      conn.doOutput = true
      conn.setRequestProperty("Authorization", "Bearer $token")
      conn.setRequestProperty("X-Kothai-Client-Id", entry.clientId)
      when (val save = entry.save) {
        is Save.Link -> json(conn, JSONObject().put("url", save.url).apply { if (save.note.isNotEmpty()) put("note", save.note) })
        is Save.Note -> json(conn, JSONObject().put("text", save.text))
        is Save.Upload -> {
          conn.setRequestProperty("Content-Type", "application/octet-stream")
          conn.setRequestProperty("X-Kothai-Filename", encodeURIComponent(save.name))
          // Streamed: buffered, a 50 MB PDF would be held in memory whole.
          conn.setFixedLengthStreamingMode(save.file.length())
          save.file.inputStream().use { from -> conn.outputStream.use { from.copyTo(it) } }
        }
      }
      val status = conn.responseCode
      val body = (if (status < 400) conn.inputStream else conn.errorStream)?.use { it.readBytes().decodeToString() }
      outcome(status, body)
    } finally {
      conn.disconnect()
    }
  } catch (e: IOException) {
    Outcome.Unreachable
  }

  private fun json(conn: HttpURLConnection, body: JSONObject) {
    // application/json, not text/plain: the server's CSRF check refuses a
    // cross-site-sendable content type.
    conn.setRequestProperty("Content-Type", "application/json")
    conn.outputStream.use { it.write(body.toString().toByteArray()) }
  }

  /**
   * One entry, settled. Null when it is already on its way or answered: the app
   * and the background worker can both reach for it, and a 50 MB PDF would
   * otherwise upload twice.
   */
  fun deliver(outbox: Outbox, entry: Entry): Outcome? {
    if (!inFlight.add(entry.clientId)) return null
    try {
      if (!outbox.has(entry.clientId)) return null
      return send(entry).also { outbox.settle(entry.clientId, it) }
    } finally {
      inFlight.remove(entry.clientId)
    }
  }

  /** Sends queued entries oldest first. Stops at the first save that does not get
   *  an answer: after a 401 every other one would be a 401 too, and offline or
   *  rate-limited each would only wait out its own failure. Those made for another
   *  server wait. */
  fun drain(outbox: Outbox, answered: (Entry, Outcome) -> Unit = { _, _ -> }): List<Outcome> {
    val outcomes = mutableListOf<Outcome>()
    for (entry in outbox.pending() - outbox.elsewhere(server).toSet()) {
      val outcome = deliver(outbox, entry) ?: continue
      outcomes += outcome
      answered(entry, outcome)
      if (outcome is Outcome.SignedOut || outcome is Outcome.Unreachable) break
    }
    return outcomes
  }

  companion object {
    private val inFlight: MutableSet<String> = ConcurrentHashMap.newKeySet()

    fun outcome(status: Int, body: String?): Outcome {
      val json = runCatching { JSONObject(body.orEmpty()) }.getOrNull()
      return when (status) {
        // Not Kothai's answer (a proxy's page): keep it queued. The resend carries
        // the same client id, so it cannot save twice.
        in 200..299 -> {
          val id = json?.optString("id").orEmpty()
          if (id.isEmpty() || json?.has("alreadySaved") != true) Outcome.Unreachable
          else if (json.getBoolean("alreadySaved")) Outcome.AlreadySaved(id)
          else Outcome.Saved(id)
        }
        401 -> Outcome.SignedOut
        429 -> Outcome.Unreachable
        // Only Kothai's own refusal drops a save. A 4xx without it comes from
        // something in front of the server (a proxy mid-restart, a wrong path) and
        // would otherwise delete every queued save.
        in 400..499 -> json?.optString("error")?.takeIf { it.isNotEmpty() }?.let(Outcome::Refused) ?: Outcome.Unreachable
        else -> Outcome.Unreachable
      }
    }
  }
}

// The server reads the header with decodeURIComponent; URLEncoder writes a form,
// where a space is "+".
fun encodeURIComponent(s: String): String = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
