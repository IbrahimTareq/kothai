package app.kothai.share

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PathMeasure
import android.graphics.RadialGradient
import android.graphics.Shader
import android.view.View
import android.view.animation.DecelerateInterpolator
import android.view.animation.LinearInterpolator
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin

/** The light behind a save, the loop that is Kothai's mark drawn round the word,
 *  and the line that says how long it stays. The app it came from shows through. */
class SavedView(context: Context) : View(context) {
  private class Glow(val colour: Int, val x: Float, val y: Float, val size: Float, val phase: Float)

  // The mark's blue and Kothai's paper, over ink. In both themes: it lies over
  // whatever app is open, which has one of its own.
  private val glows = listOf(
    Glow(Color.parseColor("#24508F"), 0.85f, 0.95f, 1.05f, 0f),
    Glow(Color.parseColor("#6FB5F4"), 0.05f, 0.80f, 0.75f, 2.1f),
    Glow(Color.parseColor("#F0DEC2"), 0.95f, 0.12f, 0.70f, 4.0f),
    Glow(Color.parseColor("#C98E62"), 0.30f, 0.02f, 0.60f, 5.2f),
  )
  private val light = Paint(Paint.ANTI_ALIAS_FLAG or Paint.DITHER_FLAG)
  private val dp = resources.displayMetrics.density
  private val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.ROUND
    strokeWidth = 4.5f * dp
    color = Color.parseColor("#9CCBFA")
  }
  private val bar = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    strokeCap = Paint.Cap.ROUND
    strokeWidth = 2.5f * dp
  }

  private val loop = Path()
  private val part = Path()
  private val measure = PathMeasure()
  private var drawn = 0f
  private var left = -1f // of the time it stays; under 0 there is no line
  private var time = 0f
  private var barTop = 0f

  private val moves = ValueAnimator.areAnimatorsEnabled()
  private val drift = ValueAnimator.ofFloat(0f, (2 * PI).toFloat()).apply {
    duration = 9000
    repeatCount = ValueAnimator.INFINITE
    interpolator = LinearInterpolator()
    addUpdateListener { time = it.animatedValue as Float; invalidate() }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (moves) drift.start()
  }

  override fun onDetachedFromWindow() {
    drift.cancel()
    super.onDetachedFromWindow()
  }

  /** Draws the loop round a box, as a pen would. */
  fun circle(x: Float, y: Float, width: Float, height: Float) {
    loop.reset()
    // From the upper right, over the top, round, and past where it began.
    fun px(u: Float) = x + u * width
    fun py(v: Float) = y + v * height
    loop.moveTo(px(0.80f), py(0.04f))
    loop.cubicTo(px(0.45f), py(-0.04f), px(0.00f), py(0.18f), px(0.00f), py(0.58f))
    loop.cubicTo(px(0.00f), py(0.92f), px(0.32f), py(1.02f), px(0.56f), py(0.98f))
    loop.cubicTo(px(0.86f), py(0.93f), px(1.03f), py(0.74f), px(0.99f), py(0.48f))
    loop.cubicTo(px(0.95f), py(0.22f), px(0.68f), py(0.14f), px(0.40f), py(0.17f))
    measure.setPath(loop, false)
    ValueAnimator.ofFloat(0f, 1f).apply {
      duration = 720
      interpolator = DecelerateInterpolator(1.6f)
      addUpdateListener { drawn = it.animatedValue as Float; invalidate() }
      start()
    }
  }

  /** The line across the top runs out in this long. */
  fun count(ms: Long, under: Int) {
    barTop = under + 14 * dp
    left = 0f
    ValueAnimator.ofFloat(0f, 1f).apply {
      duration = ms
      interpolator = LinearInterpolator()
      addUpdateListener { left = it.animatedValue as Float; invalidate() }
      start()
    }
  }

  override fun onDraw(canvas: Canvas) {
    val (w, h) = width.toFloat() to height.toFloat()
    canvas.drawColor(Color.argb(246, 10, 11, 14))
    for (g in glows) {
      val x = w * g.x + w * 0.16f * cos(time + g.phase)
      val y = h * g.y + h * 0.07f * sin(time + g.phase)
      val r = max(w, h * 0.62f) * g.size
      light.shader = RadialGradient(
        x, y, r,
        // Falling off as light does: straight, its edge showed as a ring.
        intArrayOf(alpha(g.colour, 0.80f), alpha(g.colour, 0.42f), alpha(g.colour, 0.12f), alpha(g.colour, 0f)),
        floatArrayOf(0f, 0.35f, 0.7f, 1f),
        Shader.TileMode.CLAMP,
      )
      canvas.drawCircle(x, y, r, light)
    }
    if (drawn > 0f) {
      part.reset()
      measure.getSegment(0f, measure.length * drawn, part, true)
      canvas.drawPath(part, pen)
    }
    if (left >= 0f) {
      val (from, to) = 20 * dp to w - 20 * dp
      bar.color = Color.argb(64, 255, 255, 255)
      canvas.drawLine(from, barTop, to, barTop, bar)
      bar.color = Color.WHITE
      canvas.drawLine(from, barTop, from + (to - from) * left, barTop, bar)
    }
  }

  private fun alpha(colour: Int, a: Float) = (colour and 0xFFFFFF) or ((255 * a).toInt() shl 24)
}
