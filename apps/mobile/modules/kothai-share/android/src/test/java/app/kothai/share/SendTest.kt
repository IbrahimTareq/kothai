package app.kothai.share

import java.io.File
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import kotlin.concurrent.thread
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private fun Outbox.add(save: Save) = add(save, null)

class SendTest {
  @get:Rule val tmp = TemporaryFolder()
  private lateinit var outbox: Outbox
  private lateinit var http: ServerSocket
  private val seen = java.util.Collections.synchronizedList(mutableListOf<Triple<Map<String, String>, String, String>>()) // headers, path, body
  private var status = 200
  private var answer = """{"id":"i1","alreadySaved":false}"""

  @Before fun start() {
    outbox = Outbox(tmp.root)
    // A bare socket: the JDK's own HTTP server is not on Android's classpath.
    http = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    thread(isDaemon = true) {
      while (!http.isClosed) runCatching {
        http.accept().use { socket ->
          val from = socket.getInputStream()
          val path = from.line().split(" ")[1]
          val headers = generateSequence { from.line().ifEmpty { null } }
            .associate { it.substringBefore(":").lowercase() to it.substringAfter(": ") }
          val body = ByteArray(headers["content-length"]?.toInt() ?: 0)
          var at = 0
          while (at < body.size) at += from.read(body, at, body.size - at)
          seen += Triple(headers, path, body.decodeToString())
          val bytes = answer.toByteArray()
          val head = "HTTP/1.1 $status X\r\nContent-Length: ${bytes.size}\r\nLocation: /elsewhere\r\nConnection: close\r\n\r\n"
          socket.getOutputStream().apply { write(head.toByteArray() + bytes); flush() }
        }
      }
    }
  }

  private fun InputStream.line() = buildString {
    while (true) {
      val c = read().toChar()
      if (c == '\n') break
      if (c != '\r') append(c)
    }
  }

  @After fun stop() = http.close()

  private fun sender() = Sender("http://127.0.0.1:${http.localPort}/", "tok")
  private fun file(text: String) = File(tmp.root, "in-${System.nanoTime()}").apply { writeText(text) }

  @Test fun aLinkGoesAsJsonWithTheKeyAndItsClientId() {
    val entry = outbox.add(Save.Link("https://a.example/", "words"))
    assertEquals(listOf(Outcome.Saved("i1")), sender().drain(outbox))
    val (headers, path, body) = seen.single()
    assertEquals("/api/v1/items", path)
    assertEquals("Bearer tok", headers["authorization"])
    assertEquals(entry.clientId, headers["x-kothai-client-id"])
    assertEquals("application/json", headers["content-type"])
    assertEquals("words", JSONObject(body).getString("note"))
    assertEquals(0, outbox.pending().size)
  }

  @Test fun aFileGoesAsItselfUnderItsName() {
    val from = file("%PDF-1")
    outbox.add(Save.Upload(from, "Año 1.pdf"))
    assertFalse("moved, not copied", from.exists())
    sender().drain(outbox)
    assertEquals("A%C3%B1o%201.pdf", seen.single().first["x-kothai-filename"])
    assertEquals("%PDF-1", seen.single().third)
    assertEquals(0, File(tmp.root, "outbox").listFiles()!!.size)
  }

  @Test fun aServerThatIsDownKeepsTheSaveAndResendsItUnderOneId() {
    val entry = outbox.add(Save.Note("hi"))
    status = 502
    assertEquals(listOf(Outcome.Unreachable), sender().drain(outbox))
    assertEquals(listOf(entry), outbox.pending())
    status = 200
    sender().drain(outbox)
    assertEquals(seen[0].first["x-kothai-client-id"], seen[1].first["x-kothai-client-id"])
    assertEquals(0, outbox.pending().size)
  }

  @Test fun aRemovedKeyStopsTheDrainAndKeepsEverything() {
    repeat(3) { outbox.add(Save.Note("n$it")) }
    status = 401
    assertEquals(listOf(Outcome.SignedOut), sender().drain(outbox))
    assertEquals(1, seen.size)
    assertEquals(3, outbox.pending().size)
  }

  @Test fun onlyKothaisOwnRefusalDropsASave() {
    outbox.add(Save.Note("n"))
    status = 404
    answer = "<h1>proxy</h1>"
    assertEquals(listOf(Outcome.Unreachable), sender().drain(outbox))
    status = 413
    answer = """{"error":"Too big.","code":"too_large"}"""
    assertEquals(listOf(Outcome.Refused("Too big.")), sender().drain(outbox))
    assertEquals(0, outbox.pending().size)
    assertEquals(listOf(Outcome.Refused("Too big.")), outbox.recent())
  }

  // Disconnected with saves waiting, then connected to another Kothai: the drain
  // sent the first library's saves to the second.
  @Test fun aSaveGoesOnlyToTheServerItWasMadeFor() {
    val here = "http://127.0.0.1:${http.localPort}/"
    val other = outbox.add(Save.Upload(file("%PDF-1"), "a.pdf"), "https://other.example")
    val mine = outbox.add(Save.Note("mine"), here)
    assertEquals(listOf(Outcome.Saved("i1")), sender().drain(outbox))
    assertEquals(mine.clientId, seen.single().first["x-kothai-client-id"])
    assertEquals(listOf(other), outbox.elsewhere(here))

    // The server may only have a new address: asked to, they go here.
    outbox.adopt(here)
    assertEquals(0, outbox.elsewhere(here).size)
    sender().drain(outbox)
    assertEquals("%PDF-1", seen[1].third)
    assertEquals(0, outbox.pending().size)
  }

  @Test fun aRedirectNeverCarriesTheKeyOn() {
    outbox.add(Save.Note("n"))
    status = 302
    assertEquals(listOf(Outcome.Unreachable), sender().drain(outbox))
    assertEquals(1, seen.size)
  }

  @Test fun anEntryAlreadyAnsweredIsNotSentAgain() {
    val entry = outbox.add(Save.Note("n"))
    sender().drain(outbox)
    assertEquals(null, sender().deliver(outbox, entry))
    assertEquals(1, seen.size)
  }

  @Test fun theSheetSaysWhatHappened() {
    assertEquals("Saved", message(listOf(Outcome.Saved("a")), waiting = false, online = true))
    assertEquals("Saved 2", message(List(2) { Outcome.Saved("a") }, waiting = false, online = true))
    assertEquals("Already saved", message(listOf(Outcome.AlreadySaved("a")), waiting = false, online = true))
    assertEquals("Sending… you can close this", message(emptyList(), waiting = true, online = true))
    assertTrue(message(emptyList(), waiting = true, online = false).startsWith("Saved on this phone"))
  }
}
