package ly.lockin.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import android.os.Bundle
import androidx.activity.enableEdgeToEdge
import com.getcapacitor.BridgeActivity
import ly.lockin.app.plugins.LockinAppUpdatePlugin
import ly.lockin.app.plugins.LockinAuthPlugin
import ly.lockin.app.plugins.LockinDeviceInfoPlugin
import ly.lockin.app.plugins.LockinInsetsPlugin
import ly.lockin.app.plugins.LockinSecureStoragePlugin

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // Android 15/16 (API 35/36) enforces edge-to-edge; enable consistently from API 26+.
        enableEdgeToEdge()
        registerPlugin(LockinSecureStoragePlugin::class.java)
        registerPlugin(LockinAuthPlugin::class.java)
        registerPlugin(LockinInsetsPlugin::class.java)
        registerPlugin(LockinDeviceInfoPlugin::class.java)
        registerPlugin(LockinAppUpdatePlugin::class.java)
        super.onCreate(savedInstanceState)
        createNotificationChannels()
    }

    private fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java) ?: return

        val generalChannel = NotificationChannel(
            CHANNEL_GENERAL_ID,
            getString(R.string.channel_general_name),
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = getString(R.string.channel_general_desc)
        }

        val remindersChannel = NotificationChannel(
            CHANNEL_REMINDERS_ID,
            getString(R.string.channel_reminders_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = getString(R.string.channel_reminders_desc)
        }

        manager.createNotificationChannel(generalChannel)
        manager.createNotificationChannel(remindersChannel)
    }

    companion object {
        const val CHANNEL_GENERAL_ID = "lockin_general"
        const val CHANNEL_REMINDERS_ID = "lockin_reminders"
    }
}
