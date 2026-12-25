package app.kothai.share

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.os.Build
import java.io.File

private val AS_IT_IS = setOf("image/jpeg", "image/png", "image/gif", "image/webp")

/** The server cannot decode HEIC (its sharp has no HEVC), so anything it does not
 *  take becomes a JPEG here. ImageDecoder applies the photo's rotation itself. */
fun jpegIfNeeded(file: File, mime: String, name: String): Pair<File, String> {
  // The app saves PDFs and recordings the same way: decoded as pictures, each failed.
  if (!mime.startsWith("image/") || mime in AS_IT_IS || Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return file to name
  val bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, info, _ ->
    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
    // A 50-megapixel photo is 200 MB decoded; halved it still outresolves any screen.
    var sample = 1
    while (info.size.width.toLong() * info.size.height / (sample * sample) > 25_000_000) sample++
    decoder.setTargetSampleSize(sample)
  }
  val jpeg = File(file.path + ".jpg")
  jpeg.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it) }
  bitmap.recycle()
  file.delete()
  return jpeg to "${name.substringBeforeLast('.')}.jpg"
}
