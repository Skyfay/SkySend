package app.skysend.keeprunning

import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class KeepRunningTexts : Record {
  @Field val title: String = ""
  @Field val text: String = ""
  @Field val channel: String = ""
  @Field val stop: String = ""
}

class KeepRunningModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  /** Whether the app is on the screen, where the end of a transfer needs no notification. */
  private var visible = true

  override fun definition() = ModuleDefinition {
    Name("KeepRunning")

    Events("onEnd")

    Constant("lasting") { true }

    OnCreate {
      TransferService.onEnd = { byPerson -> sendEvent("onEnd", mapOf("byPerson" to byPerson)) }
    }

    OnDestroy {
      TransferService.onEnd = null
      appContext.reactContext?.let { TransferService.stop(it, null) }
    }

    OnActivityEntersForeground { visible = true }

    OnActivityEntersBackground { visible = false }

    AsyncFunction("start") { texts: KeepRunningTexts ->
      TransferService.start(context, texts)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("update") { part: Double, text: String ->
      TransferService.update(part, text)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stop") { _: Boolean, text: String? ->
      TransferService.stop(context, text.takeUnless { visible })
    }.runOnQueue(Queues.MAIN)
  }
}
