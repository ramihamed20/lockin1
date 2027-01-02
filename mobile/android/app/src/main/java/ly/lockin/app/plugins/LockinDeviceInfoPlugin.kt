package ly.lockin.app.plugins

import android.app.ActivityManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import com.google.firebase.messaging.FirebaseMessaging
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Exposes native Android app version, device hardware RAM, and low-RAM status
 * so Lock-in can adapt Focus/PDF.js canvas budgets and enforce min_version_code.
 */
@CapacitorPlugin(name = "LockinDeviceInfo")
class LockinDeviceInfoPlugin : Plugin() {

    @PluginMethod
    fun getInfo(call: PluginCall) {
        val ctx = context
        val pkgInfo = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ctx.packageManager.getPackageInfo(
                    ctx.packageName,
                    PackageManager.PackageInfoFlags.of(0),
                )
            } else {
                @Suppress("DEPRECATION")
                ctx.packageManager.getPackageInfo(ctx.packageName, 0)
            }
        } catch (_: Exception) {
            null
        }

        val versionName = pkgInfo?.versionName ?: "0.1.7"
        val versionCode = if (pkgInfo != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pkgInfo.longVersionCode
            } else {
                @Suppress("DEPRECATION")
                pkgInfo.versionCode.toLong()
            }
        } else {
            1L
        }

        val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val memInfo = ActivityManager.MemoryInfo()
        am?.getMemoryInfo(memInfo)
        val totalMemoryMb = bytesToMb(memInfo.totalMem)
        val isLowRam = (am?.isLowRamDevice == true) || isConstrainedRamMb(totalMemoryMb)
        val deviceName = formatDeviceName(Build.MANUFACTURER, Build.MODEL)

        val payload = JSObject().apply {
            put("platform", "android")
            put("applicationId", ctx.packageName)
            put("environment", ly.lockin.app.BuildConfig.LOCKIN_ENVIRONMENT)
            put("versionName", versionName)
            put("versionCode", versionCode)
            put("deviceName", deviceName)
            put("totalMemoryMb", totalMemoryMb)
            put("isLowRamDevice", isLowRam)
            put("sdkInt", Build.VERSION.SDK_INT)
            put("nativePushAvailable", isNativePushReady())
        }
        call.resolve(payload)
    }

    // A missing Firebase configuration must not escape the Capacitor plugin thread.
    private fun isNativePushReady(): Boolean = try {
        FirebaseMessaging.getInstance()
        true
    } catch (_: Exception) {
        false
    }

    companion object {
        private const val LOW_RAM_THRESHOLD_MB = 3500L

        internal fun bytesToMb(totalBytes: Long): Long =
            if (totalBytes <= 0L) 0L else totalBytes / (1024L * 1024L)

        internal fun isConstrainedRamMb(totalMemoryMb: Long): Boolean =
            totalMemoryMb in 1L..LOW_RAM_THRESHOLD_MB

        internal fun formatDeviceName(manufacturer: String?, model: String?): String {
            val mfg = manufacturer?.trim().orEmpty()
            val mdl = model?.trim().orEmpty()
            if (mdl.isEmpty()) return mfg.ifEmpty { "Android" }
            if (mfg.isEmpty() || mdl.startsWith(mfg, ignoreCase = true)) return mdl
            return "$mfg $mdl".take(80)
        }
    }
}
