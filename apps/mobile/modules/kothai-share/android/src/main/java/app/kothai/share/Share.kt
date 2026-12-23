package app.kothai.share

import java.io.File
import java.net.URI

/** One thing to save: each becomes its own card and its own request. The Swift
 *  core (ios/Core) is this file's twin: a rule changed here changes there. */
sealed interface Save {
  data class Link(val url: String, val note: String = "") : Save
  data class Note(val text: String) : Save
  /** `name` is what it was shared as. */
  data class Upload(val file: File, val name: String) : Save
}

/** Text whose trimmed whole is one http(s) URL is a link; any other is a note. */
fun classify(text: String?): Save? {
  val trimmed = text?.trim().orEmpty()
  if (trimmed.isEmpty()) return null
  return if (isWebLink(trimmed)) Save.Link(trimmed) else Save.Note(trimmed)
}

/**
 * What another app's text becomes. Android has no separate URL beside the text,
 * so TikTok, YouTube and others send words and then the link: kept as a note,
 * the save would never fetch its page. The words stay, as the link's note.
 */
fun classifyShared(text: String?): Save? {
  val trimmed = text?.trim().orEmpty()
  val words = trimmed.split(Regex("\\s+"))
  if (words.size > 1 && words.count(::isWebLink) == 1 && isWebLink(words.last()))
    return Save.Link(words.last(), trimmed.removeSuffix(words.last()).trim())
  return classify(text)
}

// Only http(s): another app can share a javascript:, data: or file: address, and
// it would otherwise be saved as a link.
private fun isWebLink(s: String): Boolean {
  if (s.any(Char::isWhitespace) || !Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(s)) return false
  // URI refuses characters browsers allow in a path ("|", "{"), so only the
  // part that names the host is read strictly.
  val origin = s.takeWhile { it != '?' && it != '#' }.split("/").take(3).joinToString("/")
  return runCatching { !URI(origin).rawAuthority.isNullOrEmpty() }.getOrDefault(false)
}

/**
 * Whether a shared file may be read. The share screen is open to every app, and
 * reads as Kothai: a file: path, or a content: address of Kothai's own, would let
 * another app have Kothai upload its private files, the stored key among them.
 */
fun mayRead(scheme: String?, authority: String?, ownPackage: String): Boolean =
  scheme == "content" && !authority.isNullOrEmpty() &&
    // "10@authority" names another profile's copy of the same provider.
    authority.substringAfterLast('@').let { it != ownPackage && !it.startsWith("$ownPackage.") }
