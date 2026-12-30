package ly.lockin.app.plugins

import android.graphics.Color
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlin.math.roundToInt

/**
 * Edge-to-Edge WindowInsets & System Bar contrast bridge for Android 15/16.
 *
 * Pushes exact `systemBars + displayCutout + ime` insets (in CSS dp) into the
 * Lock-in frontend so headers, bottom navigation, Focus toolbars, and text
 * inputs never collide with status bars, camera cutouts, gesture bars, or IME.
 */
@CapacitorPlugin(name = "LockinInsets")
class LockinInsetsPlugin : Plugin() {

    @Volatile
    private var latestInsets: JSObject = buildInsetsPayload(0, 0, 0, 0, 0)

    override fun load() {
        super.load()
        val currentActivity = activity ?: return
        currentActivity.runOnUiThread {
            val rootView = currentActivity.window?.decorView ?: return@runOnUiThread
            ViewCompat.setOnApplyWindowInsetsListener(rootView) { view, windowInsets ->
                val density = view.resources.displayMetrics.density.coerceAtLeast(1f)
                val bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
                )
                val ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
                val payload = buildInsetsPayload(
                    top = pxToDp(bars.top, density),
                    right = pxToDp(bars.right, density),
                    bottom = pxToDp(bars.bottom, density),
                    left = pxToDp(bars.left, density),
                    imeBottom = pxToDp(ime.bottom, density),
                )
                latestInsets = payload
                notifyListeners("insetsChanged", payload, true)
                windowInsets
            }
            ViewCompat.requestApplyInsets(rootView)
        }
    }

    @PluginMethod
    fun getInsets(call: PluginCall) {
        call.resolve(latestInsets)
    }

    @PluginMethod
    fun setSystemBarAppearance(call: PluginCall) {
        val isDark = call.getBoolean("isDark", true) ?: true
        val bgColorStr = call.getString("backgroundColor")?.trim().orEmpty()
        val currentActivity = activity
        if (currentActivity == null) {
            call.resolve()
            return
        }
        currentActivity.runOnUiThread {
            val window = currentActivity.window
            if (window != null) {
                val controller = WindowCompat.getInsetsController(window, window.decorView)
                // Dark UI theme => light icons (isAppearanceLight* = false); Light theme => dark icons (true).
                controller.isAppearanceLightStatusBars = !isDark
                controller.isAppearanceLightNavigationBars = !isDark
                if (bgColorStr.isNotEmpty()) {
                    try {
                        window.decorView.setBackgroundColor(Color.parseColor(bgColorStr))
                    } catch (_: IllegalArgumentException) {
                        // Ignore malformed color string.
                    }
                }
            }
            call.resolve()
        }
    }

    companion object {
        internal fun pxToDp(px: Int, density: Float): Int {
            if (px <= 0) return 0
            return (px / density.coerceAtLeast(1f)).roundToInt()
        }

        internal fun buildInsetsPayload(
            top: Int,
            right: Int,
            bottom: Int,
            left: Int,
            imeBottom: Int,
        ): JSObject = JSObject().apply {
            put("top", top)
            put("right", right)
            put("bottom", bottom)
            put("left", left)
            put("imeBottom", imeBottom)
        }
    }
}
