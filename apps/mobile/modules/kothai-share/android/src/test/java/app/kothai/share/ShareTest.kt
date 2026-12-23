package app.kothai.share

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ShareTest {
  @Test fun aLoneUrlIsALink() =
    assertEquals(Save.Link("https://example.com/a?b=1|2"), classify("  https://example.com/a?b=1|2 \n"))

  @Test fun typedWordsWithALinkAreANote() =
    assertEquals(Save.Note("Look: https://example.com/a"), classify("Look: https://example.com/a"))

  @Test fun sharedWordsEndingInALinkAreThatLinkAndKeepTheWords() =
    assertEquals(
      Save.Link("https://vm.tiktok.com/ZS1/", "Check out this video!"),
      classifyShared("Check out this video!\nhttps://vm.tiktok.com/ZS1/"),
    )

  @Test fun sharedWordsWithTwoLinksOrALinkInsideStayANote() {
    for (s in listOf("https://a.example and https://b.example", "see https://a.example for more"))
      assertEquals(Save.Note(s), classifyShared(s))
  }

  @Test fun otherSchemesAreNeverALink() {
    for (s in listOf("javascript:alert(1)", "file:///data/x", "https://")) assertEquals(Save.Note(s), classify(s))
  }

  @Test fun nothingIsNothing() = assertEquals(null, classifyShared(" \n"))

  // The share screen reads as Kothai: any app could point it at Kothai's own files.
  @Test fun kothaisOwnFilesAreNeverRead() {
    val own = "app.kothai.mobile"
    assertFalse(mayRead("file", null, own))
    assertFalse(mayRead("content", "app.kothai.mobile.viewer", own))
    assertFalse(mayRead("content", "10@app.kothai.mobile.viewer", own))
    assertFalse(mayRead("content", own, own))
    assertTrue(mayRead("content", "com.android.providers.media.documents", own))
    assertTrue(mayRead("content", "app.kothai.mobileother.files", own))
  }
}
