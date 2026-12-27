package app.skysend.hidecontent

import android.app.Activity
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/**
 * Keeps notes, passwords and links out of the list of recent apps, and out of the picture the
 * system stores for it. Screenshots stay possible.
 */
class HideContentPackage : Package {
  override fun createReactActivityLifecycleListeners(
    activityContext: Context
  ): List<ReactActivityLifecycleListener> = listOf(HideContentListener())
}

private class HideContentListener : ReactActivityLifecycleListener {
  override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
    if (Build.VERSION.SDK_INT >= 33) activity.setRecentsScreenshotEnabled(false)
  }

  // Before Android 13 only a secure window is left out. It is one only while nobody uses it.
  override fun onPause(activity: Activity) {
    if (Build.VERSION.SDK_INT < 33) {
      activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
  }

  override fun onResume(activity: Activity) {
    if (Build.VERSION.SDK_INT < 33) {
      activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
  }
}
