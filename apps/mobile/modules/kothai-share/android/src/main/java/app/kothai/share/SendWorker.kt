package app.kothai.share

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

fun outboxOf(context: Context) = Outbox(File(context.filesDir, "kothai"))

/** Sends what is queued. Android runs it once there is a network, after the share
 *  sheet or the app has closed too, and again later when the server was down. */
class SendWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
  override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
    // Not connected: signing in sends the queue (KothaiShareModule.drain).
    val credentials = Credentials(applicationContext).read() ?: return@withContext Result.success()
    val outcomes = Sender(credentials.server, credentials.token)
      .drain(outboxOf(applicationContext)) { entry, outcome -> answers[entry.clientId] = outcome }
    if (outcomes.lastOrNull() is Outcome.Unreachable) Result.retry() else Result.success()
  }

  companion object {
    /** What the share sheet watches: it shares this process with the worker. */
    val answers = ConcurrentHashMap<String, Outcome>()

    /** A share's own run, not queued behind one waiting out its backoff. */
    fun now(context: Context) {
      WorkManager.getInstance(context).enqueue(request())
    }

    /** One standing retry, however many times the app finds the server away. */
    fun later(context: Context) {
      WorkManager.getInstance(context).enqueueUniqueWork("kothai-retry", ExistingWorkPolicy.KEEP, request())
    }

    private fun request() = OneTimeWorkRequestBuilder<SendWorker>()
      .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
      .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
      .build()
  }
}
