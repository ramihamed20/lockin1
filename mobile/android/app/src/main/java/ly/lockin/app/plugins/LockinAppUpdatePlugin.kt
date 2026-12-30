package ly.lockin.app.plugins

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.UpdateAvailability

/**
 * Google Play Core In-App Updates bridge supporting both Flexible (optional)
 * and Immediate (critical/mandatory) updates.
 */
@CapacitorPlugin(name = "LockinAppUpdate")
class LockinAppUpdatePlugin : Plugin() {

    @PluginMethod
    fun startUpdate(call: PluginCall) {
        val immediate = call.getBoolean("immediate", false) ?: false
        val currentActivity = activity
        if (currentActivity == null) {
            call.resolve(JSObject().put("started", false).put("available", false))
            return
        }

        val manager = AppUpdateManagerFactory.create(currentActivity)
        val updateType = if (immediate) AppUpdateType.IMMEDIATE else AppUpdateType.FLEXIBLE
        manager.appUpdateInfo
            .addOnSuccessListener { info ->
                val available = info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE &&
                    info.isUpdateTypeAllowed(updateType)
                if (!available) {
                    call.resolve(JSObject().put("started", false).put("available", false))
                    return@addOnSuccessListener
                }
                try {
                    val started = manager.startUpdateFlowForResult(
                        info,
                        currentActivity,
                        AppUpdateOptions.newBuilder(updateType).build(),
                        UPDATE_REQUEST_CODE,
                    )
                    call.resolve(JSObject().put("started", started).put("available", true))
                } catch (_: Exception) {
                    call.resolve(JSObject().put("started", false).put("available", true))
                }
            }
            .addOnFailureListener {
                // Expected on sideloaded Debug/Staging APKs not installed via Play Store.
                call.resolve(JSObject().put("started", false).put("available", false))
            }
    }

    companion object {
        private const val UPDATE_REQUEST_CODE = 42019
    }
}
