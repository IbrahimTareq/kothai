package app.kothai.share

import java.io.File
import java.io.IOException
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

data class Entry(
  /** Sent as X-Kothai-Client-Id: a resend after a timeout answers with the
   *  first item instead of saving it twice. */
  val clientId: String,
  val save: Save,
  val createdAt: Long,
  /** The address this phone was connected to when it was saved. Null in an entry
   *  written before this was kept, which goes to whichever is connected. */
  val server: String?,
)

sealed interface Outcome {
  data class Saved(val id: String) : Outcome
  data class AlreadySaved(val id: String) : Outcome
  /** A 4xx other than 401, with the server's message. The entry leaves the outbox. */
  data class Refused(val message: String) : Outcome
  /** 401: the key was removed. The entry stays queued for after signing in again. */
  data object SignedOut : Outcome
  /** Network down, timeout, 429 or 5xx. The entry stays queued. */
  data object Unreachable : Outcome
}

/** Saves not yet answered: one JSON file per entry, beside its payload, in `<root>/outbox/`. */
class Outbox(root: File) {
  private val dir = File(root, "outbox")
  private val recentFile = File(root, "recent.json")

  fun add(save: Save, server: String?): Entry {
    dir.mkdirs()
    val id = UUID.randomUUID().toString()
    val stored = if (save is Save.Upload) {
      // Moved, not copied: a 50 MB PDF would otherwise sit on the phone twice.
      val payload = File(dir, "$id.payload")
      if (!save.file.renameTo(payload)) throw IOException("Couldn't keep ${save.name}")
      save.copy(file = payload)
    } else save
    val entry = Entry(id, stored, System.currentTimeMillis(), server)
    try {
      writeWhole(entryFile(id), encode(entry).toString())
    } catch (e: IOException) {
      // With no entry, nothing would ever send the moved payload: the share would
      // be lost. Put it back so the caller still has it.
      if (save is Save.Upload && stored is Save.Upload) stored.file.renameTo(save.file)
      throw e
    }
    return entry
  }

  /** Oldest first. */
  fun pending(): List<Entry> =
    dir.listFiles { f -> f.extension == "json" }.orEmpty()
      .mapNotNull { f -> runCatching { decode(JSONObject(f.readText())) }.getOrNull() }
      .sortedBy { it.createdAt }

  /** Entries made for another server than this one. Never sent by themselves:
   *  disconnecting and connecting to another Kothai gave it the first one's saves. */
  fun elsewhere(server: String) = pending().filter { it.server != null && it.server != server }

  /** Makes them this server's: the same Kothai may have a new address, and only
   *  the person knows. */
  fun adopt(server: String) =
    elsewhere(server).forEach { writeWhole(entryFile(it.clientId), encode(it.copy(server = server)).toString()) }

  fun has(id: String) = entryFile(id).exists()

  fun remove(id: String) {
    // The entry goes first: an entry whose payload is gone could never send, and
    // would hold up every save behind it. A stray payload only wastes space.
    entryFile(id).delete()
    File(dir, "$id.payload").delete()
  }

  /** Takes an answered entry out and records its outcome. Signed out and
   *  unreachable are not answers: the entry stays. */
  @Synchronized
  fun settle(id: String, outcome: Outcome) {
    if (outcome is Outcome.SignedOut || outcome is Outcome.Unreachable) return
    remove(id)
    // The list is only what the app shows; failing to write it must not keep a
    // sent save queued, or it would be sent again.
    runCatching {
      writeWhole(recentFile, JSONArray((listOf(outcome) + recent()).take(5).map { JSONObject(describe(it)) }).toString())
    }
  }

  /** The last 5 answered saves, newest first. */
  fun recent(): List<Outcome> = runCatching {
    val list = JSONArray(recentFile.readText())
    (0 until list.length()).mapNotNull { i ->
      val o = list.getJSONObject(i)
      when (o.getString("kind")) {
        "saved" -> Outcome.Saved(o.getString("id"))
        "alreadySaved" -> Outcome.AlreadySaved(o.getString("id"))
        "refused" -> Outcome.Refused(o.getString("message"))
        else -> null
      }
    }
  }.getOrDefault(emptyList())

  private fun entryFile(id: String) = File(dir, "$id.json")

  // Renamed into place: a phone that dies mid-write must not leave half an entry.
  private fun writeWhole(file: File, text: String) {
    val part = File(file.path + ".part")
    part.writeText(text)
    if (!part.renameTo(file)) throw IOException("Couldn't write ${file.name}")
  }

  private fun encode(e: Entry) = JSONObject().put("clientId", e.clientId).put("createdAt", e.createdAt).putOpt("server", e.server).apply {
    when (val s = e.save) {
      is Save.Link -> put("url", s.url).put("note", s.note)
      is Save.Note -> put("text", s.text)
      is Save.Upload -> put("name", s.name)
    }
  }

  private fun decode(o: JSONObject): Entry {
    val id = o.getString("clientId")
    val save = when {
      o.has("url") -> Save.Link(o.getString("url"), o.optString("note"))
      o.has("text") -> Save.Note(o.getString("text"))
      else -> Save.Upload(File(dir, "$id.payload"), o.getString("name"))
    }
    return Entry(id, save, o.getLong("createdAt"), if (o.has("server")) o.getString("server") else null)
  }
}

/** The shape index.ts declares as Outcome. */
fun describe(outcome: Outcome): Map<String, String> = when (outcome) {
  is Outcome.Saved -> mapOf("kind" to "saved", "id" to outcome.id)
  is Outcome.AlreadySaved -> mapOf("kind" to "alreadySaved", "id" to outcome.id)
  is Outcome.Refused -> mapOf("kind" to "refused", "message" to outcome.message)
  Outcome.SignedOut -> mapOf("kind" to "signedOut")
  Outcome.Unreachable -> mapOf("kind" to "unreachable")
}
